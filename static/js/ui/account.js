// Accounts and your bot: log in / sign up, the script editor, uploads, car setup.
import { wings } from "./starter.js";
import { S, emit, local, myCars, phase, on } from "../store.js";
import { api } from "../net.js";
import { modal, modalOpen, toast, toastErr, teamStyle } from "./components.js";
import { esc } from "../fmt.js";
import { authConfig, googleButton } from "./google.js";
import { openFirstDrive } from "./first-drive.js";
import { act } from "../track.js";
import { analyticsBlocked } from "../consent.js";

export async function refreshMe() {
  const token = S.auth.token;
  if (!S.auth.token) { S.auth.user = null; S.auth.admin = false; return emit("auth", S.auth); }
  try {
    const me = await api("/api/me");
    if (S.auth.token !== token) return;
    if (!me.user) { S.auth.token = null; local.set("pw_token", null); }
    S.auth.user = me.user || null; S.auth.admin = !!me.admin; S.auth.verified = !!me.verified; S.auth.benched = !!me.benched;
    S.auth.googleEmailStatus = me.google_email_status;
    S.auth.analytics = me.analytics === true;
  } catch { /* offline: keep the token */ }
  emit("auth", S.auth);
}

setInterval(async () => {   // your bot's print() output and errors, while you're watching
  if (!S.auth.user || document.hidden) return;
  const token = S.auth.token;
  const status = await api("/api/my/status").catch(() => null);
  if (token === S.auth.token) S.myStatus = status;
}, 4000);

