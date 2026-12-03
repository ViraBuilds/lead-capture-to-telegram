/**
 * lead-capture-to-telegram — Cloudflare Worker
 * --------------------------------------------------------------------------
 * Receives a form submission (JSON or multipart form data), checks it, and
 * forwards it to a Telegram bot chat via sendMessage (or sendPhoto when an
 * image is attached). Plain JavaScript, no dependencies, no KV, no database —
 * runs on the Workers free tier.
 *
 * One-time setup (see README):
 *   npx wrangler secret put BOT_TOKEN   // token from @BotFather
 *   npx wrangler secret put CHAT_ID     // your chat id (negative for groups)
 *   npx wrangler deploy
 *
 * SECURITY — there is no authentication on this Worker. Anyone who learns
 * its URL can POST messages to your bot. Set ALLOWED_ORIGIN in wrangler.toml
 * to your site's origin once the form is live, and treat incoming messages
 * as unverified until you have confirmed them by phone.
 */

// --- Best-effort rate limit ------------------------------------------------
// In-memory and per-isolate: the counter lives in this Worker's memory only,
// resets whenever the isolate restarts, and is NOT shared between Cloudflare's
// edge servers. It slows casual spam down; it is not bulletproof.
const RATE_LIMIT_MAX = 5;            // max messages ...
const RATE_LIMIT_WINDOW_MS = 60_000; // ... per minute, per IP
const recentHits = new Map();

const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // Telegram's sendPhoto accepts photos up to 10 MB
const CAPTION_LIMIT = 1024;               // Telegram's documented caption limit
const TEXT_LIMIT = 4096;                  // Telegram's documented limit for one message
const SEND_TIMEOUT_MS = 15000;

const FIELD_KEYS = ["business", "name", "phone", "email", "topic", "message", "website", "reference"];
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L — easy to read aloud
const TRUNCATED_NOTE = "\n\n(Message truncated to fit Telegram's 4,096-character limit.)";
const CAPTION_NOTE = "\n\n(Truncated — the full message follows.)";

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";

    if (request.method === "OPTIONS") {
      // CORS preflight for browser POSTs.
      if (!corsAllowed(origin, env)) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: corsHeaders(origin, env) });
    }

    if (request.method === "GET") {
      return jsonResponse(request, env, {
        ok: true,
        service: "lead-capture-to-telegram",
        status: "running",
        hint: "POST form submissions here as JSON or multipart form data. See the project README.",
      });
    }

    if (request.method !== "POST") {
      return jsonResponse(request, env, { ok: false, error: "Use POST to submit a message." }, 405);
    }

    // --- Read the submission (JSON or multipart form data) ---
    let submission;
    try {
      submission = await readSubmission(request);
    } catch (err) {
      return jsonResponse(request, env, { ok: false, error: "Could not read the submission. Send it as JSON or multipart form data." }, 400);
    }

    // --- Honeypot ---
    // Real visitors never fill the hidden "website" field, so a value means a
    // bot. Answer 200 {"ok":true} anyway so bots cannot tell they were caught.
    if (str(submission.fields.website).trim() !== "") {
      return jsonResponse(request, env, { ok: true });
    }

    // --- Rate limit (best-effort, see the note at the top) ---
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (isRateLimited(ip)) {
      return jsonResponse(request, env, { ok: false, error: "Too many messages from this address. Please wait a minute and try again." }, 429);
    }

    // --- Required fields (plain errors, safe to show to visitors) ---
    const name = str(submission.fields.name).trim();
    const phone = str(submission.fields.phone).trim();
    const topic = str(submission.fields.topic).trim();
    const message = str(submission.fields.message).trim();

    if (name.length < 2) {
      return jsonResponse(request, env, { ok: false, error: "Please provide your name." }, 400);
    }
    if (!/^[0-9+()\-\s]+$/.test(phone) || (phone.match(/\d/g) || []).length < 7) {
      return jsonResponse(request, env, { ok: false, error: "Please provide a phone number with at least 7 digits." }, 400);
    }
    if (!topic) {
      return jsonResponse(request, env, { ok: false, error: "Please choose a topic." }, 400);
    }
    if (message.length < 10) {
      return jsonResponse(request, env, { ok: false, error: "Please write a message of at least 10 characters." }, 400);
    }

    // --- Photo (optional) ---
    const photo = submission.photo;
    if (photo) {
      if (!photo.type || !photo.type.startsWith("image/")) {
        return jsonResponse(request, env, { ok: false, error: "The attachment must be an image file." }, 400);
      }
      if (photo.size > MAX_PHOTO_BYTES) {
        return jsonResponse(request, env, { ok: false, error: "The image is too large — the maximum is 10 MB." }, 400);
      }
    }

    // --- Reference number ---
    // The form generates its own reference (business-name prefix + 6 random
    // characters, e.g. "WC-4KD9PX") so the success screen can show it at once.
    // Direct API calls without one — like the README curl test — get MSG-XXXXXX.
    let reference = str(submission.fields.reference).trim().toUpperCase();
    if (!/^[A-Z0-9]{1,6}-[A-Z0-9]{4,10}$/.test(reference)) {
      reference = "MSG-" + randomCode(6);
    }

    // --- Secrets (Worker secrets, read from env only, never hard-coded) ---
    if (!env.BOT_TOKEN || !env.CHAT_ID) {
      return jsonResponse(request, env, { ok: false, error: "Worker is not configured: set the BOT_TOKEN and CHAT_ID secrets (see README)." }, 500);
    }

    // --- Forward to Telegram ---
    const text = clampText(buildTelegramText(submission, reference));
    try {
      if (photo) {
        await sendPhoto(env, photo, text);
      } else {
        await sendMessage(env, text);
      }
    } catch (err) {
      return jsonResponse(request, env, { ok: false, error: "The message could not be delivered to Telegram. Please try again in a moment." }, 502);
    }

    return jsonResponse(request, env, { ok: true, reference: reference });
  },
};

