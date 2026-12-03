# lead-capture-to-telegram

A drop-in contact / quote form for a small-business website that delivers every message straight to the owner's Telegram — no backend server, no inbox to check, no monthly fee. The form itself is free, and the messages land in Telegram, which the owner already checks.

**Live demo:** https://virabuilds.github.io/lead-capture-to-telegram/

The demo runs in demo mode until you connect a Worker: it shows the success screen and the exact message text that would have been sent, but delivers nothing.

## Who it's for

Small businesses whose website has no working contact form, or whose form sends messages to an inbox nobody reads: barbers, salons, cafés, plumbers, tutors, and similar one-owner businesses. You check Telegram every day anyway — this puts your website's messages in the same place.

## What it replaces

Paid form backends such as Formspree's paid plans and Typeform, which charge a monthly fee once you outgrow their free tiers (check the provider's current pricing for exact limits). This project has no monthly fee: the form is three static files, the Worker runs on Cloudflare's free tier, and every message arrives as a Telegram chat from your own bot. No cookies, no tracking, no third-party scripts.

## Screenshots

To be added after the demo page is rendered:

- `screenshots/lead-capture-to-telegram-desktop.png` — the demo page on a desktop viewport.
- `screenshots/lead-capture-to-telegram-mobile.png` — the demo page at a 390 px phone viewport.

These files are not in the repository yet; they will be committed once rendered.

## Files

| File | What it does |
| --- | --- |
| `README.md` | This file. |
| `LICENSE` | MIT license, copyright ViraBuilds, 2026. |
| `.gitignore` | Keeps dependencies, caches, Wrangler state and local secrets out of git. |
| `index.html` | The demo page: the form running live, pre-configured for a fictional café. |
| `styles.css` | All styling. One file, mobile-first, no framework, no third-party fonts. |
| `app.js` | Form logic, inline validation, the success screen, and the single `CONFIG` object. |
| `snippet.html` | Self-contained drop-in form block to paste into any website. |
| `worker.js` | Cloudflare Worker: validates the submission and forwards it to Telegram. |
| `wrangler.toml` | Worker configuration: name, entry file, compatibility date, allowed origin. |

## Run it locally

No install, no build step, no dependencies.

- Option 1 — open `index.html` directly in a browser (it works from `file://`).
- Option 2 — serve the folder: `python3 -m http.server 8000`, then open http://localhost:8000.

Try the flow: fill in the form and press **Send message**. You get the success screen with a reference number like `WC-4KD9PX` (the prefix comes from the business name), plus a demo-mode note showing the exact message text that would have been sent to Telegram. Nothing leaves your machine until you set up the Worker below.

## Customise it — one CONFIG object

Open `app.js`. Everything the page shows lives in the `CONFIG` object at the top. Edit that one object (plus the `<title>` and meta description in `index.html`) and you are done — no other code changes.

| CONFIG key | What it changes |
| --- | --- |
| `business.name` | The name in the hero, the footer, the reference-number prefix (e.g. "Willow Café" → `WC-…`) and the Telegram message. |
| `business.tagline` | The one-line description under the hero heading. |
| `business.phone` | The phone number in the footer — the number the owner replies from. |
| `business.email` | The email address in the footer. |
| `business.address` | The address line in the footer. |
| `business.openingHours` | The opening-hours line in the footer. |
| `topics` | The options in the "Topic" dropdown, in order. |
| `telegram.workerUrl` | Your deployed Worker URL. Empty string `""` = demo mode. |
| `success.title` | The heading on the success screen. |
| `success.body` | The line under the heading on the success screen. |
| `success.demoNote` | The demo-mode note. Keep it until your Worker is live. |
| `success.demoPreviewLabel` | The label above the demo preview of the Telegram message. |
| `success.sendAnother` | The label of the "Send another message" button. |

The shipped demo business, **Willow Café**, is fictional: it is a neighbourhood café in a made-up town, and its phone, email and address are placeholders. Replace all of them with your own before going live.

## Use it on your own site (the drop-in snippet)

