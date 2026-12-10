// WP Social Autopost
// Shares new WordPress articles to a Facebook Page, Instagram (business
// account) and X once a day, using the platforms' official APIs.
// Runs as a single Cloudflare Worker with a Cron Trigger. MIT licence.
// See README.md for setup.
//
// Required bindings and secrets (Cloudflare → Worker → Settings):
//   KV namespace binding:  LOG
//   Secrets:   ADMIN_KEY      long random text; protects /run and /status
//              SITE_URL       your WordPress site, e.g. https://example.com
//              FB_PAGE_ID, FB_PAGE_TOKEN, IG_USER_ID
//              X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET
// Optional variables (plain text):
//   PLATFORMS       default "facebook,instagram,x"
//   WINDOW_DAYS     default 3  (only articles newer than this are shared)
//   HASHTAGS        always-added tags, e.g. "#MyBrand"
//   HASHTAG_RULES   JSON: [{"match":"recipe|cooking","tags":["#Food"]}]
//                   first rule matching the title (then categories) wins
//   CTA_TEXT        default "Read more:"
//   IG_CTA_TEXT     default "Link in bio"
//   EMOJI           default "📌"  (put "none" to remove)
//   GRAPH_VERSION   default v23.0
//   DRY_RUN         "1" = never post, only preview
//   APP_NAME        default "WP Social Autopost" (title of /status page)

const MAX_ATTEMPTS = 3;

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runAll(env, {}));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const key = url.searchParams.get("key") || "";
    if (!env.ADMIN_KEY || key !== env.ADMIN_KEY) {
      return new Response("Not found", { status: 404 });
    }
    if (url.pathname === "/run") {
      const dry = url.searchParams.get("dry") === "1";
      const report = await runAll(env, { dry });
      return html(renderReport(report, env), env);
    }
    if (url.pathname === "/status") {
      const last = await env.LOG.get("last-report", "json");
      return html(last ? renderReport(last, env) : "<p>No run yet.</p>", env);
    }
    return new Response("WP Social Autopost: use /status or /run", { status: 200 });
  },
};

// ---------------------------------------------------------------- main run

async function runAll(env, { dry = false } = {}) {
  dry = dry || env.DRY_RUN === "1";
  const platforms = (env.PLATFORMS || "facebook,instagram,x")
    .split(",").map((s) => s.trim()).filter(Boolean);
  const windowDays = Number(env.WINDOW_DAYS || 3);
  const report = { startedAt: new Date().toISOString(), dry, platforms, items: [], errors: [] };

  let posts;
  try {
    if (!env.SITE_URL) throw new Error("SITE_URL is not set");
    posts = await fetchRecentPosts(env.SITE_URL.replace(/\/+$/, ""));
  } catch (e) {
    report.errors.push("Could not read the WordPress site: " + e.message);
    return finish(env, report, dry);
  }

  // First run ever: mark everything already live as shared, so old articles
  // are never re-posted. Only articles published after setup get shared.
  if (!(await env.LOG.get("initialized")) && !dry) {
    for (const p of posts) {
      const rec = { slug: p.slug, seededAt: report.startedAt };
      for (const pl of platforms) rec[pl] = { status: "skipped-existing" };
      await env.LOG.put("post:" + p.slug, JSON.stringify(rec));
    }
    await env.LOG.put("initialized", report.startedAt);
    report.items.push({ slug: "(setup)", note: `Marked ${posts.length} existing articles as already shared. New articles from now on will be posted.` });
    return finish(env, report, dry);
  }

  const cutoff = Date.now() - windowDays * 86400 * 1000;
  const fresh = posts
    .filter((p) => Date.parse(p.date_gmt + "Z") >= cutoff)
    .sort((a, b) => Date.parse(a.date_gmt) - Date.parse(b.date_gmt)); // oldest first

  for (const p of fresh) {
    const article = toArticle(p, env);
    const rec = (await env.LOG.get("post:" + p.slug, "json")) || { slug: p.slug };
    const item = { slug: p.slug, title: article.title, results: {} };

    for (const pl of platforms) {
      const prev = rec[pl];
      if (prev && (prev.status === "posted" || prev.status === "skipped-existing")) {
        item.results[pl] = "already done";
        continue;
      }
      if (prev && prev.status === "failed" && (prev.attempts || 0) >= MAX_ATTEMPTS) {
        item.results[pl] = `gave up after ${prev.attempts} attempts: ${prev.error}`;
        continue;
      }
      if (dry) {
        item.results[pl] = "DRY RUN caption:\n" + captionFor(pl, article);
        continue;
      }
      try {
        const id = await postTo(pl, article, env);
        rec[pl] = { status: "posted", id, at: new Date().toISOString() };
        item.results[pl] = "posted (" + id + ")";
      } catch (e) {
        const attempts = ((prev && prev.attempts) || 0) + 1;
        rec[pl] = { status: "failed", attempts, error: String(e.message).slice(0, 300), at: new Date().toISOString() };
        item.results[pl] = `FAILED (attempt ${attempts}): ${e.message}`;
      }
    }
    if (!dry) await env.LOG.put("post:" + p.slug, JSON.stringify(rec));
    report.items.push(item);
  }

  if (fresh.length === 0) report.items.push({ slug: "(none)", note: "No articles published in the last " + windowDays + " days." });
  return finish(env, report, dry);
}