export function openLogin(signup = false, onAuthenticated = null, { raceNow = false } = {}) {
  const m = modal(`<form class="auth-form" novalidate>
    <div class="modal__h"><h2></h2><button type="button" class="btn btn--ghost btn--sm" data-close aria-label="Close">✕</button></div>
    <p class="muted" data-su>Pick a strategy and watch your car on track. No coding required.</p>
    <label class="field">Username<input class="input" name="user" autocomplete="username" spellcheck="false" autocapitalize="off" maxlength="16" required>
      <span data-su>Start with a letter. Use 3–16 letters, numbers or underscores.</span></label>
    <div data-gwrap hidden><p class="muted" data-email-note>When you use Google, Pitwall saves your verified email privately.</p><div data-g></div>
      <p class="muted" data-gnote></p>
      <p class="muted" data-gor>or use your Pitwall password</p></div>
    <label class="field" data-pw>Password<input class="input" name="pass" type="password" required><span data-su>At least 8 characters</span></label>
    <label class="field" data-su data-pw>Confirm password<input class="input" name="pass2" type="password" autocomplete="new-password"></label>
    ${analyticsBlocked() ? "" : `<label class="check" data-su><input type="checkbox" name="analytics"><span>Help improve Pitwall by sharing my clicks, viewing time, device details and errors with my account for 90 days. Optional.</span></label>`}
    <label class="check" data-su><input type="checkbox" name="agree"><span>I’m 13 or older and agree to the <a href="/terms" target="_blank" rel="noopener">Terms of Use</a> and <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</span></label>
    <p class="err" role="alert" hidden></p>
    <button type="button" data-retry class="btn" hidden>Retry sign-in</button>
    <button type="submit" class="btn btn--primary"></button>
    <p class="muted"><span data-sw></span> <button type="button" data-toggle></button></p></form>`, { label: "Log in" });
  const f = m.el.querySelector("form");
  if (raceNow) f.querySelector("p[data-su]").textContent =
    "Signing up enters your team in qualifying and starts practice with the balanced starter bot. You can edit it in My script.";
  else if (S.demo) f.querySelector("p[data-su]").textContent = "Create a team to keep your demo settings. You can review them before joining practice and qualifying.";
  else if (S.guest) f.querySelector("p[data-su]").textContent = "Keep this Python driver and enter the next available qualifying session. Check My team for race results.";
  let pending = true, gOnly = false, cred = null;   // Google sign-in on; sign-ups Google-only; a credential waiting for a username
  let busy = false, opened = false;
  const set = (on) => {
    if (on && !opened) { act("signup_open"); opened = true; }
    if (!on) cred = null;
    signup = on;
    const title = on ? raceNow ? "Sign up & race" : (S.guest || S.demo ? "Save your driver" : "Start your team") : "Log in";
    m.el.setAttribute("aria-label", title);
    f.querySelector("h2").textContent = title;
    f.querySelectorAll("[data-su]").forEach((x) => { x.hidden = !on; });
    const noPw = on && (pending || gOnly || !!cred);   // a Google sign-up has no password
    f.querySelectorAll("[data-pw]").forEach((x) => { x.hidden = noPw || (x.hasAttribute("data-su") && !on); });
    f.querySelector("[data-gor]").hidden = !!noPw;
    f.querySelector("[data-g]").hidden = !!cred;
    f.querySelector('[type="submit"]').hidden = on && (pending || gOnly) && !cred;
    f.querySelector("[data-gnote]").textContent = cred ? "Google account selected. Choose your username."
      : on && gOnly ? "One team per Google account." : on ? "Signing up with Google verifies your account." : "";
    f.querySelector('[type="submit"]').textContent = on ? "Sign up" : "Log in";
    f.pass.autocomplete = on ? "new-password" : "current-password";
    f.querySelector("[data-sw]").textContent = on ? "Have an account?" : "New here?";
    f.querySelector("[data-toggle]").textContent = on ? "Log in" : "Sign up";
  };
  set(signup);
  f.user.focus();
  const done = (j, created = false) => {
    S.auth = { token: j.token, user: j.user, admin: !!j.admin, verified: !!j.verified, analytics: j.analytics === true, googleEmailStatus: j.google_email_status };
    local.set("pw_token", j.token);
    m.close(); emit("auth", S.auth);
    if (created) act("signup_complete", { google: !!j.verified });
    if (onAuthenticated) return onAuthenticated(j);
    if (/^\/discord\/?$/.test(location.pathname)) return;
    if (created) {
      return openFirstDrive(() => openScript({ editor: true }), { claim: !!S.guest && !S.demo, raceNow });
    }
    toast(`Welcome back, ${j.user}`);
    // Resume after an interrupted signup. Existing drivers keep their usual landing page.
    api("/api/my/bot").then((mine) => {
      if (S.auth.token === j.token && mine.code === null && !modalOpen()) {
        openFirstDrive(() => openScript({ editor: true }));
      }
    }).catch(() => {});
  };
  const showErr = (x) => { const err = f.querySelector(".err"); err.hidden = false; err.textContent = x.message || String(x); };
  const agreed = () => {   // the server refuses a sign-up without it, too
    if (f.agree.checked) return true;
    f.agree.focus();
    showErr(new Error("Please confirm you’re 13 or older and agree to the Terms and Privacy Policy"));
    return false;
  };
  const googleSignup = async () => {
    if (!f.user.value.trim()) { set(true); f.user.focus(); return showErr(new Error("Pick a username for your new account, then press Sign up")); }
    if (!agreed()) return;
    done(await api("/api/signup/google", { user: f.user.value, credential: cred, agree: true, analytics: f.analytics?.checked === true }), true);
  };
  const retry = f.querySelector("[data-retry]");
  const loadOptions = async () => {
    retry.hidden = true;
    f.querySelector(".err").hidden = true;
    const c = await authConfig();
    pending = false;
    if (!f.isConnected) return;
    gOnly = !!c.google_signup_only;
    set(signup);
    f.querySelector("[data-gwrap]").hidden = !c.google_client_id;
    if (!c.google_client_id) return;
    await googleButton(f.querySelector("[data-g]"), async (credential) => {
      if (busy || !f.isConnected) return;
      busy = true;
      f.querySelector(".err").hidden = true;
      try {
        if (signup) { cred = credential; set(true); return await googleSignup(); }
        try { return done(await api("/api/login/google", { credential })); }
        catch (x) {
          if (!(x.status === 404 || /no Pitwall account/.test(x.message))) throw x;
          cred = credential; set(true); f.user.focus();   // a new player: same Google pick, now choose a name
        }
      } catch (x) { showErr(x); } finally { busy = false; }
    }, "continue_with");
  };
  const load = () => loadOptions().catch((error) => {
    f.querySelector("[data-gwrap]").hidden = true;
    retry.hidden = false;
    showErr(error);
  });
  retry.addEventListener("click", load);
  load();
  f.querySelector("[data-close]").addEventListener("click", m.close);
  f.querySelector("[data-toggle]").addEventListener("click", () => { if (!busy) { f.querySelector(".err").hidden = true; set(!signup); } });
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    const submit = f.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      if (signup && cred) return await googleSignup();
      if (signup && pending) return;
      if (signup && gOnly) throw new Error("Press Continue with Google to finish signing up");
      if (signup && f.pass.value !== f.pass2.value) throw new Error("Passwords don't match");
      if (signup && !agreed()) return;
      done(await api(signup ? "/api/signup" : "/api/login", { user: f.user.value, password: f.pass.value, ...(signup ? { agree: true, analytics: f.analytics?.checked === true } : {}) }), signup);
    } catch (x) { showErr(x); } finally { busy = false; submit.disabled = false; }
  });
}