1. Open `snippet.html` and paste the whole block into any page of your site.
2. Replace `WORKER_URL` (marked in the file) with your deployed Worker URL.
3. Replace the business name in the heading.

That is the whole integration. The snippet carries its own CSS and script, needs no `app.js`, `styles.css` or build step, and behaves like the demo form: inline validation, honeypot, photo support, and a success screen with the reference number.

## Turn on Telegram delivery — set up the Worker in 10 minutes

You need a free Telegram account and a free Cloudflare account. Node.js is needed once, to run the Wrangler CLI.

1. **Create a bot.** Message @BotFather in Telegram, send `/newbot`, follow the prompts, and copy the token it gives you.

2. **Get your chat id.** Send `/start` to your new bot (so it can message you), then open

   ```
   https://api.telegram.org/bot<TOKEN>/getUpdates
   ```

   in a browser and copy the `chat.id` number from the reply. For a group instead: add the bot to the group, post any message in the group, and use the group's negative chat id from the same endpoint.

3. **Deploy the Worker.** From this folder:

   ```bash
   npx wrangler login
   npx wrangler secret put BOT_TOKEN   # paste the BotFather token
   npx wrangler secret put CHAT_ID     # paste the chat id
   npx wrangler deploy
   ```

   Wrangler prints a URL like `https://lead-capture-to-telegram.<your-subdomain>.workers.dev`.

4. **Point the forms at it.** Paste that URL into `CONFIG.telegram.workerUrl` in `app.js` (and into `WORKER_URL` in `snippet.html`) and re-upload your site.

5. **Test without the page:**

   ```bash
   curl -X POST https://lead-capture-to-telegram.<your-subdomain>.workers.dev \
     -H "Content-Type: application/json" \
     -d '{"name":"Test Person","phone":"+1 555 010 0000","topic":"General question","message":"This is a test sent from curl."}'
   ```

   You should get `{"ok":true,"reference":"MSG-XXXXXX"}` back (the six characters differ) and the message should arrive in your Telegram chat within a couple of seconds.

6. **Lock it down.** Set `ALLOWED_ORIGIN` in `wrangler.toml` to your site's origin (for example `"https://www.example.com"`) and run `npx wrangler deploy` again.

## How it works

1. The visitor fills the form and presses send; inline validation catches typos before anything is sent.
2. A hidden honeypot field quietly filters the crudest bots.
3. The Worker re-checks the fields, applies a basic rate limit, and forwards the message to your Telegram bot.
4. You get one Telegram message per submission — topic, name, phone, message, photo if any — and reply by phone.

## Honest limits

- **No database.** A message lives only in the owner's Telegram chat; if it is deleted there, it is gone. There is no inbox, search, or archive in this tool.
- **No email auto-reply to the visitor.** The success screen is the only confirmation they get.
- **The honeypot and the in-memory rate limit are best-effort spam defences, not bulletproof**; a determined bot can still get through.
- **No auth on the Worker.** Anyone who learns the Worker URL can POST messages to the bot. Restrict `ALLOWED_ORIGIN` and treat incoming messages as unverified until confirmed by phone.
- **Photos are limited to one image, max 10 MB** — that is the Telegram Bot API's documented upload limit for photos via sendPhoto, so the form sits exactly at it.
- **Very long messages are truncated, not dropped.** Telegram caps one message at 4,096 characters and photo captions at 1,024; the Worker trims to fit (a photo with a long message arrives as two messages).
- **The Worker only forwards messages.** It cannot answer them, book anything, or take payments.
- **Messages use the visitor's device clock** for the timestamp shown in Telegram.
- **The demo business (Willow Café) is fictional**; its phone, email and address are placeholders.

## License

MIT — see [LICENSE](LICENSE).

## Donate

If this form saved you time or a monthly fee, you can support the work:
- TON: `UQAdlJHWw-2wkhmYEQDVb-bfsNdwKEFfF5T4MtuBSw5GJrdD`
- EVM: `0xf38cAF0757B611fD625cA2c392b24D79025D62c9`
Please confirm the coin and network before sending.
