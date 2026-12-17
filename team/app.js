// LGB SLOP sales dashboard. All access control lives in the database (RLS + checked
// functions); this page only shows what the signed-in user is allowed to read.
"use strict";

const hashParams = new URLSearchParams(location.hash.slice(1));
const LINK_TYPE = hashParams.get("type");            // invite | recovery | null
const LINK_ERROR = hashParams.get("error_description");
const CFG = window.LGB_CONFIG || {};
const sb = window.supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: true, detectSessionInUrl: true } });

const STAGES = ["discovered", "qualified", "sales_ready", "handed_off", "accepted", "converted", "declined", "dead"];
const NEXT = {   // stages a user can move to directly; accepted/converted have their own forms
  discovered: ["qualified", "dead"], qualified: ["sales_ready", "dead"],
  sales_ready: ["declined", "dead"], handed_off: ["dead"], accepted: ["dead"],
};
const state = { me: null, tab: "leads", services: [], reps: [], assignments: {}, leads: [] };

// ------------------------------------------------------------------ helpers
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const show = (id) => ["login", "setpw", "app"].forEach((v) => ($("#view-" + v).hidden = v !== id));
const fmtDate = (s) => (s ? new Date(s).toLocaleString() : "—");
const money = (minor, cur) => (minor == null ? "not recorded" : `${cur || ""} ${(minor / 100).toLocaleString(undefined, { minimumFractionDigits: 2 })}`.trim());
const isAdmin = () => state.me && state.me.role === "admin";
let toastTimer;
function toast(msg, bad = false) {
  const t = $("#toast"); t.textContent = msg; t.className = bad ? "bad" : ""; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 4500);
}
async function q(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message || String(error));
  return data;
}
async function rpc(fn, args) {
  try { const out = await q(sb.rpc(fn, args)); return { ok: true, out }; }
  catch (e) { toast(e.message, true); return { ok: false }; }
}
const pill = (s) => `<span class="pill ${esc(s)}">${esc(s)}</span>`;

// ------------------------------------------------------------------ auth
async function boot() {
  if (!CFG.url || !CFG.key) { document.body.innerHTML = "<p style='padding:20px'>config.js missing. Start the dashboard with <code>python -m leadgen.dashboard</code>.</p>"; return; }
  if (LINK_ERROR) toast(LINK_ERROR.replace(/\+/g, " "), true);
  const { data: { session } } = await sb.auth.getSession();
  if (session && (LINK_TYPE === "invite" || LINK_TYPE === "recovery")) { history.replaceState(null, "", location.pathname); show("setpw"); return; }
  if (!session) { show("login"); return; }
  await startApp();
}

$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { error } = await sb.auth.signInWithPassword({ email: $("#login-email").value.trim(), password: $("#login-password").value });
  $("#login-password").value = "";
  if (error) return toast(error.message, true);
  await startApp();
});
$("#forgot").addEventListener("click", async () => {
  const email = $("#login-email").value.trim();
  if (!email) return toast("Type your email first.", true);
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  toast(error ? error.message : "If that email has an account, a reset link is on its way.", !!error);
});
$("#setpw-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const a = $("#pw1").value, b = $("#pw2").value;
  if (a !== b) return toast("Passwords do not match.", true);
  const { error } = await sb.auth.updateUser({ password: a });
  $("#pw1").value = $("#pw2").value = "";
  if (error) return toast(error.message, true);
  toast("Password saved.");
  await startApp();
});
$("#signout").addEventListener("click", async () => { await sb.auth.signOut(); state.me = null; show("login"); });

async function startApp() {
  try { state.me = await q(sb.rpc("whoami")); } catch (e) { toast(e.message, true); }
  if (!state.me) {
    await sb.auth.signOut();
    show("login");
    return toast("This account is not active on the dashboard. Ask the operator.", true);
  }
  $("#me").textContent = `${state.me.full_name} · ${state.me.role === "admin" ? "Admin" : "Sales rep"}`;
  show("app");
  state.services = await q(sb.from("service_categories").select("service_id,code,name").order("priority"));
  state.reps = await q(sb.rpc("rep_directory"));
  renderTabs();
  await openTab(state.tab);
}