/** Verify an existing account by linking a Google account (one Pitwall account per Google account). */
export async function openVerify() {
  if (!S.auth.user) return openLogin(false);
  const confirming = S.auth.googleEmailStatus === "pending";
  const title = confirming ? "Confirm your email" : "Verify your account";
  const account = `<b>${esc(S.auth.user)}</b>`;
  const instructions = confirming
    ? `Choose the Google account already linked to ${account}. Your team and login will stay the same.`
    : `Link a Google account to ${account} to sign in with Google and send coins. Each Google account can verify one team.`;
  const m = modal(`<div class="auth-form">
    <div class="modal__h"><h2>${title}</h2></div>
    <p class="muted" style="margin:0;font-size:14px">${instructions} Pitwall stores your verified Google email privately.</p>
    <div data-g></div>
    <p class="err" hidden></p>
    <div class="modal__actions"><button type="button" class="btn btn--ghost" data-close>Close</button></div></div>`, { label: title });
  const err = m.el.querySelector(".err");
  m.el.querySelector("[data-close]").addEventListener("click", m.close);
  const on = await googleButton(m.el.querySelector("[data-g]"), async (credential) => {
    try {
      await api("/api/my/verify/google", { credential });
      const url = new URL(location.href);
      if (S.auth.admin && url.searchParams.has("testVerification")) {
        url.searchParams.delete("testVerification");
        history.replaceState(history.state, "", url);
      }
      const was = S.auth.benched;
      S.auth.verified = true; S.auth.benched = false; S.auth.googleEmailStatus = "saved";
      emit("auth", S.auth); m.close();
      if (confirming) return toast("Email confirmed");
      toast(was ? "Verified ✓ Your team is eligible for qualifying again" : "Verified ✓ Your account is linked to Google");
    } catch (x) { err.hidden = false; err.textContent = x.message; }
  }).catch((x) => { err.hidden = false; err.textContent = x.message; return true; });
  if (!on) { err.hidden = false; err.textContent = "Google sign-in isn't switched on yet."; }
}

export async function logout() {
  await api("/api/logout", {}).catch(() => {});
  S.auth = { token: null, user: null, admin: false, verified: false }; S.myStatus = null; local.set("pw_token", null);
  emit("auth", S.auth);
}

const deployRace = (src) => api("/api/my/bot", { code: src }).then((r) => (r && r.queued ? "queued" : r && r.swapped ? "swapped" : "deployed") + (r && r.relief ? "+garage" : ""));

