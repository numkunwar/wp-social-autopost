# WP Social Autopost: step-by-step guide

This guide takes you from zero to a working setup, even if you have never used an API before. You can do all of it from a phone or a computer browser. Allow about 1–2 hours the first time.

**What you will have at the end:** every time you publish an article on your WordPress site, it is shared automatically to your Facebook Page, Instagram and X within a day. Nothing to run, no computer left on.

---

## Contents

1. [How it works (in plain words)](#1-how-it-works-in-plain-words)
2. [Before you start: checklist](#2-before-you-start-checklist)
3. [Step 1: Get your Facebook and Instagram keys](#step-1-get-your-facebook-and-instagram-keys)
4. [Step 2: Get your X keys](#step-2-get-your-x-keys)
5. [Step 3: Put the code on Cloudflare](#step-3-put-the-code-on-cloudflare)
6. [Step 4: Add your keys and settings](#step-4-add-your-keys-and-settings)
7. [Step 5: Test, then switch it on](#step-5-test-then-switch-it-on)
8. [Using it day to day](#using-it-day-to-day)
9. [Changing how posts look](#changing-how-posts-look)
10. [Troubleshooting](#troubleshooting)
11. [FAQ](#faq)
12. [Glossary](#glossary)

---

## 1. How it works (in plain words)

```
Your WordPress site  ──(reads new articles)──▶  Cloudflare Worker  ──▶  Facebook Page
                                                 (runs once a day)  ──▶  Instagram
                                                                    ──▶  X
```

- **WordPress** already publishes a list of your latest articles at `https://your-site/wp-json/wp/v2/posts`. The worker reads that list.
- **Cloudflare Worker** is a small program that runs on Cloudflare's servers for free. A **Cron Trigger** wakes it up once a day.
- It posts each new article using each platform's **official API**: the approved way for programs to post, instead of clicking buttons.
- It remembers what it has posted in **Cloudflare KV** (a tiny online notebook), so nothing is posted twice.
- To post on your behalf, each platform gives you **keys/tokens**: long secret codes. They work like passwords for the program, so keep them private.

---

## 2. Before you start: checklist

Tick these off first. Most problems come from one of them.

- [ ] A **WordPress** site. Check that `https://your-site/wp-json/wp/v2/posts` opens in a browser and shows text starting with `[{"id":`. If it shows an error, a security plugin may be blocking the REST API; allow it for public posts.
- [ ] Your articles have a **featured image**, ideally **JPEG**. Instagram needs an image.
- [ ] A **Facebook Page** (not a personal profile) where you are an **admin**.
- [ ] An **Instagram Professional account** (Business or Creator) **linked to that Facebook Page**. In Instagram, go to Settings → Account type and tools → switch to professional; then connect it to the Page from Facebook Page settings → Linked accounts.
- [ ] An **X account** you want to post from (optional).
- [ ] A free **Cloudflare** account: [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up).
- [ ] A **notes app** to keep the keys in while you work. Delete the note when you finish.

On a phone, use Safari or Chrome with **"Request Desktop Website"** turned on for the developer sites. They work much better that way.

---

## Step 1: Get your Facebook and Instagram keys

You need three things: **FB_PAGE_ID**, **FB_PAGE_TOKEN** and **IG_USER_ID**.

### 1.1 Create a Meta app

1. Go to [developers.facebook.com](https://developers.facebook.com) and log in with the Facebook account that admins your Page. If asked, register as a developer (free).
2. Tap **My Apps → Create app**.
3. Use case: **Other**. App type: **Business**. Name it anything, e.g. `My Site Autopost`. Create.
4. Leave the app in **Development mode**. You don't need Meta's app review, because the app only posts to Pages you admin.

### 1.2 Get a user token with the right permissions

1. Open **Tools → Graph API Explorer**: [developers.facebook.com/tools/explorer](https://developers.facebook.com/tools/explorer).
2. On the right, under **Meta App**, pick the app you just made.
3. Under **User or Page**, choose **Get User Access Token**.
4. Under **Permissions**, add all of these:
   - `pages_show_list`
   - `pages_read_engagement`
   - `pages_manage_posts`
   - `instagram_basic`
   - `instagram_content_publish`
   - `business_management`
5. Tap **Generate Access Token**. In the pop-up, **choose your Page and your Instagram account** and allow everything asked.

### 1.3 Make it long-lived

The token from 1.2 expires in about an hour, so extend it:

1. Copy the token from the Explorer.
2. Open **Tools → Access Token Debugger**: [developers.facebook.com/tools/debug/accesstoken](https://developers.facebook.com/tools/debug/accesstoken). Paste the token, tap **Debug**, then **Extend Access Token** at the bottom.
3. Copy the new long token and paste it back into the Graph API Explorer's **Access Token** box.

### 1.4 Read your Page ID and Page token

1. In the Explorer, set the method to **GET** and type `me/accounts` in the box. Tap **Submit**.
2. You'll see a list of your Pages. For the right Page, copy:
   - `"id"` → save as **FB_PAGE_ID**
   - `"access_token"` → save as **FB_PAGE_TOKEN**

A Page token made this way from a long-lived user token **does not expire**. It stops working only if you change your Facebook password, remove the app, or lose admin rights.

### 1.5 Read your Instagram ID

1. In the Explorer, run: `<your FB_PAGE_ID>?fields=instagram_business_account` (replace the part in `< >`).
2. Copy the `"id"` inside `instagram_business_account` → save as **IG_USER_ID**.

If `instagram_business_account` is missing, your Instagram isn't a Professional account or isn't linked to this Page. Fix that (see the checklist) and run it again.

---

## Step 2: Get your X keys

You need four things: **X_API_KEY**, **X_API_SECRET**, **X_ACCESS_TOKEN**, **X_ACCESS_SECRET**.

> X changes its API plans from time to time. Check [developer.x.com](https://developer.x.com) for which plan allows posting. If posting needs a plan you don't want, skip X and set `PLATFORMS` to `facebook,instagram` in Step 4.

1. Log in to [developer.x.com](https://developer.x.com) **as the account you want to post from**, and sign up for developer access.
2. In the developer portal, open your **Project → App**. If none exists, create one.
3. Open **User authentication settings → Set up**:
   - App permissions: **Read and write**
   - Type of App: **Web App, Automated App or Bot**
   - Callback URI and Website URL: your site address, e.g. `https://your-site.com`
   - Save.
4. Open **Keys and tokens**:
   - **API Key and Secret → Regenerate.** Save as **X_API_KEY** and **X_API_SECRET**.
   - **Access Token and Secret → Generate.** Save as **X_ACCESS_TOKEN** and **X_ACCESS_SECRET**.

**Important:** generate the Access Token *after* you set **Read and write**. A token made before that is read-only, and posting will fail with "forbidden". If that happens, regenerate it.

---

## Step 3: Put the code on Cloudflare

### Option A: in the browser (phone-friendly, no tools)

1. Log in to [dash.cloudflare.com](https://dash.cloudflare.com).
2. Go to **Workers & Pages → Create → Create Worker**. Give it a name, e.g. `my-autopost`. Tap **Deploy** (it deploys a "Hello World" first; that's fine).
3. Tap **Edit code**. Select all the code in the editor and delete it.
4. Open [`worker.js`](worker.js) in this repo, tap **Raw**, select all, copy, and paste it into the Cloudflare editor. Tap **Deploy**.
5. **Create the notebook (KV):** in the left menu, go to **Storage & Databases → KV → Create**. Name it, e.g. `autopost-log`.
6. **Connect it:** open your Worker → **Settings → Bindings → Add → KV namespace**.
   - Variable name: `LOG` (exactly this, in capitals)
   - KV namespace: `autopost-log`
   - Save.
7. **Set the daily timer:** Worker → **Settings → Trigger Events → Add → Cron Triggers**. Enter for example `15 13 * * *`, which means every day at 13:15 UTC. Pick a time when your readers are online. [crontab.guru](https://crontab.guru) explains the format.

### Option B: with the command line (developers)

```bash
git clone https://github.com/numkunwar/wp-social-autopost
cd wp-social-autopost
npm install
npx wrangler login
npx wrangler kv namespace create LOG     # copy the id into wrangler.toml
npm test                                 # all tests should pass
npm run deploy
```

Then add your keys with `npx wrangler secret put NAME` (one per key in Step 4).

---

## Step 4: Add your keys and settings

In Cloudflare: Worker → **Settings → Variables and Secrets → Add**.

### Secrets (type: **Secret**)

| Name | What to put |
|---|---|
| `ADMIN_KEY` | Make up a long random password, e.g. 30+ letters and numbers. It protects your control links. |
| `SITE_URL` | Your site, e.g. `https://your-site.com` (no slash at the end) |
| `FB_PAGE_ID` | From Step 1.4 |
| `FB_PAGE_TOKEN` | From Step 1.4 |
| `IG_USER_ID` | From Step 1.5 |
| `X_API_KEY` | From Step 2 |
| `X_API_SECRET` | From Step 2 |
| `X_ACCESS_TOKEN` | From Step 2 |
| `X_ACCESS_SECRET` | From Step 2 |

### Optional settings (type: **Text**)

| Name | Example | What it does |
|---|---|---|
| `PLATFORMS` | `facebook,instagram` | Choose platforms. Default: all three. |
| `HASHTAGS` | `#MyBrand` | Added to every post |
| `HASHTAG_RULES` | see [Changing how posts look](#changing-how-posts-look) | Topic hashtags |
| `CTA_TEXT` | `Read the full guide:` | Text before the link on Facebook |
| `IG_CTA_TEXT` | `Full guide: link in bio` | Text on Instagram |
| `EMOJI` | `📰` or `none` | Shown before the title |
| `WINDOW_DAYS` | `3` | How recent an article must be to be shared |
| `APP_NAME` | `My Site autopost` | Title on your status page |

Tap **Deploy** when done. Settings take effect only after deploying.

---

## Step 5: Test, then switch it on

Find your worker's address on the Worker page, e.g. `https://my-autopost.yourname.workers.dev`. Below, replace `KEY` with your `ADMIN_KEY`.

### 5.1 Preview (posts nothing)

Open:
```
https://my-autopost.yourname.workers.dev/run?key=KEY&dry=1
```
You'll see the captions it *would* post for your recent articles. Check that they look right.

- "SITE_URL is not set" → add it in Step 4 and deploy.
- "Could not read the WordPress site" → check the `/wp-json/wp/v2/posts` link from the checklist.
- "Not found" → the key in the link doesn't match `ADMIN_KEY`.

### 5.2 First real run

Open:
```
https://my-autopost.yourname.workers.dev/run?key=KEY
```
The **first** run marks all your existing articles as "already shared" and **posts nothing**. This is on purpose: switching it on never floods your followers with old articles.

### 5.3 Confirm the first real post

Publish your next article as normal. Either wait for the daily time or open the `/run?key=KEY` link again. Then open:
```
https://my-autopost.yourname.workers.dev/status?key=KEY
```
Each platform should say **posted**. Check your Page, Instagram and X.

**Tip:** on a phone, open the status link and choose **Share → Add to Home Screen**. You now have a one-tap status "app".

---

## Using it day to day

| You want to… | Do this |
|---|---|
| Let it run | Nothing. It posts new articles once a day. |
| Post right now | Open `/run?key=KEY` |
| See what happened | Open `/status?key=KEY` |
| Preview captions | Open `/run?key=KEY&dry=1` |
| Pause all posting | Add text setting `DRY_RUN` = `1`, deploy. Remove it to resume. |
| Stop one platform | Change `PLATFORMS`, e.g. `facebook,instagram` |
| Change the time | Edit the Cron Trigger |

**What gets posted:** articles published within `WINDOW_DAYS` (default 3) that aren't already shared on that platform, oldest first. If you publish 3 articles in a day, all 3 go out at the next run.

**Rules it always follows:**
- Captions use only your article's title and excerpt. It never invents text.
- It never edits or deletes posts.
- It never boosts, pays or posts to groups.
- If a platform fails, it tries again on the next two runs, then stops and shows the error.

---

## Changing how posts look

**Facebook** looks like this:
```
📌 <Article title>

<First two sentences of your excerpt>

Read more:
https://your-site.com/article/

#MyBrand #Topic
```

**Instagram** is the same, but with `Link in bio (your-site.com)` instead of the link, plus the featured image.

**X** has the title, a shortened excerpt, the link and up to 2 hashtags, all under 280 characters.

### Write better excerpts

The summary comes from your WordPress **Excerpt** box (Post editor → Excerpt). Write 1–2 clear sentences there for the best captions. If it's empty, WordPress uses the first words of the article.

### Topic hashtags with HASHTAG_RULES

This is a list of rules in JSON format. Each rule has `match` (words to look for, separated by `|`) and `tags` (hashtags to add). The first rule matching the **title** wins; if none match, it checks the **categories**. Max 3 hashtags in total.

Example:
```json
[
  {"match": "recipe|cooking|food", "tags": ["#Food", "#Recipes"]},
  {"match": "travel|trip|hotel", "tags": ["#Travel"]},
  {"match": "\\bai\\b|chatgpt", "tags": ["#AI"]}
]
```
Paste it as **one line** in the setting. `\\b` means "whole word", so `ai` won't match inside "said".

---

## Troubleshooting

Open `/status?key=KEY` first. It shows the exact error for each platform.

| Error on status page | What it means | Fix |
|---|---|---|
| `Meta: Error validating access token` | The Page token was revoked or expired | Redo Step 1.2–1.4, update `FB_PAGE_TOKEN` |
| `Meta: (#200) ... permission` | A permission is missing | Redo Step 1.2 with **all** permissions ticked |
| `Meta: ... Unsupported ... version` | Meta retired the API version | Add text setting `GRAPH_VERSION`, e.g. `v24.0` |
| `article has no JPEG featured image` | Instagram needs a JPEG | Add a JPEG featured image to the article |
| `Instagram container ERROR` | Instagram rejected the image | Use a JPEG between 4:5 and 1.91:1 shape, under 8 MB |
| `X: Forbidden` / `not permitted` | Token is read-only or plan doesn't allow posting | Set **Read and write**, then **regenerate** the Access Token; check your X plan |
| `X: Unauthorized` | A key is wrong | Re-copy all four X keys, with no spaces |
| `X: duplicate content` | Same text was already posted | Normal for re-runs. Nothing to do. |
| `missing setting: …` | A secret isn't set | Add it in Step 4 and deploy |
| `Could not read the WordPress site` | REST API blocked or wrong `SITE_URL` | Test `/wp-json/wp/v2/posts` in a browser |
| `gave up after 3 attempts` | It failed 3 times and stopped for that article | Fix the cause. Share that one article by hand. |
| Nothing posts, no errors | No new articles in the last `WINDOW_DAYS` | Publish something new, or raise `WINDOW_DAYS` |

**Re-posting one article on purpose:** in Cloudflare, go to **Storage & Databases → KV → your namespace**, find the key `post:<article-slug>` and delete it. On the next run it will be treated as new, if it's within `WINDOW_DAYS`.

**Starting completely fresh:** delete all keys in the KV namespace. The next run behaves like a first run and posts nothing.

---

## FAQ

**Is it free?**
The code is free (MIT licence). Cloudflare Workers' free plan is enough for one run a day. Meta's API is free. X depends on your X developer plan.

**Is it safe?**
Your keys stay in Cloudflare secrets and never appear in the code or on GitHub. The control links only work with your `ADMIN_KEY`. Without it, every address returns "Not found".

**Can it post to TikTok or YouTube?**
No. TikTok's API only allows private posts until TikTok approves your app. YouTube's API cannot make community posts.

**Can it post to a personal Facebook profile or a group?**
No. Meta's API only allows posting to Pages. That's intentional here.

**Will it post my old articles?**
No. The first run marks everything existing as already shared.

**Does it work with any WordPress site?**
Yes, if the REST API is reachable, including self-hosted and WordPress.com sites with a public API. Custom post types aren't included; it reads normal posts.

**Can I run it for two websites?**
Yes. Create a second Worker with its own KV namespace and settings.

**How do I update to a newer version?**
Copy the new `worker.js` from this repo into the Cloudflare editor and deploy. Your settings and history are kept.

**Will the platforms think I'm a bot?**
It uses the official APIs at a gentle pace (one post per article per platform). Still, follow each platform's rules ([Meta Platform Terms](https://developers.facebook.com/terms/), [X Developer Agreement](https://developer.x.com/en/developer-terms)) and post only to accounts you own or manage.

---

## Glossary

| Word | Meaning |
|---|---|
| **API** | The official doorway that lets a program do things on a website, like posting |
| **Token / key / secret** | A long secret code that lets the program act for your account. Treat it like a password. |
| **Cloudflare Worker** | A small program that runs on Cloudflare's servers, so you don't need your own |
| **Cron Trigger** | A timer that runs the Worker automatically, e.g. daily |
| **KV namespace** | A small online storage box where the Worker remembers what it posted |
| **REST API (WordPress)** | The address where WordPress lists your articles for programs: `/wp-json/wp/v2/posts` |
| **Dry run** | A test run that shows captions but posts nothing |
| **Excerpt** | The short summary of a WordPress article, used for captions |

---

Need help or found a bug? Open an **Issue** on this repo with the error text from your status page. Never include your keys.