// ------------------------------------------------------------------ tabs
function renderTabs() {
  const tabs = [["leads", "Leads"], ["pipeline", "Pipeline"], ["conversions", "Conversions"]];
  if (isAdmin()) tabs.push(["commission", "Commission"], ["reps", "Team"], ["activity", "Activity"]);
  $("#tabs").innerHTML = tabs.map(([k, l]) => `<button data-tab="${k}" class="${k === state.tab ? "on" : ""}">${l}</button>`).join("");
  $("#tabs").onclick = (e) => { const t = e.target.dataset.tab; if (t) openTab(t); };
}
async function openTab(tab) {
  state.tab = tab;
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  $("#main").innerHTML = "<p class='muted'>Loading…</p>";
  try { await ({ leads: tabLeads, pipeline: tabPipeline, conversions: tabConversions, commission: tabCommission, reps: tabReps, activity: tabActivity }[tab])(); }
  catch (e) { $("#main").innerHTML = `<div class="empty">Could not load: ${esc(e.message)}</div>`; }
}

async function loadLeads() {
  state.leads = await q(sb.from("leads").select("lead_id,service_id,qualification_status,intent_level,intent_score,problem_summary,public_username,contact_permission,is_test,created_at").order("created_at", { ascending: false }).limit(500));
  const asg = await q(sb.from("lead_assignments").select("lead_id,rep_id"));
  state.assignments = Object.fromEntries(asg.map((a) => [a.lead_id, a.rep_id]));
}
const repName = (id) => (state.reps.find((r) => r.rep_id === id) || {}).full_name || id || "—";

async function tabLeads() {
  await loadLeads();
  const f = state.filters || (state.filters = { service: "", stage: "", mine: !isAdmin(), text: "" });
  $("#main").innerHTML = `
    <div class="filters">
      <label>Service <select id="f-service"><option value="">All</option>${state.services.map((s) => `<option value="${esc(s.service_id)}">${esc(s.code)} · ${esc(s.name)}</option>`).join("")}</select></label>
      <label>Stage <select id="f-stage"><option value="">All</option>${STAGES.map((s) => `<option>${s}</option>`).join("")}</select></label>
      <label>Search <input id="f-text" placeholder="ID, user or problem"></label>
      ${isAdmin() ? `<label><span><input type="checkbox" id="f-mine"> Only unassigned</span></label>` : ""}
      <button class="secondary" id="f-export" title="Download the leads shown, with contact details">Export CSV</button>
    </div>
    <div id="lead-table"></div>`;
  $("#f-service").value = f.service; $("#f-stage").value = f.stage; $("#f-text").value = f.text;
  if (isAdmin()) $("#f-mine").checked = !!f.unassigned;
  const redraw = () => {
    f.service = $("#f-service").value; f.stage = $("#f-stage").value; f.text = $("#f-text").value.toLowerCase();
    if (isAdmin()) f.unassigned = $("#f-mine").checked;
    const rows = state.leads.filter((l) => (!f.service || l.service_id === f.service) && (!f.stage || l.qualification_status === f.stage)
      && (!f.unassigned || !state.assignments[l.lead_id])
      && (!f.text || [l.lead_id, l.public_username, l.problem_summary].join(" ").toLowerCase().includes(f.text)));
    state.shown = rows.map((l) => l.lead_id);
    $("#lead-table").innerHTML = rows.length ? `<table><thead><tr><th>Lead</th><th>Service</th><th>Stage</th><th>Intent</th><th>Problem</th><th>Assigned</th><th>Found</th></tr></thead><tbody>${
      rows.map((l) => `<tr class="click" data-id="${esc(l.lead_id)}"><td><b>${esc(l.lead_id)}</b> ${l.is_test ? pill("test") : ""}</td><td>${esc(l.service_id)}</td><td>${pill(l.qualification_status)}</td><td>${esc(l.intent_level)} ${esc(l.intent_score)}</td><td>${esc((l.problem_summary || "").slice(0, 90))}</td><td>${esc(repName(state.assignments[l.lead_id]))}</td><td>${fmtDate(l.created_at)}</td></tr>`).join("")
    }</tbody></table>` : `<div class="empty">${state.leads.length ? "No leads match these filters." : isAdmin() ? "No leads yet. They appear here once discovery runs." : "No leads are assigned to you yet."}</div>`;
  };
  ["#f-service", "#f-stage", "#f-text", "#f-mine"].forEach((s) => $(s) && $(s).addEventListener("input", redraw));
  $("#lead-table").onclick = (e) => { const tr = e.target.closest("tr[data-id]"); if (tr) openLead(tr.dataset.id); };
  $("#f-export").onclick = () => exportCsv(state.shown || []);
  redraw();
}