export async function openScript({ editor = false } = {}) {
  if (!S.auth.user) return openLogin(false);
  const token = S.auth.token;
  let code, queued = false, waiting = false, relief = false;
  try {
    const mine = await api("/api/my/bot");
    if (token !== S.auth.token) return;
    // A player who closed setup can resume from My script, even after logging back in.
    if (!editor && mine.code == null) return openFirstDrive(() => openScript({ editor: true }));
    queued = !!mine.queued;
    relief = !!mine.relief;
    waiting = !!mine.waiting;
    code = mine.code || (await api("/api/template")).code;
  } catch (e) { return toastErr(e); }
  if (token !== S.auth.token) return;
  scriptEditor({
    title: `bots/${S.auth.user}.py`, code, label: "Script editor", deployLabel: "Deploy ⌘S", setup: true,
    note: waiting ? "Script saved. All pit boxes are in use. Your team will enter automatically as places rotate. You can still practice."
      : (queued ? "Script queued for the next available qualifying session." + (relief ? " " : "") : "") + (relief ? "In the endurance race this script waits in the garage: it takes over each of your cars at its next pit stop. Only you can see that." : "") || "Deploy updates your running cars on the next tick. If loading fails, your current script keeps driving. In endurance, each car switches at its next pit stop.",
    deploy: deployRace,
    log: () => {
      const st = S.myStatus && S.myStatus.cars ? [...Object.values(S.myStatus.cars), ...Object.values(S.myStatus.endurance || {})] : [];
      const e1 = st.find((x) => x.err);
      return { err: !!e1, text: e1 ? e1.err : st.flatMap((x) => x.log || []).slice(-8).join("\n") };
    },
  });
}

/** Practice has its own saved script. Only Deploy to race writes to the race bot. */
export async function openPractice() {
  if (!S.auth.user) return openLogin(false);
  const token = S.auth.token;
  let me, code;
  try {
    me = await api("/api/practice/me");
    code = me.code ?? ((await api("/api/my/bot")).code || (await api("/api/template")).code);
  } catch (e) { return toastErr(e); }
  if (token !== S.auth.token) return;
  let car = me.car, running = me.running;
  const ed = scriptEditor({
    title: `practice/${S.auth.user}.py`, code, label: "Practice script",
    deployLabel: (running ? "Restart" : "Run in practice") + " ⌘S",
    note: `${me.track || "Next GP track"} · ${me.cars}/${me.max} cars. Practice is unscored. A run lasts up to 24 hours. When full, the oldest run makes room.`,
    extra: `<button class="btn btn--ghost" data-stop ${running ? "" : "hidden"}>Stop</button>
      <button class="btn" data-promote>Deploy to race…</button>
      <button class="btn" data-run-follow>Run &amp; follow</button>`,
    deploy: async src => {
      await api("/api/practice/bot", { code: src });
      car = null;
      setRunning(true);
      return "running";
    },
    log: () => {
      if (!running) return { err: false, text: "Not running. Save to put your car on the practice track." };
      if (!car) return { err: false, text: "Starting…" };
      const head = `${car.status === "track" ? "On track" : car.status === "boxed" ? "In the pits" : cap1(car.status || "")} · lap ${car.laps + 1}${car.best ? " · best " + car.best.toFixed(3) + " s" : ""}${car.ms != null ? " · drive() " + (+car.ms).toFixed(2) + " ms" : ""}`;
      return { err: !!car.err, text: car.err ? car.err : [head, ...(car.log || []).slice(-8)].join("\n") };
    },
  });
  const stop = ed.el.querySelector("[data-stop]");
  let revision = 0;
  function setRunning(on) {
    revision++;
    running = on;
    stop.hidden = !on;
    ed.setDeployLabel((on ? "Restart" : "Run in practice") + " ⌘S");
  }
  stop.onclick = () => ed.perform(async () => {
    await api("/api/practice/stop", {});
    setRunning(false);
    car = null;
    ed.status("stopped");
    toast("Your practice car is off the track");
  });
  ed.el.querySelector("[data-run-follow]").onclick = () => ed.save({ follow: true });
  ed.el.querySelector("[data-promote]").onclick = () => {
    if (confirm("Deploy the code in this editor to your race cars? This replaces your race script. Your practice run stays unchanged."))
      ed.save({ promote: true });
  };
  const iv = setInterval(async () => {
    if (!ed.el.isConnected) return clearInterval(iv);
    const before = revision;
    try {
      const j = await api("/api/practice/me");
      if (revision !== before) return;
      car = j.car;
      setRunning(j.running);
    } catch { /* Keep the last reading until the practice feed returns. */ }
  }, 2000);
}
const cap1 = (t) => t.charAt(0).toUpperCase() + t.slice(1).replace(/_/g, " ");

