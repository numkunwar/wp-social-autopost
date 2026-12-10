# WP Social Autopost

Share every new WordPress article to a **Facebook Page**, **Instagram** and **X**, automatically, once a day. It uses each platform's official API and runs as a single **Cloudflare Worker** on the free plan. No server, computer or paid scheduler is needed.

Built for and used by [Eleven Nepal](https://elevennepal.com). Free to use for your own site under the MIT licence.

**New to APIs? Start with the step-by-step [GUIDE.md](GUIDE.md).** It walks you through every click, from getting your keys to your first automatic post, with troubleshooting and an FAQ.

## What it does

- Each day it reads your newest posts from `https://your-site/wp-json/wp/v2/posts`.
- It shares each article published in the last 3 days that isn't already shared on that platform. Oldest goes first.
- **Facebook Page:** caption + link (with link preview) + hashtags. Published straight away; never boosted.
- **Instagram:** feed photo using the article's featured image (JPEG; it falls back to a JPEG size if the original is WebP), with a "link in bio" caption.
- **X:** title + short summary + link + up to 2 hashtags, kept under 280 characters.
- Captions use only the article's own title and excerpt. Nothing is invented.
- It keeps a record in Cloudflare KV, so an article is never posted twice to the same platform.
- **First run:** it marks every existing article as already shared and posts nothing, so turning it on never floods your accounts with old posts.
- **Failures:** a failed platform is retried on the next two daily runs, then left alone and shown on the status page.
- It never edits or deletes anything.

Not supported: TikTok, because its API only allows private posts until TikTok audits your app. YouTube is out too, because its API has no community posts.

## Phone controls

After setup, bookmark these links. Replace `KEY` with your `ADMIN_KEY`.

| Link | What it does |
|---|---|
| `https://<worker>.workers.dev/status?key=KEY` | Last run: what was posted, any errors |
| `https://<worker>.workers.dev/run?key=KEY&dry=1` | Preview captions, posts nothing |
| `https://<worker>.workers.dev/run?key=KEY` | Run now |

Without the right key every address returns 404.

## Setup

Short version below. For click-by-click detail, see [GUIDE.md](GUIDE.md).

You need: a WordPress site with the REST API on (it is by default); a Facebook Page you admin, with an Instagram Professional account linked to it; an X account; and a free Cloudflare account.

### 1. Meta keys (Facebook Page + Instagram)

1. At [developers.facebook.com](https://developers.facebook.com), go to **My Apps → Create app**. Choose use case **Other**, type **Business**. Leave it in **Development mode**: posting to Pages you admin needs no review.
2. In **Tools → Graph API Explorer**, choose your app and **Get User Access Token** with these permissions: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`, `business_management`. Select your Page and Instagram account when asked.
3. In **Tools → Access Token Debugger**, paste the token, tap **Extend Access Token**, and copy the long-lived token back into the Explorer.
4. Run `GET me/accounts`. For your Page, `id` → `FB_PAGE_ID` and `access_token` → `FB_PAGE_TOKEN`. A Page token taken from a long-lived user token doesn't expire unless you change your password or remove the app.
5. Run `GET <FB_PAGE_ID>?fields=instagram_business_account`. The `id` → `IG_USER_ID`.

### 2. X keys

1. At [developer.x.com](https://developer.x.com), sign in as the account you want to post from and create a Project and App. Check X's current plans first: posting access and limits depend on your plan.
2. Under **User authentication settings**, set permissions to **Read and write**.
3. Under **Keys and tokens**, copy the API Key and Secret → `X_API_KEY`, `X_API_SECRET`. Then generate the Access Token and Secret → `X_ACCESS_TOKEN`, `X_ACCESS_SECRET`. Do this *after* setting Read and write.

No X keys? Set `PLATFORMS` to `facebook,instagram`.

### 3a. Deploy from a phone or browser (no coding tools)

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), go to **Workers & Pages → Create → Create Worker**, name it, and **Deploy**.
2. **Edit code**: replace everything with the contents of [`worker.js`](worker.js), then **Deploy**.
3. Go to **Storage & Databases → KV → Create** (any name). In the Worker, open **Settings → Bindings → Add → KV namespace**, set variable name `LOG` and pick your namespace.
4. **Settings → Trigger Events → Cron Triggers**: e.g. `15 13 * * *` (13:15 UTC daily).
5. **Settings → Variables and Secrets**: add as **Secret** `ADMIN_KEY`, `SITE_URL`, `FB_PAGE_ID`, `FB_PAGE_TOKEN`, `IG_USER_ID`, `X_API_KEY`, `X_API_SECRET`, `X_ACCESS_TOKEN`, `X_ACCESS_SECRET`. Add any optional settings below as **Text**. Deploy.

### 3b. Deploy with the command line

```bash
git clone https://github.com/<you>/wp-social-autopost && cd wp-social-autopost
npm install
npx wrangler login
npx wrangler kv namespace create LOG      # paste the id into wrangler.toml
for s in ADMIN_KEY SITE_URL FB_PAGE_ID FB_PAGE_TOKEN IG_USER_ID X_API_KEY X_API_SECRET X_ACCESS_TOKEN X_ACCESS_SECRET; do
  npx wrangler secret put $s
done
npm test
npm run deploy
```

### 4. Start it

1. Open `/run?key=KEY&dry=1` and check the captions look right.
2. Open `/run?key=KEY` once. This is the first run: it marks existing articles as shared and posts nothing.
3. Done. From now on each new article is shared automatically at the cron time.

## Settings

| Name | Default | Meaning |
|---|---|---|
| `SITE_URL` | *(required)* | Your WordPress site, e.g. `https://example.com` |
| `ADMIN_KEY` | *(required)* | Long random text that protects `/run` and `/status` |
| `PLATFORMS` | `facebook,instagram,x` | Which platforms to post to |
| `WINDOW_DAYS` | `3` | Only articles newer than this are shared |
| `HASHTAGS` | *(none)* | Always added, e.g. `#MyBrand` |
| `HASHTAG_RULES` | *(none)* | JSON list, e.g. `[{"match":"recipe\|cooking","tags":["#Food"]}]`. The first rule matching the title (then categories) adds its tags. Max 3 tags total. |
| `CTA_TEXT` | `Read more:` | Line before the link on Facebook |
| `IG_CTA_TEXT` | `Link in bio` | Line on Instagram |
| `EMOJI` | `📌` | Prefix before the title; `none` to remove |
| `GRAPH_VERSION` | `v23.0` | Meta Graph API version; raise it if Meta retires this one |
| `DRY_RUN` | *(off)* | `1` = never post |
| `APP_NAME` | `WP Social Autopost` | Title of the status page |

Example (Eleven Nepal):
```
SITE_URL=https://elevennepal.com
HASHTAGS=#ElevenNepal
HASHTAG_RULES=[{"match":"lok sewa|kharidar|nayab subba","tags":["#LokSewa","#लोकसेवा"]},{"match":"\\bai\\b|chatgpt","tags":["#AI"]},{"match":"company|business|tax","tags":["#NepalBusiness"]}]
CTA_TEXT=👇 पूरा guide:
IG_CTA_TEXT=पूरा guide: link in bio
```

## Security

- Keys live only in Cloudflare secrets. Never commit them, and never put them in `wrangler.toml` or the code.
- Anyone with your `ADMIN_KEY` can trigger a run, though they can only post your own articles. Keep it private and change it if it leaks.
- The Page token can post as your Page. If you think it leaked, remove the app at Facebook → Settings → Business integrations, then make a new token.

## Responsible use

You are responsible for following each platform's terms and automation rules: [Meta Platform Terms](https://developers.facebook.com/terms/), [X Developer Agreement](https://developer.x.com/en/developer-terms). Post only to accounts you own or manage, and only your own content. This tool is not affiliated with Meta, X, WordPress or Cloudflare.

## Tests

```bash
npm test
```
No network needed: WordPress, Meta and X are mocked. The X request-signing test uses X's published OAuth example.

## Licence

MIT. See [LICENSE](LICENSE).