async function tabPipeline() {
  await loadLeads();
  const real = state.leads.filter((l) => !l.is_test);
  const by = {};
  real.forEach((l) => { by[l.service_id] = by[l.service_id] || {}; by[l.service_id][l.qualification_status] = (by[l.service_id][l.qualification_status] || 0) + 1; });
  const tot = (s) => real.filter((l) => l.qualification_status === s).length;
  $("#main").innerHTML = `
    <div class="tiles">${STAGES.slice(0, 6).map((s) => `<div class="tile"><span class="muted">${s}</span><b>${tot(s)}</b></div>`).join("")}</div>
    ${real.length ? `<table><thead><tr><th>Service</th>${STAGES.map((s) => `<th class="num">${s}</th>`).join("")}</tr></thead><tbody>${
      state.services.map((s) => `<tr><td>${esc(s.code)} · ${esc(s.name)}</td>${STAGES.map((st) => `<td class="num">${(by[s.service_id] || {})[st] || 0}</td>`).join("")}</tr>`).join("")
    }</tbody></table>` : `<div class="empty">No leads ${isAdmin() ? "yet" : "assigned to you yet"}, so there is no pipeline to show.</div>`}
    <p class="muted">${isAdmin() ? "All leads, test records excluded." : "Only leads assigned to you."}</p>`;
}

async function tabConversions() {
  const rows = await q(sb.from("conversions").select("conversion_id,lead_id,client,deal_value_minor,currency,verification,is_test,converted_at").order("converted_at", { ascending: false }));
  $("#main").innerHTML = rows.length ? `<table><thead><tr><th>Conversion</th><th>Lead</th><th>Client</th><th class="num">Value</th><th>Verification</th><th>Date</th>${isAdmin() ? "<th></th>" : ""}</tr></thead><tbody>${
    rows.map((r) => `<tr><td>${esc(r.conversion_id)} ${r.is_test ? pill("test") : ""}</td><td>${esc(r.lead_id)}</td><td>${esc(r.client)}</td><td class="num">${esc(money(r.deal_value_minor, r.currency))}</td><td>${pill(r.verification)}</td><td>${fmtDate(r.converted_at)}</td>${
      isAdmin() ? `<td>${r.verification === "verified" ? "" : `<button class="secondary" data-verify="${esc(r.conversion_id)}">Mark verified</button>`}</td>` : ""}</tr>`).join("")
  }</tbody></table>` : `<div class="empty">No conversions recorded yet.</div>`;
  $("#main").onclick = async (e) => {
    const id = e.target.dataset.verify; if (!id) return;
    if (!confirm(`Mark ${id} as verified? Do this only after confirming payment or a signed agreement.`)) return;
    if ((await rpc("admin_verify_conversion", { p_conversion_id: id, p_note: "verified in dashboard" })).ok) { toast("Verified."); openTab("conversions"); }
  };
}

