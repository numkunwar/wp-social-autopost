// Run with: node --test   (Node 20+). No network: all APIs are mocked.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { _test } from "./worker.js";

function kv() {
  const m = new Map();
  return { m, get: async (k, t) => { const v = m.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; }, put: async (k, v) => m.set(k, v) };
}
const iso = (daysAgo) => new Date(Date.now() - daysAgo * 864e5).toISOString().slice(0, 19);
const post = (slug, daysAgo, extra = {}) => ({
  slug, link: `https://example.com/${slug}/`, date_gmt: iso(daysAgo),
  title: { rendered: `Title of ${slug}` }, excerpt: { rendered: "<p>First sentence. Second sentence. Third one.</p>" },
  _embedded: { "wp:featuredmedia": [{ source_url: `https://example.com/${slug}.jpg`, mime_type: "image/jpeg" }], "wp:term": [[{ name: "News" }]] },
  ...extra,
});
function env(over = {}) {
  return { ADMIN_KEY: "k", SITE_URL: "https://example.com", FB_PAGE_ID: "P", FB_PAGE_TOKEN: "T", IG_USER_ID: "I",
    X_API_KEY: "a", X_API_SECRET: "b", X_ACCESS_TOKEN: "c", X_ACCESS_SECRET: "d", HASHTAGS: "#Brand", LOG: kv(), ...over };
}
function mockFetch(posts, { xStatus = 201 } = {}) {
  const calls = [];
  globalThis.fetch = async (url, opt = {}) => {
    url = String(url); calls.push(`${opt.method || "GET"} ${url.split("?")[0]}`);
    if (url.includes("/wp-json/")) return new Response(JSON.stringify(posts()));
    if (url.endsWith("/feed")) return new Response(JSON.stringify({ id: "fb1" }));
    if (url.endsWith("/media")) return new Response(JSON.stringify({ id: "c1" }));
    if (url.includes("/c1")) return new Response(JSON.stringify({ status_code: "FINISHED" }));
    if (url.endsWith("/media_publish")) return new Response(JSON.stringify({ id: "ig1" }));
    if (url.includes("api.x.com")) return new Response(JSON.stringify(xStatus < 300 ? { data: { id: "x1" } } : { detail: "Forbidden" }), { status: xStatus });
    return new Response("{}", { status: 404 });
  };
  return calls;
}
const run = (e, q = "") => worker.fetch(new Request("https://w.dev/run?key=k" + q), e).then((r) => r.text());

test("OAuth 1.0a signature matches X's published example", async () => {
  const h = await _test.oauth1Header("POST", "https://api.twitter.com/1.1/statuses/update.json",
    { include_entities: "true", status: "Hello Ladies + Gentlemen, a signed OAuth request!" },
    { X_API_KEY: "xvz1evFS4wEEPTGEFPHBog", X_API_SECRET: "kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw",
      X_ACCESS_TOKEN: "370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb", X_ACCESS_SECRET: "LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE" },
    { nonce: "kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg", timestamp: "1318622958" });
  assert.ok(h.includes('oauth_signature="hCtSmYh%2BiHYCEqBWrE7C7hYmtUk%3D"'));
});

test("first run only marks existing articles; later runs post new ones once", async () => {
  let posts = [post("old", 1)];
  const calls = mockFetch(() => posts);
  const e = env();
  await run(e);
  assert.equal(calls.filter((c) => c.startsWith("POST")).length, 0);
  posts = [post("new", 0.1), post("old", 1)];
  await run(e);
  const posted = calls.filter((c) => c.startsWith("POST"));
  assert.equal(posted.length, 4); // feed, media, media_publish, tweet
  calls.length = 0;
  await run(e);
  assert.equal(calls.filter((c) => c.startsWith("POST")).length, 0);
});

test("a failing platform retries, then gives up after 3 attempts", async () => {
  let posts = [];
  mockFetch(() => posts, { xStatus: 403 });
  const e = env();
  await run(e);
  posts = [post("n", 0.1)];
  for (let i = 0; i < 5; i++) await run(e);
  const rec = JSON.parse(e.LOG.m.get("post:n"));
  assert.equal(rec.facebook.status, "posted");
  assert.equal(rec.x.status, "failed");
  assert.equal(rec.x.attempts, 3);
});

test("wrong key returns 404 and dry run posts nothing", async () => {
  const calls = mockFetch(() => [post("a", 0.1)]);
  const e = env();
  assert.equal((await worker.fetch(new Request("https://w.dev/status?key=nope"), e)).status, 404);
  const out = await run(e, "&dry=1");
  assert.match(out, /DRY RUN/);
  assert.equal(calls.filter((c) => c.startsWith("POST")).length, 0);
});

test("missing SITE_URL is reported, not crashed", async () => {
  mockFetch(() => []);
  const out = await run(env({ SITE_URL: "" }));
  assert.match(out, /SITE_URL is not set/);
});

test("captions: clutter removed, X under 280, hashtag rules, JPEG fallback", () => {
  const p = post("ai-guide", 0, { title: { rendered: "AI for Office Work: Excel &#038; Letters" },
    excerpt: { rendered: "<p>⏱ 11 min read✓ Sources checked 2 Dec 2026 Key points AI is useful for four jobs. Test formulas first. Give AI [&hellip;]</p>" } });
  p._embedded["wp:featuredmedia"][0] = { source_url: "https://e/x.webp", mime_type: "image/webp", media_details: { sizes: { large: { source_url: "https://e/x-1024.jpg", mime_type: "image/jpeg", width: 1024 } } } };
  const a = _test.toArticle(p, { HASHTAGS: "#Brand", HASHTAG_RULES: '[{"match":"\\\\bai\\\\b","tags":["#AI"]}]' });
  assert.equal(a.title, "AI for Office Work: Excel & Letters");
  assert.equal(a.excerpt, "AI is useful for four jobs. Test formulas first.");
  assert.equal(a.image, "https://e/x-1024.jpg");
  assert.deepEqual(_test.hashtags(a), ["#Brand", "#AI"]);
  const x = _test.captionFor("x", a);
  assert.ok([...x.replace(/https:\S+/, "x".repeat(23))].length <= 280);
  assert.match(_test.captionFor("instagram", a), /Link in bio \(example\.com\)/);
});