/** Race and practice share the editor. Loading a version never deploys it. */
function scriptEditor({ title, code, label, deployLabel, deploy, log, note = "", extra = "", setup = false }) {
  const token = S.auth.token;
  const color = myCars()[0]?.color || "#eef1f5";
  const m = modal(`<div class="ed" style="${teamStyle(color)}">
    <div class="modal__h"><h2>${esc(title)}</h2><button class="btn btn--sm" data-close>Close</button></div>
    ${note ? `<p class="muted ed__note">${esc(note)}</p>` : ""}
    <div class="ed__tools">
      <button class="btn btn--sm" data-load="starter">API v4 starter</button>
      <button class="btn btn--sm" data-load="starter3">API v3 starter</button>
      <button class="btn btn--sm" data-load="original">Revert</button>
      <select class="input" data-versions aria-label="Load saved script">
        <option value="">Load a script…</option><option value="starter">API v4 starter</option><option value="starter3">API v3 starter (older car)</option>
        <option value="original">Revert to opening version</option>
      </select>
    </div>
    <div class="ed__history" role="group" aria-label="Saved race versions" hidden></div>
    <div class="ed__body"><pre class="ed__gutter" aria-hidden="true"></pre><textarea class="ed__code" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Bot script"></textarea></div>
    <pre class="ed__log" aria-label="Your bot's output"></pre>
    <div class="ed__feedback"><span class="ed__status" role="status"></span><a class="btn btn--sm" href="/benchmarks" hidden>Benchmarks</a><span class="err" role="alert" hidden></span></div>
    <div class="modal__actions"><label class="btn btn--ghost" title="Open a Python file for review">Open .py<input type="file" accept=".py" class="sr-only"></label>${setup ? `<button class="btn btn--ghost" data-setup>Car setup</button>` : ""}${extra}<button class="btn btn--team" data-deploy>${esc(deployLabel)}</button></div>
    <small class="muted">Review your file before ${setup ? "deploying" : "running"}. Keep scripts and trained models private.</small>
  </div>`, { wide: true, label });
  const get = selector => m.el.querySelector(selector);
  const ed = get(".ed__code"), gut = get(".ed__gutter"), status = get(".ed__status"), err = get(".err");
  const logEl = get(".ed__log");
  const sync = () => {
    gut.textContent = Array.from({ length: ed.value.split("\n").length }, (_, i) => i + 1).join("\n");
    gut.scrollTop = ed.scrollTop;
  };
  ed.value = code;
  sync();
  ed.focus();
  ed.setSelectionRange(0, 0);
  ed.addEventListener("scroll", () => { gut.scrollTop = ed.scrollTop; });
  let saved = ed.value, busy = false;
  const current = () => m.el.isConnected && S.auth.token === token;
  const review = (src, filename) => {
    if (ed.value !== saved && !confirm("Replace the editor contents? Unsaved edits will be lost.")) return false;
    ed.value = src;
    sync();
    ed.focus();
    ed.setSelectionRange(0, 0);
    ed.scrollTop = ed.scrollLeft = 0;
    status.textContent = filename ? "Loaded for review · " + filename : "Loaded for review";
  };
  const perform = async action => {
    if (busy || !current()) return;
    busy = true;
    ed.readOnly = true;
    const controls = m.el.querySelectorAll("button:not([data-close]), select, input");
    controls.forEach(b => b.disabled = true);
    err.hidden = true;
    status.textContent = "";
    try { await action(); }
    catch (e) { status.textContent = ""; err.hidden = false; err.textContent = e.message; }
    finally {
      busy = false;
      ed.readOnly = false;
      controls.forEach(b => b.disabled = false);
    }
  };
  const versions = get("[data-versions]"), recent = get(".ed__history");
  api("/api/my/versions").then(({ versions: files }) => {
    if (!current()) return;
    for (const file of files) {
      const stamp = file.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-/, "$1-$2-$3 $4:$5:$6 UTC · ").slice(0, -3);
      versions.add(new Option(stamp, file));
      const b = document.createElement("button");
      b.className = "btn btn--sm";
      b.title = "Review " + stamp;
      b.textContent = stamp.slice(0, 19) + " UTC";
      b.dataset.load = file;
      recent.append(b);
      recent.hidden = false;
    }
  }).catch(() => { versions.options[0].textContent = "History unavailable"; });
  const load = id => perform(async () => {
    const src = id === "original" ? code : (await api(id === "starter" ? "/api/template" : id === "starter3" ? "/api/template?api=3" : "/api/my/versions?id=" + encodeURIComponent(id))).code;
    if (current()) review(src);
  });
  versions.onchange = () => {
    if (versions.value) load(versions.value);
    versions.value = "";
  };
  m.el.addEventListener("click", e => {
    const button = e.target.closest("[data-load]");
    if (button) load(button.dataset.load);
  });
  const save = ({ promote = false, follow = false } = {}) => perform(async () => {
    const src = ed.value;
    status.textContent = "saving…";
    const [what, garage] = (await (promote ? deployRace(src) : deploy(src))).split("+");
    if (!current()) return;
    if (follow) {
      m.close();
      location.assign("/practice?watch=mine");
      return;
    }
    if (!promote) saved = src;
    status.textContent = (promote ? "Race script " : "") + what + " " + new Date().toLocaleTimeString();
    if (garage) status.textContent += " · endurance at the next pit stop";
    if (setup || promote) get('a[href="/benchmarks"]').hidden = false;
    toast(what === "queued" ? "Queued your script for the next available qualifying session"
      : what === "swapped" ? "Swapped your script into your cars, live"
      : `${what === "deployed" ? "Deployed" : "Running"} your script`);
  });
  ed.addEventListener("input", sync);
  ed.addEventListener("keydown", e => {
    if (e.key === "Tab" && !busy) { e.preventDefault(); ed.setRangeText("    ", ed.selectionStart, ed.selectionEnd, "end"); sync(); }
    else if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); save(); }
  });
  get("[data-deploy]").onclick = () => save();
  get("[data-close]").onclick = m.close;
  if (setup) get("[data-setup]").onclick = () => openSetup();
  get('input[type="file"]').onchange = e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (file) perform(async () => {
      const src = await file.text();
      if (current()) review(src, file.name);
    });
  };
  get('a[href="/benchmarks"]').onclick = e => {
    if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) m.close();
  };

  const showLog = () => {
    const { err: bad, text } = log();
    logEl.classList.toggle("err", bad);
    logEl.textContent = text || "print() output from your bot shows up here.";
  };
  showLog();
  const iv = setInterval(() => { if (!current()) clearInterval(iv); else showLog(); }, 1000);
  return { el: m.el, perform, save, status: text => status.textContent = text,
    setDeployLabel: text => get("[data-deploy]").textContent = text };
}