async function tabCommission() {
  const rows = await q(sb.from("commission_records").select("commission_id,lead_id,beneficiary,rep_id,commission_type,basis_points,fixed_amount_minor,amount_minor,currency,status,payment_ref,updated_at").order("updated_at", { ascending: false }));
  $("#main").innerHTML = `<p class="note">Commission terms with SLOP are not configured yet. Records below are read-only until they are.</p>` + (rows.length ? `<table><thead><tr><th>ID</th><th>Lead</th><th>Beneficiary</th><th>Type</th><th class="num">Amount</th><th>Status</th><th>Payment ref</th></tr></thead><tbody>${
    rows.map((r) => `<tr><td>${esc(r.commission_id)}</td><td>${esc(r.lead_id)}</td><td>${esc(r.beneficiary)} ${esc(r.rep_id ? repName(r.rep_id) : "")}</td><td>${esc(r.commission_type)} ${r.basis_points != null ? esc(r.basis_points / 100) + "%" : ""}</td><td class="num">${esc(money(r.amount_minor, r.currency))}</td><td>${pill(r.status)}</td><td>${esc(r.payment_ref || "—")}</td></tr>`).join("")
  }</tbody></table>` : `<div class="empty">No commission records.</div>`);
}

async function tabReps() {
  state.reps = await q(sb.rpc("rep_directory"));
  const load = {};
  (await q(sb.from("lead_assignments").select("rep_id"))).forEach((a) => (load[a.rep_id] = (load[a.rep_id] || 0) + 1));
  $("#main").innerHTML = `<p class="note">New people are invited by the operator from the server:<br><code>python -m leadgen.users invite --email … --name "…" --role sales_rep</code><br>They get an email link and choose their own password.</p>
    <table><thead><tr><th>Name</th><th>ID</th><th>Role</th><th class="num">Assigned leads</th><th>Status</th><th></th></tr></thead><tbody>${
      state.reps.map((r) => `<tr><td>${esc(r.full_name)}</td><td>${esc(r.rep_id)}</td><td>${esc(r.role)}</td><td class="num">${load[r.rep_id] || 0}</td><td>${r.active ? "active" : "inactive"}</td><td>${
        r.rep_id === state.me.rep_id ? "<span class='muted'>you</span>" : `<button class="secondary" data-rep="${esc(r.rep_id)}" data-active="${r.active ? "0" : "1"}">${r.active ? "Deactivate" : "Reactivate"}</button>`}</td></tr>`).join("")
    }</tbody></table>`;
  $("#main").onclick = async (e) => {
    const id = e.target.dataset.rep; if (!id) return;
    const on = e.target.dataset.active === "1";
    if (!on && !confirm(`Deactivate ${id}? They immediately lose access to all data.`)) return;
    if ((await rpc("admin_set_rep_active", { p_rep_id: id, p_active: on })).ok) { toast("Updated."); openTab("reps"); }
  };
}

async function tabActivity() {
  const rows = await q(sb.from("audit_logs").select("ts,actor,action,object_type,object_id,detail").order("ts", { ascending: false }).limit(150));
  $("#main").innerHTML = rows.length ? `<table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Object</th><th>Detail</th></tr></thead><tbody>${
    rows.map((r) => `<tr><td>${fmtDate(r.ts)}</td><td>${esc(r.actor)}</td><td>${esc(r.action)}</td><td>${esc(r.object_type)} ${esc(r.object_id)}</td><td>${esc((r.detail || "").slice(0, 160))}</td></tr>`).join("")
  }</tbody></table>` : `<div class="empty">No activity yet.</div>`;
}

// ------------------------------------------------------------------ reach-out + export
const TPL = window.LGB_TEMPLATES || { email: { _default: { subject: "", body: "" } }, public: "{reply}" };
const fill = (s, l) => s.replace(/\{name\}/g, (l.contact_info || {}).name || l.entity_name || "there")
  .replace(/\{ref\}/g, l.lead_id).replace(/\{problem\}/g, (l.problem_summary || "").slice(0, 300))
  .replace(/\{reply\}/g, l.suggested_response || "");

