/* ==========================================================================
   lead-capture-to-telegram — form logic (demo page)
   --------------------------------------------------------------------------
   Everything a business needs to change lives in the CONFIG object below.
   Edit CONFIG (plus the <title> and meta description in index.html) and the
   whole page follows: hero, footer, topics, success screen, and the prefix
   of the reference number (e.g. "Willow Café" -> "WC-4KD9PX").

   With CONFIG.telegram.workerUrl left as "" the page runs in demo mode:
   submitting shows the success screen plus the exact message text that
   WOULD have been sent to Telegram — but nothing leaves the browser.
   ========================================================================== */

const CONFIG = {
  business: {
    // Willow Café is a fictional demo business — its phone, email and address
    // are placeholders. Replace every value here with your own before launch.
    name: "Willow Café",
    tagline: "Coffee, brunch and cake in Maple Hollow. Send a message and we will call you back.",
    phone: "+1 (000) 000-0000",
    email: "hello@example.com",
    address: "1 Market Square, Maple Hollow",
    openingHours: "Open Tue–Sun, 8:00–16:00",
  },

  // Options in the "Topic" dropdown, in this order.
  topics: [
    "General question",
    "Book an appointment",
    "Ask for a quote",
    "Feedback",
  ],

  telegram: {
    // Your deployed Worker URL, for example:
    //   "https://lead-capture-to-telegram.your-subdomain.workers.dev"
    // Leave it as "" to run in demo mode (nothing is sent anywhere).
    workerUrl: "",
  },

  success: {
    // Wording shown on the success screen. There is no email auto-reply:
    // this screen is the only confirmation a visitor gets.
    title: "Message sent",
    body: "Thank you — the owner has your message and usually replies by phone the same day.",
    demoNote: "Demo mode — nothing was sent. Set up the Worker (see README) to receive real messages.",
    demoPreviewLabel: "Message text that would have been sent to Telegram:",
    sendAnother: "Send another message",
  },
};

/* ----- Everything below runs the form; there is nothing to edit here. ----- */