/** Manual setups take effect before qualifying, at up to 60 points. */
export async function openSetup() {
  if (!S.auth.user) return openLogin(false);
  const token = S.auth.token;
  let saved;
  try { saved = await api("/api/my/setup?availability=1"); }
  catch (e) { return toastErr(e); }
  if (token !== S.auth.token) return;
  const stats = [["downforce", "Downforce"], ["drag", "Drag"], ["battery", "Battery"], ["tyres", "Tyre care"], ["weight", "Weight"]];
  const cur = saved.levels || myCars()[0]?.setup || {};
  const levels = Object.fromEntries(stats.map(([key]) => [key, cur[key] ?? 5]));
  const color = myCars()[0]?.color || "#eef1f5";
  let off = () => {};
  const m = modal(`<div class="setup-panel" style="${teamStyle(color)}">
    <div class="modal__h"><h2>Car setup</h2><strong data-cost></strong></div>
    <div class="setup-note"><b>${saved.locked ? "Saved mode · Manual" : "Saved mode · Bot"}</b>
      <span role="status" data-availability></span></div>
    <div class="setup-presets" role="group" aria-label="Set all five levels">
      ${Object.keys(wings).map(key => `<button class="btn btn--sm" data-preset="${key}">${cap1(key)}</button>`).join("")}
    </div>
    <label class="setup-values">All levels in slider order
      <input class="input" data-levels autocomplete="off" spellcheck="false" aria-describedby="levels-hint">
    </label>
    <small id="levels-hint" class="muted">Enter or paste five whole numbers from 0 to 10, separated by spaces or commas.</small>
    ${stats.map(([key, label]) => `<label class="slider"><span>${label}</span><input type="range" min="0" max="10" step="1" name="${key}" value="${levels[key]}" aria-label="${label}"><b></b></label>`).join("")}
    <p class="muted">Apply manual setup to override your script. Choose bot setup to keep these levels on file and let your script choose. API v1 always runs neutral.</p>
    <p class="err" role="alert" hidden></p>
    <div class="modal__actions"><button class="btn btn--ghost" data-close>Cancel</button><button class="btn" data-bot>Use bot setup</button><button class="btn btn--team" data-save>Apply manual setup</button></div>
  </div>`, { label: "Car setup", onClose: () => off() });
  const get = q => m.el.querySelector(q);
  const sliders = m.el.querySelectorAll("input[type=range]");
  const entry = get("[data-levels]");
  const editable = () => !["quali", "grid", "race", "results"].includes(phase());
  let available = saved.available ?? (!!S.feed || editable());
  let busy = false, incomplete = false;
  const paint = () => {
    const cost = Object.values(levels).reduce((sum, level) => sum + level * level / 4 + level, 0);
    const invalid = incomplete || cost > 60;
    entry.setAttribute("aria-invalid", String(invalid));
    get("[data-cost]").textContent = `${cost.toFixed(2)} / 60 pts`;
    get("[data-cost]").classList.toggle("err", invalid);
    get("[data-availability]").textContent = !available
      ? "Setup is locked until the break. You can preview changes here."
      : incomplete ? "Enter five levels between 0 and 10." : invalid ? "Reduce the levels to 60 points or less." : "Changes apply before the next qualifying session.";
    for (const input of sliders) {
      input.value = levels[input.name];
      input.style.setProperty("--fill", input.value * 10 + "%");
      input.nextElementSibling.textContent = input.value;
    }
    get("[data-save]").disabled = get("[data-bot]").disabled = busy || invalid || !available;
    m.el.querySelectorAll("[data-preset], input").forEach(control => control.disabled = busy);
  };
  function syncLevels() {
    incomplete = false;
    entry.value = stats.map(([key]) => levels[key]).join(", ");
    paint();
  }
  entry.onfocus = () => entry.select();
  entry.oninput = () => {
    const values = entry.value.trim().split(/\s*,\s*|\s+/);
    incomplete = values.length !== stats.length || values.some(v => !/^(?:10|[0-9])$/.test(v));
    if (!incomplete) stats.forEach(([key], i) => levels[key] = Number(values[i]));
    paint();
  };
  syncLevels();
  // The server decides whether saves are open. Update a preview left open across the break.
  if (!S.feed) off = on("phase", next => {
    available = ["break", "overnight"].includes(next);
    paint();
  });
  for (const input of sliders) input.oninput = () => { levels[input.name] = +input.value; syncLevels(); };
  m.el.querySelectorAll("[data-preset]").forEach(button => button.onclick = () => {
    const wing = wings[button.dataset.preset];
    Object.assign(levels, { downforce: wing, drag: 10 - wing, battery: 5, tyres: 5, weight: 5 });
    syncLevels();
  });
  get("[data-close]").onclick = m.close;
  async function save(locked) {
    if (token !== S.auth.token) return m.close();
    busy = true;
    paint();
    try {
      await api("/api/my/setup", { levels, locked });
      toast(locked ? "Setup saved · manual override" : "Setup saved · bot control");
      m.close();
    } catch (x) {
      busy = false;
      if (x.status === 409) available = false;
      const error = get("[role=alert]");
      error.hidden = false;
      error.textContent = x.status === 404 ? "This server doesn’t support setups." : x.message;
      paint();
    }
  }
  get("[data-save]").onclick = () => save(true);
  get("[data-bot]").onclick = () => save(false);
}