function reachOut(l, post) {
  const c = l.contact_info || {}, b = l.business_info || {};
  if (b.source === "google_places") {
    const mail = `mailto:?subject=${encodeURIComponent(b.email_subject || "")}&body=${encodeURIComponent(b.email_body || "")}`;
    return `<h3>How to reach them</h3>
      <div class="action reach">
        <p>Business found through its public Google listing. <b>Send the first message yourself</b>; find the email on their website's contact page. If they say no, record an opt-out in Telegram.</p>
        <dl><dt>Business</dt><dd>${esc(l.business_name || "—")} · ${esc(b.vertical || "")}, ${esc(b.city || "")}</dd>
          <dt>Google rating</dt><dd>${esc(b.rating)}★ from ${esc(b.review_count)} reviews <span class="muted">(checked ${esc(b.checked_at || "")})</span></dd>
          <dt>Phone</dt><dd>${esc(c.phone || "—")}</dd>
          <dt>Website</dt><dd>${c.website ? `<a href="${esc(c.website)}" target="_blank" rel="noopener noreferrer">${esc(c.website)}</a>` : "—"}</dd>
          <dt>Google Maps</dt><dd>${b.maps_url ? `<a href="${esc(b.maps_url)}" target="_blank" rel="noopener noreferrer">Open listing</a>` : "—"}</dd>
          <dt>Themes</dt><dd>${esc((b.themes || []).join(", ") || "—")}</dd>
          ${b.possible_policy_issues ? `<dt>Worth checking</dt><dd>${esc(b.possible_policy_issues)}</dd>` : ""}
          <dt>Outreach</dt><dd>${esc(l.outreach_status || "new")} · owner ${esc(l.owner_label || "—")}</dd></dl>
        <b>Email</b><input class="copy-src" value="${esc(b.email_subject || "")}" readonly><textarea class="copy-src" rows="10" readonly>${esc(b.email_body || "")}</textarea>
        <div class="row"><a class="btn" href="${esc(mail)}">Open in email</a><button class="secondary" data-copy>Copy email</button></div>
        <b>Call opener</b><textarea class="copy-src" rows="3" readonly>${esc(b.call_opener || "")}</textarea>
        <div class="row"><button class="secondary" data-copy>Copy call opener</button></div></div>`;
  }
  if (c.email || c.phone) {
    const t = TPL.email[l.service_id] || TPL.email._default;
    const subject = fill(t.subject, l), body = fill(t.body, l);
    const mail = `mailto:${encodeURIComponent(c.email || "")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    const wa = c.phone ? `https://wa.me/${String(c.phone).replace(/[^0-9]/g, "")}?text=${encodeURIComponent(body)}` : "";
    return `<h3>How to reach them</h3>
      <div class="action reach"><dl>
        <dt>Name</dt><dd>${esc(c.name || l.entity_name || "—")}</dd>
        <dt>Email</dt><dd>${c.email ? `<a href="${esc(mail)}">${esc(c.email)}</a>` : "—"}</dd>
        <dt>Phone</dt><dd>${esc(c.phone || "—")}${wa ? ` · <a href="${esc(wa)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>` : ""}</dd>
        <dt>Prefers</dt><dd>${esc(c.preferred || "email")}</dd>
        <dt>Permission</dt><dd>${l.contact_permission ? "Yes, they asked to be contacted (consent recorded)." : "No"}</dd></dl>
        <b>First reply</b><input class="copy-src" value="${esc(subject)}" readonly><textarea class="copy-src" rows="10" readonly>${esc(body)}</textarea>
        <div class="row"><a class="btn" href="${esc(mail)}">Open in email</a><button class="secondary" data-copy>Copy message</button></div></div>`;
  }
  const reply = fill(TPL.public, l);
  return `<h3>How to reach them</h3>
    <div class="action reach">
      <p>This person posted publicly; they haven't given contact details or permission yet. <b>Reply on their post, by hand</b>, with the message below. If they answer and want help, ask for their email, then record permission here.</p>
      <dl><dt>Their post</dt><dd>${post ? `<a href="${esc(post.url)}" target="_blank" rel="noopener noreferrer">Open the post</a>` : "—"}</dd>
        <dt>Their profile</dt><dd>${l.profile_url ? `<a href="${esc(l.profile_url)}" target="_blank" rel="noopener noreferrer">${esc(l.public_username || l.profile_url)}</a>` : "—"}</dd></dl>
      ${l.suggested_response ? `<b>Suggested reply</b><textarea class="copy-src" rows="8" readonly>${esc(reply)}</textarea>
      <div class="row"><button class="secondary" data-copy>Copy reply</button></div>` : ""}</div>`;
}

document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-copy]"); if (!b) return;
  const all = [...b.closest(".reach").querySelectorAll("textarea.copy-src")];
  const src = all.filter((x) => x.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).pop() || all.pop();
  try { await navigator.clipboard.writeText(src.value); b.textContent = "Copied"; } catch (_) { src.select(); }
});

async function exportCsv(ids) {
  if (!ids.length) { alert("No leads to export."); return; }
  const rows = [];
  for (let i = 0; i < ids.length; i += 100) {
    rows.push(...await q(sb.from("leads").select("lead_id,service_id,qualification_status,intent_level,intent_score,entity_type,entity_name,business_name,public_username,profile_url,contact_info,contact_permission,problem_summary,requirement_summary,recommended_next_step,post_id,is_test,created_at").in("lead_id", ids.slice(i, i + 100))));
  }
  const postIds = rows.map((r) => r.post_id).filter(Boolean), urls = {};
  for (let i = 0; i < postIds.length; i += 100) {
    (await q(sb.from("discovered_posts").select("post_id,url").in("post_id", postIds.slice(i, i + 100)))).forEach((p) => (urls[p.post_id] = p.url));
  }
  const cols = ["lead_id", "service", "stage", "intent", "score", "type", "name", "business", "email", "phone", "preferred_contact",
    "contact_permission", "public_username", "profile_url", "source_url", "problem", "needs", "next_step", "test", "found"];
  const cell = (v) => { let s = v == null ? "" : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const lines = [cols.join(",")].concat(rows.map((r) => { const c = r.contact_info || {}; return [r.lead_id, r.service_id, r.qualification_status,
    r.intent_level, r.intent_score, r.entity_type, c.name || r.entity_name, r.business_name, c.email, c.phone, c.preferred,
    r.contact_permission ? "yes" : "no", r.public_username, r.profile_url, r.post_id && !r.post_id.startsWith("inbound:") ? urls[r.post_id] : "",
    r.problem_summary, r.requirement_summary, r.recommended_next_step, r.is_test ? "yes" : "", r.created_at].map(cell).join(","); }));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv" }));
  a.download = `leads-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
}

// ------------------------------------------------------------------ lead drawer
$("#drawer-close").onclick = () => ($("#drawer").hidden = true);

async function openLead(id) {
  $("#drawer").hidden = false;
  $("#drawer-body").innerHTML = "<p class='muted'>Loading…</p>";
  try {
    const [lead] = await q(sb.from("leads").select("*").eq("lead_id", id));
    if (!lead) { $("#drawer-body").innerHTML = "<p>Lead not found or not assigned to you.</p>"; return; }
    const [post] = lead.post_id ? await q(sb.from("discovered_posts").select("url,title,body,published_at").eq("post_id", lead.post_id)) : [null];
    const hist = await q(sb.from("lead_status_history").select("from_status,to_status,actor,note,changed_at").eq("lead_id", id).order("changed_at"));
    const contacts = await q(sb.from("contact_history").select("channel,direction,summary,outcome,attempted_at,rep_id").eq("lead_id", id).order("attempted_at"));
    const assigned = (await q(sb.from("lead_assignments").select("rep_id").eq("lead_id", id)))[0];
    renderLead(lead, post, hist, contacts, assigned && assigned.rep_id);
  } catch (e) { $("#drawer-body").innerHTML = `<p>Could not load: ${esc(e.message)}</p>`; }
}

function renderLead(l, post, hist, contacts, assignedTo) {
  const st = l.qualification_status;
  const canAct = isAdmin() || assignedTo === state.me.rep_id;
  const next = (NEXT[st] || []).filter((s) => s !== "sales_ready" || l.contact_permission);
  $("#drawer-body").innerHTML = `
    <h1>${esc(l.lead_id)} ${pill(st)} ${l.is_test ? pill("test") : ""}</h1>
    <p class="muted">${esc(l.service_id)} · found ${fmtDate(l.created_at)}</p>
    <dl>
      <dt>Who</dt><dd>${esc(l.public_username || "—")} (${esc(l.entity_type)}) ${esc(l.business_name || "")}</dd>
      <dt>Intent</dt><dd>${esc(l.intent_level)} · ${esc(l.intent_score)} / confidence ${esc(l.confidence_score ?? "n/a")}</dd>
      <dt>Problem</dt><dd>${esc(l.problem_summary || "—")}</dd>
      <dt>Needs</dt><dd>${esc(l.requirement_summary || "—")}</dd>
      <dt>Why it fits</dt><dd>${esc(l.qualification_reasoning || "—")}</dd>
      <dt>Next step</dt><dd>${esc(l.recommended_next_step || "—")}</dd>
      <dt>Contact permission</dt><dd>${l.contact_permission ? "yes, recorded" : "<b>no</b>: do not reach out privately"}</dd>
      <dt>Assigned to</dt><dd>${esc(repName(assignedTo))}</dd>
      <dt>Source</dt><dd>${post ? `<a href="${esc(post.url)}" target="_blank" rel="noopener noreferrer">${esc(post.title || post.url)}</a>` : "—"}</dd>
    </dl>
    ${reachOut(l, post)}
    ${post && post.body ? `<h3>Original post</h3><div class="note" style="background:#f7f8fa;border-color:var(--line)">${esc(post.body.slice(0, 1500))}</div>` : ""}

    ${isAdmin() ? `<div class="action"><b>Assignment</b><div class="row">
      <select id="a-rep"><option value="">Choose rep…</option>${state.reps.filter((r) => r.active).map((r) => `<option value="${esc(r.rep_id)}" ${r.rep_id === assignedTo ? "selected" : ""}>${esc(r.full_name)}</option>`).join("")}</select>
      <button id="a-go">Assign</button>${assignedTo ? `<button class="secondary" id="a-un">Unassign</button>` : ""}</div></div>` : ""}

    ${canAct ? `
    ${next.length ? `<div class="action"><b>Move stage</b><div class="row"><select id="s-to">${next.map((s) => `<option>${s}</option>`).join("")}</select><input id="s-note" placeholder="Note (optional)"><button id="s-go">Update</button></div>
      ${st === "qualified" && !l.contact_permission ? `<span class="muted">Sales-ready needs recorded contact permission first.</span>` : ""}</div>` : ""}

    <div class="action"><b>Contact permission</b>
      <div class="row"><select id="p-granted"><option value="true">Granted</option><option value="false">Refused / withdrawn</option></select>
      <input id="p-channel" placeholder="Channel (e.g. reddit reply)"><input id="p-url" placeholder="Evidence link"></div>
      <div class="row"><input id="p-note" placeholder="What they said" style="flex:1"><button id="p-go">Record</button></div></div>

    <div class="action"><b>Log contact</b>
      <div class="row"><select id="c-dir"><option value="inbound">Inbound (they contacted us)</option><option value="outbound" ${l.contact_permission ? "" : "disabled"}>Outbound${l.contact_permission ? "" : " (needs permission)"}</option></select><input id="c-channel" placeholder="Channel"></div>
      <textarea id="c-summary" placeholder="Summary"></textarea><div class="row"><input id="c-outcome" placeholder="Outcome" style="flex:1"><button id="c-go">Log</button></div></div>

    ${["qualified", "sales_ready"].includes(st) && l.contact_permission ? `<div class="action"><b>Hand over to service team</b>
      <div class="row"><input id="h-team" placeholder="Team (e.g. SLOP recovery)"><input id="h-reason" placeholder="Reason" style="flex:1"><button id="h-go">Hand over</button></div></div>` : ""}

    ${st === "handed_off" ? `<div class="action"><b>Client decision</b><div class="row"><select id="d-dec"><option value="accepted">Accepted</option><option value="rejected">Rejected</option></select><input id="d-note" placeholder="Note" style="flex:1"><button id="d-go">Record</button></div></div>` : ""}

    ${st === "accepted" ? `<div class="action"><b>Record conversion</b> <span class="muted">(reported; an admin verifies it)</span>
      <div class="row"><input id="v-client" placeholder="Client name"><input id="v-value" type="number" min="0" step="0.01" placeholder="Deal value"><input id="v-cur" value="USD" maxlength="3" style="width:70px"><button id="v-go">Record</button></div></div>` : ""}
    ` : `<p class="muted">This lead is not assigned to you, so it is read-only.</p>`}

    <h3>History</h3>
    ${hist.length ? `<table><tbody>${hist.map((h) => `<tr><td>${fmtDate(h.changed_at)}</td><td>${esc(h.from_status || "—")} → ${esc(h.to_status)}</td><td>${esc(h.actor)}</td><td>${esc(h.note || "")}</td></tr>`).join("")}</tbody></table>` : "<p class='muted'>None.</p>"}
    <h3>Contacts</h3>
    ${contacts.length ? `<table><tbody>${contacts.map((c) => `<tr><td>${fmtDate(c.attempted_at)}</td><td>${esc(c.direction)} · ${esc(c.channel)}</td><td>${esc(c.summary)}</td><td>${esc(c.outcome || "")}</td></tr>`).join("")}</tbody></table>` : "<p class='muted'>None logged.</p>"}
  `;
  const v = (s) => ($(s) ? $(s).value.trim() : "");
  const after = async (r, msg) => { if (r.ok) { toast(msg); await openLead(l.lead_id); if (state.tab === "leads" || state.tab === "pipeline") openTab(state.tab); } };
  const on = (sel, fn) => $(sel) && ($(sel).onclick = fn);
  on("#a-go", async () => v("#a-rep") ? after(await rpc("admin_assign_lead", { p_lead_id: l.lead_id, p_rep_id: v("#a-rep"), p_note: "" }), "Assigned.") : toast("Choose a rep.", true));
  on("#a-un", async () => after(await rpc("admin_unassign_lead", { p_lead_id: l.lead_id }), "Unassigned."));
  on("#s-go", async () => after(await rpc("rep_update_status", { p_lead_id: l.lead_id, p_to: v("#s-to"), p_note: v("#s-note") }), "Stage updated."));
  on("#p-go", async () => after(await rpc("rep_record_permission", { p_lead_id: l.lead_id, p_granted: v("#p-granted") === "true", p_channel: v("#p-channel"), p_evidence_url: v("#p-url"), p_note: v("#p-note") }), "Permission recorded."));
  on("#c-go", async () => v("#c-summary") ? after(await rpc("rep_log_contact", { p_lead_id: l.lead_id, p_channel: v("#c-channel"), p_direction: v("#c-dir"), p_summary: v("#c-summary"), p_outcome: v("#c-outcome") }), "Contact logged.") : toast("Add a summary.", true));
  on("#h-go", async () => after(await rpc("rep_handoff", { p_lead_id: l.lead_id, p_service_team: v("#h-team"), p_reason: v("#h-reason") }), "Handed over."));
  on("#d-go", async () => after(await rpc("rep_record_client_decision", { p_lead_id: l.lead_id, p_decision: v("#d-dec"), p_note: v("#d-note") }), "Decision recorded."));
  on("#v-go", async () => {
    const value = parseFloat(v("#v-value"));
    if (!v("#v-client") || !(value >= 0) || v("#v-cur").length !== 3) return toast("Client, value and a 3-letter currency are required.", true);
    after(await rpc("rep_record_conversion", { p_lead_id: l.lead_id, p_client: v("#v-client"), p_value_minor: Math.round(value * 100), p_currency: v("#v-cur").toUpperCase() }), "Conversion recorded.");
  });
}

boot();