(function () {
  "use strict";

  const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // 10 MB — Telegram's sendPhoto accepts photos up to 10 MB
  const SEND_TIMEOUT_MS = 15000;

  // Field id pairs: [input id, matching error <p> id]
  const FIELDS = [
    ["f-name", "e-name"],
    ["f-phone", "e-phone"],
    ["f-email", "e-email"],
    ["f-topic", "e-topic"],
    ["f-message", "e-message"],
    ["f-photo", "e-photo"],
  ];

  const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L — easy to read aloud

  const el = (id) => document.getElementById(id);

  let refs;       // element references, populated in init()
  let sending = false;

  function init() {
    refs = {
      form: el("contact-form"),
      formCard: el("form-card"),
      successCard: el("success-card"),
      submitBtn: el("submit-btn"),
      sendAnotherBtn: el("send-another"),
      formStatus: el("form-status"),
      website: el("f-website"),
      photoInput: el("f-photo"),
      photoFileName: el("photo-file-name"),
      successTitle: el("success-title"),
      successBody: el("success-body"),
      sentName: el("sent-name"),
      sentTopic: el("sent-topic"),
      sentMessage: el("sent-message"),
      sentPhotoRow: el("sent-photo-row"),
      sentPhoto: el("sent-photo"),
      sentReference: el("sent-reference"),
      demoNote: el("demo-note"),
      demoNoteText: el("demo-note-text"),
      demoPreviewLabel: el("demo-preview-label"),
      demoPreview: el("demo-preview"),
      heroBusiness: el("hero-business"),
      heroTagline: el("hero-tagline"),
      footerBusiness: el("footer-business"),
      footerPhone: el("footer-phone"),
      footerEmail: el("footer-email"),
      footerAddress: el("footer-address"),
      footerHours: el("footer-hours"),
    };

    applyConfig();
    wireEvents();
  }

  /* ---- CONFIG onto the page ------------------------------------------------ */

  function applyConfig() {
    refs.heroBusiness.textContent = CONFIG.business.name;
    refs.heroTagline.textContent = CONFIG.business.tagline;
    refs.footerBusiness.textContent = CONFIG.business.name;
    refs.footerPhone.textContent = CONFIG.business.phone;
    refs.footerPhone.href = "tel:" + CONFIG.business.phone.replace(/[^0-9+]/g, "");
    refs.footerEmail.textContent = CONFIG.business.email;
    refs.footerEmail.href = "mailto:" + CONFIG.business.email;
    refs.footerAddress.textContent = CONFIG.business.address;
    refs.footerHours.textContent = CONFIG.business.openingHours;

    const topic = el("f-topic");
    topic.textContent = "";
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Choose a topic…";
    topic.appendChild(placeholder);
    CONFIG.topics.forEach(function (t) {
      const option = document.createElement("option");
      option.value = t;
      option.textContent = t;
      topic.appendChild(option);
    });

    refs.successTitle.textContent = CONFIG.success.title;
    refs.successBody.textContent = CONFIG.success.body;
    refs.demoNoteText.textContent = CONFIG.success.demoNote;
    refs.demoPreviewLabel.textContent = CONFIG.success.demoPreviewLabel;
    refs.sendAnotherBtn.textContent = CONFIG.success.sendAnother;
  }

  /* ---- events ----------------------------------------------------------------- */

  function wireEvents() {
    // Clear a field's error as soon as the visitor edits it again.
    FIELDS.forEach(function (pair) {
      const input = el(pair[0]);
      const eventType = (input.tagName === "SELECT" || input.type === "file") ? "change" : "input";
      input.addEventListener(eventType, function () { setError(pair[0], pair[1], ""); });
    });

    refs.photoInput.addEventListener("change", onPhotoChange);
    refs.form.addEventListener("submit", onSubmit);
    refs.sendAnotherBtn.addEventListener("click", resetToForm);
  }

  /* ---- validation ----------------------------------------------------------------- */

  function setError(inputId, errorId, message) {
    const box = el(errorId);
    box.textContent = message || "";
    box.hidden = !message;
    const input = el(inputId);
    if (message) {
      input.setAttribute("aria-invalid", "true");
    } else {
      input.removeAttribute("aria-invalid");
    }
  }

  const rules = {
    name: (v) => (v.trim().length >= 2 ? "" : "Please enter your name (at least 2 characters)."),
    phone: (v) => {
      const t = v.trim();
      if (!t) return "Please enter a phone number so we can call you back.";
      if (!/^[0-9+()\-\s]+$/.test(t)) return "The phone number can only contain digits, spaces and + ( ) -.";
      if ((t.match(/\d/g) || []).length < 7) return "Please enter a phone number with at least 7 digits.";
      return "";
    },
    email: (v) => {
      const t = v.trim();
      if (!t) return "";
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? "" : "That email address does not look right — check it, or leave the field empty.";
    },
    topic: (v) => (v ? "" : "Please choose a topic."),
    message: (v) => (v.trim().length >= 10 ? "" : "Please write at least 10 characters so we can help you properly."),
  };

  function photoProblem(file) {
    if (!file) return "";
    if (!file.type || file.type.indexOf("image/") !== 0) return "Please attach an image file (JPG, PNG, WebP or GIF).";
    if (file.size > MAX_PHOTO_BYTES) return "That photo is too big — please choose an image under 10 MB.";
    return "";
  }

  function onPhotoChange() {
    const file = refs.photoInput.files && refs.photoInput.files[0] ? refs.photoInput.files[0] : null;
    const problem = photoProblem(file);
    setError("f-photo", "e-photo", problem);
    if (problem) {
      refs.photoInput.value = "";
      refs.photoFileName.hidden = true;
      refs.photoFileName.textContent = "";
      return;
    }
    if (file) {
      refs.photoFileName.textContent = file.name + " (" + (file.size / (1024 * 1024)).toFixed(1) + " MB)";
      refs.photoFileName.hidden = false;
    } else {
      refs.photoFileName.hidden = true;
      refs.photoFileName.textContent = "";
    }
  }

  /* ---- reference number ------------------------------------------------------------------ */

  // Prefix from the business name: "Willow Café" -> "WC". Falls back to "MSG".
  function referencePrefix() {
    const words = CONFIG.business.name.trim().split(/\s+/);
    let prefix = "";
    for (let i = 0; i < words.length && prefix.length < 4; i++) {
      const match = words[i].match(/[A-Za-z]/);
      if (match) prefix += match[0].toUpperCase();
    }
    return prefix || "MSG";
  }

  function randomCode(length) {
    let code = "";
    try {
      const bytes = new Uint32Array(length);
      crypto.getRandomValues(bytes);
      for (let i = 0; i < length; i++) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    } catch (err) {
      for (let j = 0; j < length; j++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    return code;
  }

  function makeReference() {
    return referencePrefix() + "-" + randomCode(6);
  }

  /* ---- Telegram message text (mirrors worker.js) -------------------------------------------- */

  function buildTelegramText(data) {
    const lines = [
      "New message via website",
      "Business: " + data.business,
      "Topic: " + data.topic,
      "Name: " + data.name,
      "Phone: " + data.phone,
    ];
    if (data.email) lines.push("Email: " + data.email);
    if (data.photoName) lines.push("Photo: " + data.photoName);
    lines.push("Reference: " + data.reference);
    lines.push("", "Message:", data.message);
    return lines.join("\n");
  }

  /* ---- submit ---------------------------------------------------------------------------------- */

  function onSubmit(event) {
    event.preventDefault();
    if (sending) return;

    setFormStatus("");

    const data = {
      business: CONFIG.business.name,
      name: el("f-name").value.trim(),
      phone: el("f-phone").value.trim(),
      email: el("f-email").value.trim(),
      topic: el("f-topic").value,
      message: el("f-message").value.trim(),
      website: refs.website.value,
      photoName: "",
      photoFile: null,
    };

    // Honeypot: humans never see this field, so a value means a bot.
    // Refuse to send; show a generic error that reveals nothing.
    if (data.website) {
      setFormStatus("Sorry — the message could not be sent. Please try again.");
      return;
    }

    const photo = refs.photoInput.files && refs.photoInput.files[0] ? refs.photoInput.files[0] : null;
    const checks = [
      ["f-name", "e-name", rules.name(data.name)],
      ["f-phone", "e-phone", rules.phone(data.phone)],
      ["f-email", "e-email", rules.email(data.email)],
      ["f-topic", "e-topic", rules.topic(data.topic)],
      ["f-message", "e-message", rules.message(data.message)],
      ["f-photo", "e-photo", photoProblem(photo)],
    ];
    let firstInvalid = null;
    checks.forEach(function (check) {
      setError(check[0], check[1], check[2]);
      if (check[2] && !firstInvalid) firstInvalid = el(check[0]);
    });
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    if (photo) {
      data.photoFile = photo;
      data.photoName = photo.name;
    }
    data.reference = makeReference();

    // Disable the button so double-clicks cannot send twice.
    sending = true;
    refs.submitBtn.disabled = true;

    const finish = () => {
      sending = false;
      refs.submitBtn.disabled = false;
    };

    if (!CONFIG.telegram.workerUrl) {
      // Demo mode: nothing leaves the browser. Show the success screen, the
      // demo note, and the exact text that would have gone to Telegram.
      showSuccess(data, true, "");
      finish();
      return;
    }

    postToWorker(data)
      .then(function (reply) {
        if (reply && reply.ok) {
          showSuccess(data, false, reply.reference);
        } else {
          setFormStatus((reply && reply.error) || "Sorry — sending failed. Please try again, or call " + CONFIG.business.phone + ".");
        }
        finish();
      })
      .catch(function () {
        setFormStatus("Sorry — sending failed. Please try again, or call " + CONFIG.business.phone + ".");
        finish();
      });
  }

  function showSuccess(data, demoMode, liveReference) {
    refs.sentName.textContent = data.name;
    refs.sentTopic.textContent = data.topic;
    refs.sentMessage.textContent = data.message;
    if (data.photoName) {
      refs.sentPhoto.textContent = data.photoName;
      refs.sentPhotoRow.hidden = false;
    } else {
      refs.sentPhoto.textContent = "";
      refs.sentPhotoRow.hidden = true;
    }
    refs.sentReference.textContent = liveReference || data.reference;
    refs.demoNote.hidden = !demoMode;
    if (demoMode) {
      refs.demoPreview.textContent = buildTelegramText(data);
    }
    refs.formCard.hidden = true;
    refs.successCard.hidden = false;
    refs.successTitle.focus();
  }

  function resetToForm() {
    refs.form.reset();
    refs.photoFileName.hidden = true;
    refs.photoFileName.textContent = "";
    FIELDS.forEach(function (pair) { setError(pair[0], pair[1], ""); });
    setFormStatus("");
    refs.successCard.hidden = true;
    refs.formCard.hidden = false;
    el("f-name").focus();
  }

  function setFormStatus(message) {
    refs.formStatus.textContent = message || "";
    refs.formStatus.hidden = !message;
  }

  /* ---- sending -------------------------------------------------------------------------------------- */

  function postToWorker(data) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);

    let request;
    if (data.photoFile) {
      // With a photo: send multipart form data so the Worker can forward the
      // image to Telegram with sendPhoto (the text becomes the caption).
      const form = new FormData();
      form.append("business", data.business);
      form.append("name", data.name);
      form.append("phone", data.phone);
      form.append("email", data.email);
      form.append("topic", data.topic);
      form.append("message", data.message);
      form.append("website", data.website);
      form.append("reference", data.reference);
      form.append("photo", data.photoFile, data.photoFile.name);
      request = fetch(CONFIG.telegram.workerUrl, { method: "POST", body: form, signal: controller.signal });
    } else {
      // Without a photo: plain JSON.
      request = fetch(CONFIG.telegram.workerUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          business: data.business,
          name: data.name,
          phone: data.phone,
          email: data.email,
          topic: data.topic,
          message: data.message,
          website: data.website,
          reference: data.reference,
        }),
        signal: controller.signal,
      });
    }

    return request
      .then((response) => response.json())
      .then((reply) => {
        clearTimeout(timer);
        if (reply && typeof reply === "object") return reply;
        return { ok: false, error: "The server gave an unexpected reply. Please try again." };
      })
      .catch((err) => {
        clearTimeout(timer);
        throw err;
      });
  }

  /* ---- boot ------------------------------------------------------------------------------------------- */

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