async function finish(env, report, dry) {
  report.finishedAt = new Date().toISOString();
  if (!dry) await env.LOG.put("last-report", JSON.stringify(report));
  return report;
}

// ---------------------------------------------------------------- WordPress

async function fetchRecentPosts(site) {
  const u = `${site}/wp-json/wp/v2/posts?per_page=20&_embed=wp:featuredmedia,wp:term`;
  const r = await fetch(u, { headers: { "User-Agent": "WP-Social-Autopost/1.0" } });
  if (!r.ok) throw new Error("WordPress API HTTP " + r.status);
  return r.json();
}

function toArticle(p, env = {}) {
  const title = cleanText(p.title && p.title.rendered);
  const excerpt = cleanExcerpt(p.excerpt && p.excerpt.rendered);
  const media = p._embedded && p._embedded["wp:featuredmedia"] && p._embedded["wp:featuredmedia"][0];
  const image = pickJpeg(media);
  const terms = (p._embedded && p._embedded["wp:term"]) || [];
  const cats = (terms[0] || []).map((t) => cleanText(t.name));
  return { slug: p.slug, link: p.link, title, excerpt, image, categories: cats, env };
}

// Instagram only accepts JPEG. Use the full image if it is JPEG, else the
// largest JPEG size WordPress generated, else none.
function pickJpeg(media) {
  if (!media) return null;
  if (/jpe?g$/i.test(media.mime_type || "") || /\.jpe?g$/i.test(media.source_url || "")) return media.source_url;
  const sizes = (media.media_details && media.media_details.sizes) || {};
  const jpgs = Object.values(sizes).filter((s) => /jpe?g/i.test(s.mime_type || "") || /\.jpe?g$/i.test(s.source_url || ""));
  jpgs.sort((a, b) => (b.width || 0) - (a.width || 0));
  return jpgs.length ? jpgs[0].source_url : null;
}

const ENTITIES = { "&amp;": "&", "&#038;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#8217;": "’", "&#8216;": "‘", "&#8220;": "“", "&#8221;": "”", "&#8211;": "–", "&#8212;": "—", "&hellip;": "…", "&#8230;": "…", "&nbsp;": " ", "&#039;": "'" };

function cleanText(s) {
  if (!s) return "";
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&#?\w+;/g, (m) => ENTITIES[m] || (m.startsWith("&#") ? String.fromCodePoint(parseInt(m.slice(2, -1), 10)) : m))
    .replace(/\s+/g, " ")
    .trim();
}

// Excerpts often start with theme clutter ("⏱ 11 min read", "Key points",
// "Sources checked …"). Remove common clutter, drop "[…]" and keep at most
// two sentences.
function cleanExcerpt(s) {
  let t = cleanText(s)
    .replace(/⏱\s*\d+\s*min read/gi, "")
    .replace(/✓\s*Sources checked\s+\d{1,2}\s+[A-Za-z]+\s+\d{4}/gi, "")
    .replace(/\b\d+\s*min(ute)?s? read\b/gi, "")
    .replace(/^\s*Key points\s*/i, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^(FREE DOWNLOAD|Reader guide|Retrospective analysis)[^.]*[.·]\s*/i, "")
    .replace(/\s*\[?…\]?\s*$/, "")
    .trim();
  const sentences = t.match(/[^.!?]+[.!?]+/g);
  if (sentences && sentences.length) t = sentences.slice(0, 2).map((x) => x.trim()).join(" ");
  if (t.length > 300) t = t.slice(0, 297).replace(/\s+\S*$/, "") + "…";
  return t;
}

