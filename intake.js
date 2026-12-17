(function () {
  "use strict";
  const S = window.LGB_SERVICES, B = window.LGB_BRAND, C = window.LGB_CONFIG || {};
  const main = document.getElementById("main");
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const CONSENT = "I agree to be contacted about this request by email or the method I chose. I can ask for my details to be deleted at any time.";

  document.getElementById("brand").textContent = B.name;
  const params = new URLSearchParams(location.search);
  const sid = params.get("service");

  if (!sid || !S[sid]) {
    document.title = B.name + " | Get help";
    main.innerHTML = `<section class="hero"><h1>${esc(B.tagline)}</h1>
      <p>Choose what you need help with. It takes two minutes, and we reply within one business day.</p></section>
      <section class="grid">${Object.entries(S).map(([id, s]) =>
        `<a class="card" href="./?service=${encodeURIComponent(id)}"><h2>${esc(s.title)}</h2><p>${esc(s.lead)}</p><span>Get help &rarr;</span></a>`).join("")}</section>`;
    return;
  }

  const s = S[sid];
  document.title = s.title + " | " + B.name;
  main.innerHTML = `
    <section class="hero"><h1>${esc(s.title)}</h1><p>${esc(s.lead)}</p></section>
    <section class="two">
      <div class="info">
        <h2>What we help with</h2><ul>${s.helps.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>
        <h2>What we don't do</h2><ul class="no">${s.excluded.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>
      </div>
      <form id="f" novalidate>
        <h2>Tell us what's happening</h2>
        <label>Your name<input name="name" required maxlength="100" autocomplete="name"></label>
        <label>Email<input name="email" type="email" required maxlength="200" autocomplete="email"></label>
        <label>Phone or WhatsApp <em>(optional)</em><input name="phone" maxlength="40" autocomplete="tel"></label>
        <label>Business or brand <em>(optional)</em><input name="business_name" maxlength="150" autocomplete="organization"></label>
        <label>Country <em>(optional)</em><input name="country" maxlength="80" autocomplete="country-name"></label>
        <label>How should we contact you?
          <select name="preferred_contact"><option value="email">Email</option><option value="phone">Phone call</option><option value="whatsapp">WhatsApp</option></select></label>
        <label>How urgent is it?
          <select name="urgency"><option value="urgent">Urgent: it's costing me now</option><option value="normal" selected>Soon</option><option value="exploring">Just exploring</option></select></label>
        <label>What's the problem?<textarea name="message" required minlength="20" maxlength="3000" rows="6" placeholder="${esc(s.prompt)}"></textarea></label>
        <p class="warn">Never send passwords, login codes or ID documents through this form.</p>
        <label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
        <label class="check"><input type="checkbox" name="consent" required> <span>${esc(CONSENT)}</span></label>
        <button type="submit">Send request</button>
        <p id="msg" role="status"></p>
      </form>
    </section>`;

  const f = document.getElementById("f"), msg = document.getElementById("msg");
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f).entries());
    if (!d.consent) { msg.textContent = "Please tick the box to agree to be contacted."; return; }
    if (/\b(password|passcode)\s*[:=]/i.test(d.message)) { msg.textContent = "Please remove any passwords from your message."; return; }
    const btn = f.querySelector("button"); btn.disabled = true; msg.textContent = "Sending...";
    try {
      const r = await fetch(C.url + "/rest/v1/rpc/submit_inquiry", {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: C.key, Authorization: "Bearer " + C.key },
        body: JSON.stringify({ p: { ...d, consent: true, consent_text: CONSENT, service_id: sid, is_test: params.get("test") === "1" } })
      });
      const out = await r.json();
      if (r.ok && out.ok) {
        f.innerHTML = `<h2>Thank you, we've got it.</h2><p>We'll reply within one business day.${out.reference ? ` Your reference is <strong>${esc(out.reference)}</strong>.` : ""}</p>`;
      } else {
        msg.textContent = (out && out.error) || "Something went wrong. Please try again."; btn.disabled = false;
      }
    } catch (_) {
      msg.textContent = "Couldn't send. Check your connection and try again."; btn.disabled = false;
    }
  });
})();