// --- Reading the submission -------------------------------------------------

async function readSubmission(request) {
  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();

  if (contentType.indexOf("multipart/form-data") !== -1) {
    const form = await request.formData();
    const fields = {};
    for (const key of FIELD_KEYS) {
      const value = form.get(key);
      fields[key] = typeof value === "string" ? value : "";
    }
    const photo = form.get("photo");
    const isFile = photo && typeof photo === "object" && typeof photo.size === "number";
    return { fields: fields, photo: isFile ? photo : null };
  }

  if (contentType.indexOf("application/json") !== -1) {
    const data = await request.json();
    const fields = {};
    for (const key of FIELD_KEYS) {
      fields[key] = data && typeof data[key] === "string" ? data[key] : "";
    }
    return { fields: fields, photo: null };
  }

  throw new Error("Unsupported content type: send JSON or multipart form data.");
}

// --- Telegram ----------------------------------------------------------------

function buildTelegramText(submission, reference) {
  const f = submission.fields;
  const lines = ["New message via website"];
  const business = str(f.business).trim();
  if (business) lines.push("Business: " + business);
  lines.push("Topic: " + str(f.topic).trim());
  lines.push("Name: " + str(f.name).trim());
  lines.push("Phone: " + str(f.phone).trim());
  const email = str(f.email).trim();
  if (email) lines.push("Email: " + email);
  if (submission.photo) lines.push("Photo: " + (submission.photo.name || "photo"));
  lines.push("Reference: " + reference);
  lines.push("", "Message:", str(f.message).trim());
  return lines.join("\n");
}

async function sendMessage(env, text) {
  // No parse_mode: the text goes out as plain text, so visitor input cannot
  // break Telegram formatting and needs no escaping.
  const res = await fetchWithTimeout("https://api.telegram.org/bot" + env.BOT_TOKEN + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: env.CHAT_ID, text: text }),
  });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out || out.ok !== true) {
    throw new Error("Telegram sendMessage failed");
  }
}

async function sendPhoto(env, photo, text) {
  // Telegram caps captions at 1,024 characters. Send the whole text as the
  // caption when it fits; otherwise send a shortened caption plus the full
  // text as a follow-up message, so nothing is lost.
  let caption = text;
  let followUp = null;
  if (text.length > CAPTION_LIMIT) {
    caption = text.slice(0, CAPTION_LIMIT - CAPTION_NOTE.length) + CAPTION_NOTE;
    followUp = text;
  }
  const form = new FormData();
  form.append("chat_id", env.CHAT_ID);
  form.append("caption", caption);
  form.append("photo", photo, photo.name || "photo.jpg");
  const res = await fetchWithTimeout("https://api.telegram.org/bot" + env.BOT_TOKEN + "/sendPhoto", {
    method: "POST",
    body: form,
  });
  const out = await res.json().catch(() => null);
  if (!res.ok || !out || out.ok !== true) {
    throw new Error("Telegram sendPhoto failed");
  }
  if (followUp) {
    await sendMessage(env, followUp);
  }
}

async function fetchWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    return await fetch(url, Object.assign({}, options, { signal: controller.signal }));
  } finally {
    clearTimeout(timer);
  }
}

function clampText(text) {
  if (text.length <= TEXT_LIMIT) return text;
  return text.slice(0, TEXT_LIMIT - TRUNCATED_NOTE.length) + TRUNCATED_NOTE;
}

// --- Rate limiting -------------------------------------------------------------

function isRateLimited(ip) {
  const now = Date.now();
  const entry = recentHits.get(ip);
  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    if (recentHits.size > 10000) recentHits.clear(); // keep the map bounded
    recentHits.set(ip, { windowStart: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT_MAX;
}

// --- CORS ------------------------------------------------------------------------

function corsAllowed(origin, env) {
  const allowed = (env && env.ALLOWED_ORIGIN) || "*";
  if (allowed === "*") return true;
  if (!origin) return true; // non-browser clients (curl, monitoring) send no Origin header
  return origin === allowed;
}

function corsHeaders(origin, env) {
  const allowed = (env && env.ALLOWED_ORIGIN) || "*";
  return {
    "Access-Control-Allow-Origin": allowed === "*" ? "*" : origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}

function jsonResponse(request, env, body, status = 200) {
  const origin = request.headers.get("Origin") || "";
  const headers = { "Content-Type": "application/json; charset=utf-8" };
  if (corsAllowed(origin, env)) {
    Object.assign(headers, corsHeaders(origin, env));
  }
  return new Response(JSON.stringify(body) + "\n", { status: status, headers: headers });
}

// --- Helpers -----------------------------------------------------------------------

function str(value) {
  return typeof value === "string" ? value : "";
}

function randomCode(length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let code = "";
  for (let i = 0; i < length; i++) {
    code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return code;
}