// ---------------------------------------------------------------- captions
// Facts come only from the article's own title and excerpt.

function hashtags(article) {
  const env = article.env || {};
  const tags = (env.HASHTAGS || "").split(/[ ,]+/).filter((t) => t.startsWith("#"));
  let rules = [];
  try { rules = env.HASHTAG_RULES ? JSON.parse(env.HASHTAG_RULES) : []; } catch { rules = []; }
  // Title decides first; categories only if the title matches nothing.
  for (const hay of [article.title.toLowerCase(), article.categories.join(" ").toLowerCase()]) {
    const hit = rules.find((r) => r && r.match && new RegExp(r.match, "i").test(hay));
    if (hit) { tags.push(...(hit.tags || [])); break; }
  }
  return [...new Set(tags)].slice(0, 3);
}

function captionFor(platform, a) {
  const env = a.env || {};
  const tags = hashtags(a).join(" ");
  const emoji = env.EMOJI === "none" ? "" : (env.EMOJI || "📌") + " ";
  const host = (() => { try { return new URL(a.link).host; } catch { return ""; } })();
  const body = a.excerpt ? `\n\n${a.excerpt}` : "";
  const end = tags ? `\n\n${tags}` : "";
  if (platform === "facebook") {
    return `${emoji}${a.title}${body}\n\n${env.CTA_TEXT || "Read more:"}\n${a.link}${end}`;
  }
  if (platform === "instagram") {
    return `${emoji}${a.title}${body}\n\n${env.IG_CTA_TEXT || "Link in bio"} (${host})${end}`;
  }
  if (platform === "x") {
    // X counts every link as 23 characters. Keep the total at or under 280.
    const xtags = hashtags(a).slice(0, 2).join(" ");
    const tail = `\n\n${a.link}` + (xtags ? " " + xtags : "");
    const tailLen = 2 + 23 + (xtags ? 1 + [...xtags].length : 0);
    let head = `${emoji}${a.title}`;
    const room = 275 - tailLen;
    if ([...head].length < room - 20 && a.excerpt) {
      let ex = a.excerpt;
      const left = room - [...head].length - 2;
      if ([...ex].length > left) ex = [...ex].slice(0, left - 1).join("").replace(/\s+\S*$/, "") + "…";
      head += "\n\n" + ex;
    } else if ([...head].length > room) {
      head = [...head].slice(0, room - 1).join("") + "…";
    }
    return head + tail;
  }
  return a.title + "\n" + a.link;
}

// ---------------------------------------------------------------- posting

async function postTo(platform, a, env) {
  if (platform === "facebook") return postFacebook(a, env);
  if (platform === "instagram") return postInstagram(a, env);
  if (platform === "x") return postX(a, env);
  throw new Error("unknown platform " + platform);
}

function graph(env) {
  return "https://graph.facebook.com/" + (env.GRAPH_VERSION || "v23.0");
}

async function graphPost(env, path, params) {
  const body = new URLSearchParams({ ...params, access_token: env.FB_PAGE_TOKEN });
  const r = await fetch(graph(env) + path, { method: "POST", body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error("Meta: " + ((j.error && j.error.message) || "HTTP " + r.status));
  return j;
}

async function graphGet(env, path, params) {
  const q = new URLSearchParams({ ...params, access_token: env.FB_PAGE_TOKEN });
  const r = await fetch(graph(env) + path + "?" + q);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error("Meta: " + ((j.error && j.error.message) || "HTTP " + r.status));
  return j;
}

// Facebook Page post with link preview. Published immediately; no boost.
async function postFacebook(a, env) {
  need(env, ["FB_PAGE_ID", "FB_PAGE_TOKEN"]);
  const j = await graphPost(env, `/${env.FB_PAGE_ID}/feed`, {
    message: captionFor("facebook", a),
    link: a.link,
    published: "true",
  });
  return j.id;
}

// Instagram feed photo: create container → wait until FINISHED → publish.
async function postInstagram(a, env) {
  need(env, ["IG_USER_ID", "FB_PAGE_TOKEN"]);
  if (!a.image) throw new Error("article has no JPEG featured image");
  const c = await graphPost(env, `/${env.IG_USER_ID}/media`, {
    image_url: a.image,
    caption: captionFor("instagram", a),
  });
  for (let i = 0; i < 10; i++) {
    const s = await graphGet(env, `/${c.id}`, { fields: "status_code" });
    if (s.status_code === "FINISHED") break;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new Error("Instagram container " + s.status_code);
    await sleep(3000);
  }
  const p = await graphPost(env, `/${env.IG_USER_ID}/media_publish`, { creation_id: c.id });
  return p.id;
}

// X post via API v2 with OAuth 1.0a user context.
async function postX(a, env) {
  need(env, ["X_API_KEY", "X_API_SECRET", "X_ACCESS_TOKEN", "X_ACCESS_SECRET"]);
  const url = "https://api.x.com/2/tweets";
  const auth = await oauth1Header("POST", url, {}, env);
  const r = await fetch(url, {
    method: "POST",
    headers: { Authorization: auth, "Content-Type": "application/json" },
    body: JSON.stringify({ text: captionFor("x", a) }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("X: " + (j.detail || j.title || (j.errors && j.errors[0] && j.errors[0].message) || "HTTP " + r.status));
  return j.data && j.data.id;
}

// ---------------------------------------------------------------- OAuth 1.0a

function pct(s) {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

async function hmacSha1Base64(key, text) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

async function oauth1Header(method, url, queryParams, env, fixed = {}) {
  const oauth = {
    oauth_consumer_key: env.X_API_KEY,
    oauth_nonce: fixed.nonce || crypto.randomUUID().replace(/-/g, ""),
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: fixed.timestamp || String(Math.floor(Date.now() / 1000)),
    oauth_token: env.X_ACCESS_TOKEN,
    oauth_version: "1.0",
  };
  const all = { ...queryParams, ...oauth };
  const paramStr = Object.keys(all).sort().map((k) => pct(k) + "=" + pct(all[k])).join("&");
  const base = [method.toUpperCase(), pct(url), pct(paramStr)].join("&");
  const signingKey = pct(env.X_API_SECRET) + "&" + pct(env.X_ACCESS_SECRET);
  oauth.oauth_signature = await hmacSha1Base64(signingKey, base);
  return "OAuth " + Object.keys(oauth).sort().map((k) => pct(k) + '="' + pct(oauth[k]) + '"').join(", ");
}

// ---------------------------------------------------------------- helpers

function need(env, keys) {
  const missing = keys.filter((k) => !env[k]);
  if (missing.length) throw new Error("missing setting: " + missing.join(", "));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
}

function html(body, env = {}) {
  return new Response(
    `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>${esc(env.APP_NAME || "WP Social Autopost")}</title>
<style>body{font:15px -apple-system,sans-serif;margin:16px;color:#14234a}pre{white-space:pre-wrap;background:#f3f5fa;padding:8px;border-radius:6px}h2{font-size:16px;margin:18px 0 6px}.bad{color:#B42332}</style>${body}`,
    { headers: { "content-type": "text/html; charset=utf-8" } }
  );
}

function renderReport(r, env = {}) {
  let out = `<h1>${esc(env.APP_NAME || "WP Social Autopost")}</h1><p>Run ${esc(r.startedAt)}${r.dry ? " — <b>DRY RUN, nothing posted</b>" : ""}</p>`;
  for (const e of r.errors || []) out += `<p class=bad>${esc(e)}</p>`;
  for (const it of r.items || []) {
    out += `<h2>${esc(it.title || it.slug)}</h2>`;
    if (it.note) out += `<p>${esc(it.note)}</p>`;
    for (const [pl, res] of Object.entries(it.results || {})) {
      out += `<p><b>${esc(pl)}</b>: </p><pre class="${/FAILED|gave up/.test(res) ? "bad" : ""}">${esc(res)}</pre>`;
    }
  }
  return out;
}

// Exposed for local tests only.
export const _test = { cleanExcerpt, cleanText, captionFor, toArticle, pickJpeg, oauth1Header, hashtags };
