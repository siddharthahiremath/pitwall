// Accounts and your bot: log in / sign up, the script editor, uploads, car setup.
import { S, emit, local, myCars } from "../store.js";
import { api } from "../net.js";
import { modal, modalOpen, toast, toastErr, teamStyle } from "./components.js";
import { esc } from "../fmt.js";
import { authConfig, googleButton } from "./google.js";
import { openFirstDrive } from "./first-drive.js";
import { act } from "../track.js";

export async function refreshMe() {
  if (!S.auth.token) { S.auth.user = null; S.auth.admin = false; return emit("auth", S.auth); }
  try {
    const me = await api("/api/me");
    if (!me.user) { S.auth.token = null; local.set("pw_token", null); }
    S.auth.user = me.user || null; S.auth.admin = !!me.admin; S.auth.verified = !!me.verified; S.auth.benched = !!me.benched;
    S.auth.googleEmailStatus = me.google_email_status;
  } catch { /* offline: keep the token */ }
  emit("auth", S.auth);
}

setInterval(async () => {   // your bot's print() output and errors, while you're watching
  if (!S.auth.user || document.hidden) return;
  try { S.myStatus = await api("/api/my/status"); } catch { S.myStatus = null; }
}, 4000);

export function openLogin(signup = false, onAuthenticated = null) {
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
    <label class="check" data-su><input type="checkbox" name="agree"><span>I’m 13 or older and agree to the <a href="/terms" target="_blank" rel="noopener">Terms of Use</a> and <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</span></label>
    <p class="err" role="alert" hidden></p>
    <button type="button" data-retry class="btn" hidden>Retry sign-in</button>
    <button type="submit" class="btn btn--primary"></button>
    <p class="muted"><span data-sw></span> <button type="button" data-toggle></button></p></form>`, { label: "Log in" });
  const f = m.el.querySelector("form");
  if (S.demo) f.querySelector("p[data-su]").textContent = "Create a team to keep your demo settings. You can review them before joining practice and qualifying.";
  else if (S.guest) f.querySelector("p[data-su]").textContent = "Keep this Python driver and enter the next available qualifying session. Check My team for race results.";
  let pending = true, gOnly = false, cred = null;   // Google sign-in on; sign-ups Google-only; a credential waiting for a username
  let busy = false, opened = false;
  const set = (on) => {
    if (on && !opened) { act("signup_open"); opened = true; }
    if (!on) cred = null;
    signup = on;
    const title = on ? (S.guest || S.demo ? "Save your driver" : "Start your team") : "Log in";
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
    S.auth = { token: j.token, user: j.user, admin: !!j.admin, verified: !!j.verified, googleEmailStatus: j.google_email_status };
    local.set("pw_token", j.token);
    m.close(); emit("auth", S.auth);
    if (created) act("signup_complete", { google: !!j.verified });
    if (onAuthenticated) return onAuthenticated(j);
    if (/^\/discord\/?$/.test(location.pathname)) return;
    if (created) {
      return openFirstDrive(() => openScript({ editor: true }), { claim: !!S.guest && !S.demo });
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
    done(await api("/api/signup/google", { user: f.user.value, credential: cred, agree: true }), true);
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
      done(await api(signup ? "/api/signup" : "/api/login", { user: f.user.value, password: f.pass.value, ...(signup ? { agree: true } : {}) }), signup);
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

export async function openScript({ editor = false } = {}) {
  if (!S.auth.user) return openLogin(false);
  let code, queued = false, waiting = false;
  try {
    const mine = await api("/api/my/bot");
    // A player who closed setup can resume from My script, even after logging back in.
    if (!editor && mine.code == null) return openFirstDrive(() => openScript({ editor: true }));
    queued = !!mine.queued;
    waiting = !!mine.waiting;
    code = mine.code || (await api("/api/template")).code;
  } catch (e) { return toastErr(e); }
  scriptEditor({
    title: `bots/${S.auth.user}.py`, code, label: "Script editor", deployLabel: "Deploy ⌘S", setup: true,
    note: waiting ? "Script saved. All pit boxes are in use. Your team will enter automatically as places rotate. You can still practice."
      : queued ? "Script queued for the next available qualifying session." : "Deploy any time, mid-race too: a new script takes over your running cars on the next tick, and one that fails to load is turned away while your old one keeps driving.",
    deploy: (src) => api("/api/my/bot", { code: src }).then((r) => (r && r.queued ? "queued" : r && r.swapped ? "swapped" : "deployed")),
    log: () => {
      const st = S.myStatus && S.myStatus.cars ? Object.values(S.myStatus.cars) : [];
      const e1 = st.find((x) => x.err);
      return { err: !!e1, text: e1 ? e1.err : st.flatMap((x) => x.log || []).slice(-8).join("\n") };
    },
  });
}

/** Practice: one car on the next Grand Prix's track, all day, separate from the races (its own server; nothing is scored).
 *  Saving here never touches your race script. */
export async function openPractice() {
  if (!S.auth.user) return openLogin(false);
  let me, code;
  try {
    me = await api("/api/practice/me");
    code = me.code ?? ((await api("/api/my/bot")).code || (await api("/api/template")).code);
  } catch (e) { return toastErr(e); }
  let car = me.car, running = me.running;
  const stopBtn = `<button class="btn btn--ghost" data-stop ${running ? "" : "hidden"}>Stop</button>`;
  const ed = scriptEditor({
    title: `practice/${S.auth.user}.py`, code, label: "Practice script", deployLabel: (running ? "Restart" : "Run in practice") + " ⌘S",
    note: `Practice runs on ${me.track || "the next race's track"}, the next Grand Prix's track, all day, apart from the races: nothing here counts, and your race script isn't touched. API v2 and v3 cars get their setup (your locked Car setup, else setup(ctx)) and a full battery, as in a race. Saving restarts your car with the new code. ${me.cars}/${me.max} cars on track; a car stops 24 h after its last save, and when practice is full the car saved longest ago makes room.`,
    extra: stopBtn,
    deploy: async (src) => {
      await api("/api/practice/bot", { code: src });
      running = true; ed.el.querySelector("[data-stop]").hidden = false; ed.setDeployLabel("Restart ⌘S");
      if (!location.pathname.startsWith("/practice")) toast("Your car is on the practice track. Open Practice in the top bar to watch it.");
      return "running";
    },
    log: () => {
      if (!running) return { err: false, text: "Not running. Save to put your car on the practice track." };
      if (!car) return { err: false, text: "Starting…" };
      const head = `${car.status === "track" ? "On track" : car.status === "boxed" ? "In the pits" : cap1(car.status || "")} · lap ${car.laps + 1}${car.best ? " · best " + car.best.toFixed(3) + " s" : ""}${car.ms != null ? ` · drive() ${(+car.ms).toFixed(2)} ms` : ""}`;
      return { err: !!car.err, text: car.err ? car.err : [head, ...(car.log || []).slice(-8)].join("\n") };
    },
  });
  ed.el.querySelector("[data-stop]").addEventListener("click", async () => {
    try { await api("/api/practice/stop", {}); running = false; car = null; ed.el.querySelector("[data-stop]").hidden = true; ed.setDeployLabel("Run in practice ⌘S"); ed.status("stopped"); toast("Your practice car is off the track"); }
    catch (x) { toastErr(x); }
  });
  const iv = setInterval(async () => {
    if (!document.body.contains(ed.el)) return clearInterval(iv);
    try { const j = await api("/api/practice/me"); car = j.car; running = j.running; } catch {}
  }, 2000);
}
const cap1 = (t) => t.charAt(0).toUpperCase() + t.slice(1).replace(/_/g, " ");

/** The code editor modal shared by the race script and the practice script. */
function scriptEditor({ title, code, label, deployLabel, deploy, log, note = "", extra = "", setup = false }) {
  const color = myCars()[0]?.color || "#eef1f5";   // no car yet: a neutral button (team colour once you have one)
  const m = modal(`<div class="ed" style="${teamStyle(color)}">
    <div class="modal__h"><h2>${esc(title)}</h2><span class="muted ed__status"></span></div>
    ${note ? `<p class="muted ed__note">${esc(note)}</p>` : ""}
    <div class="row"><select class="input" data-versions aria-label="Load saved script" style="width:auto;max-width:100%">
      <option value="">Load a script…</option><option value="starter">API v3 starter</option>
      <option value="original">Revert to opening version</option></select>
      <span class="muted">No sharing scripts or trained models, including in DMs.</span></div>
    <div class="ed__body"><pre class="ed__gutter" aria-hidden="true"></pre><textarea class="ed__code" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Bot script"></textarea></div>
    <pre class="ed__log" aria-label="Your bot's output"></pre>
    <p class="err" hidden></p>
    <div class="modal__actions"><label class="btn btn--ghost">Upload .py<input type="file" accept=".py" hidden></label>${setup ? `<button class="btn btn--ghost" data-setup>Car setup</button>` : ""}${extra}<button class="btn" data-close>Close</button><button class="btn btn--team" data-deploy>${esc(deployLabel)}</button></div></div>`, { wide: true, label });
  const ed = m.el.querySelector(".ed__code"), gut = m.el.querySelector(".ed__gutter"), status = m.el.querySelector(".ed__status"), err = m.el.querySelector(".err");
  const logEl = m.el.querySelector(".ed__log");
  const sync = () => { gut.textContent = Array.from({ length: ed.value.split("\n").length }, (_, i) => i + 1).join("\n"); gut.scrollTop = ed.scrollTop; };
  ed.value = code; sync(); ed.focus(); ed.setSelectionRange(0, 0);
  ed.addEventListener("input", sync);
  ed.addEventListener("scroll", () => { gut.scrollTop = ed.scrollTop; });
  const versions = m.el.querySelector("[data-versions]");
  api("/api/my/versions").then(({ versions: files }) => {
    for (const file of files) {
      const stamp = file.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-/, "$1-$2-$3 $4:$5:$6 UTC · ");
      versions.add(new Option(stamp.slice(0, -3), file));
    }
  }).catch(() => { status.textContent = "Script history unavailable"; });
  versions.onchange = async () => {
    const id = versions.value;
    versions.value = "";
    if (!id) return;
    try {
      const src = id === "original" ? code : (await api(id === "starter" ? "/api/template" : "/api/my/versions?id=" + encodeURIComponent(id))).code;
      if (ed.value !== code && !confirm("Replace the editor contents? Unsaved edits will be lost.")) return;
      ed.value = src;
      sync();
      status.textContent = "Loaded for review · not deployed";
    } catch (e) { toastErr(e); }
  };
  const run = async (src = ed.value, name = "your script") => {
    status.textContent = "saving…";
    try { const what = await deploy(src); status.textContent = what + " " + new Date().toLocaleTimeString(); err.hidden = true; toast(what === "queued" ? `Queued ${name}: your team enters the next available qualifying session` : what === "swapped" ? `Swapped ${name} into your cars, live` : `${what === "deployed" ? "Deployed" : "Running"} ${name}`); }
    catch (x) { status.textContent = ""; err.hidden = false; err.textContent = x.message; }
  };
  ed.addEventListener("keydown", (e) => {
    if (e.key === "Tab") { e.preventDefault(); ed.setRangeText("    ", ed.selectionStart, ed.selectionEnd, "end"); sync(); }
    else if ((e.metaKey || e.ctrlKey) && e.key === "s") { e.preventDefault(); run(); }
  });
  m.el.querySelector("[data-deploy]").addEventListener("click", () => run());
  m.el.querySelector("[data-close]").addEventListener("click", m.close);
  if (setup) m.el.querySelector("[data-setup]").addEventListener("click", () => openSetup());
  m.el.querySelector('input[type="file"]').addEventListener("change", async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    const src = await f.text(); ed.value = src; sync(); run(src, f.name);
  });
  const showLog = () => {
    const { err: bad, text } = log();
    logEl.classList.toggle("err", bad);
    logEl.textContent = text || "print() output from your bot shows up here.";
  };
  showLog();
  const iv = setInterval(() => { if (!document.body.contains(m.el)) clearInterval(iv); else showLog(); }, 1000);
  return { el: m.el, close: m.close, status: (t) => { status.textContent = t; }, setDeployLabel: (t) => { m.el.querySelector("[data-deploy]").textContent = t; } };
}

/** Car setup for API v2 cars: five 0-10 levels; level L costs L*L/4 + L points of a 60-point budget. */
export async function openSetup() {
  if (!S.auth.user) return openLogin(false);
  const KEYS = [["downforce", "Downforce"], ["drag", "Drag"], ["battery", "Battery"], ["tyres", "Tyre care"], ["weight", "Weight"]];
  const cur = myCars()[0]?.setup || {};
  const lv = Object.fromEntries(KEYS.map(([k]) => [k, typeof cur[k] === "number" ? cur[k] : 5]));
  const cost = () => KEYS.reduce((a, [k]) => a + lv[k] * lv[k] / 4 + lv[k], 0);
  const color = myCars()[0]?.color || "#eef1f5";
  const m = modal(`<div style="${teamStyle(color)};display:contents">
    <div class="modal__h"><h2>Car setup</h2><span class="muted" data-cost></span></div>
    ${KEYS.map(([k, n]) => `<label class="slider"><span>${n}</span><input type="range" min="0" max="10" step="1" name="${k}" value="${lv[k]}" style="--fill:${lv[k] * 10}%" aria-label="${n}"><b>${lv[k]}</b></label>`).join("")}
    <label class="field" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" name="locked"> Lock this setup (your bot's setup() is ignored)</label>
    <p class="muted" style="margin:0;font-size:13px">Changes apply before the next qualifying and lock when it starts. API v1 bots always run the neutral setup.</p>
    <p class="err" hidden></p>
    <div class="modal__actions"><button class="btn btn--ghost" data-close>Cancel</button><button class="btn btn--team" data-save>Save setup</button></div></div>`, { label: "Car setup" });
  const costEl = m.el.querySelector("[data-cost]"), save = m.el.querySelector("[data-save]");
  const upd = () => { const c = cost(); costEl.textContent = `${c.toFixed(2)} / 60 pts`; costEl.classList.toggle("err", c > 60); save.disabled = c > 60; };
  upd();
  m.el.querySelectorAll('input[type="range"]').forEach((i) => i.addEventListener("input", () => {
    lv[i.name] = +i.value; i.style.setProperty("--fill", i.value * 10 + "%"); i.nextElementSibling.textContent = i.value; upd();
  }));
  m.el.querySelector("[data-close]").addEventListener("click", m.close);
  save.addEventListener("click", async () => {
    try { await api("/api/my/setup", { levels: lv, locked: m.el.querySelector('[name="locked"]').checked }); toast("Setup saved"); m.close(); }
    catch (x) { const e = m.el.querySelector(".err"); e.hidden = false; e.textContent = x.status === 404 ? "This server doesn't take setups yet (it arrives with the v2 race server)." : x.message; }
  });
}

/** Livery: a PNG painted on your cars (any time, races included). Template download, 3D preview, upload, remove. */
export async function openLivery() {
  if (!S.auth.user) return openLogin(false);
  const LIMIT = 256 * 1024;
  const color = myCars()[0]?.color || S.teamColors?.[S.auth.user] || "#c8ccd2";
  const m = modal(`<div style="${teamStyle(color)};display:contents">
    <div class="modal__h"><h2>Livery</h2><span class="muted" data-st></span></div>
    <div class="liv__view" aria-label="Your car, drag to turn it"><span class="muted liv__load">Loading the car…</span></div>
    <p class="muted" style="margin:0;font-size:13px"><b>Want to design it on the car?</b> The livery designer puts paint, stripes, text and your own images straight onto a 3-D model, and saves the result here. This window is the advanced way: download the template, paint inside the outlines in any image editor, and upload it. Transparent areas show your team colour. A 1024 × 1024 PNG up to 256 KB; other images are scaled to fit. Your cars repaint straight away, mid-race too.</p>
    <p class="err" hidden></p>
    <div class="modal__actions"><button class="btn btn--team" data-designer>Open the designer</button><button class="btn btn--ghost" data-tpl>Download template</button><button class="btn btn--ghost" data-rm hidden>Remove livery</button>
      <label class="btn btn--ghost">Choose image<input type="file" accept="image/png,image/jpeg,image/webp" hidden></label>
      <button class="btn" data-close>Close</button><button class="btn btn--team" data-up disabled>Upload</button></div></div>`, { wide: true, label: "Livery" });
  const $ = (q) => m.el.querySelector(q);
  const err = $(".err"), st = $("[data-st]"), up = $("[data-up]"), rm = $("[data-rm]");
  const fail = (x) => { err.hidden = false; err.textContent = x.message || String(x); };
  const lib = () => import("../three/livery.js");
  let view = null, shown = null, blob = null;
  const show = (t) => { shown = t; view?.setTexture(t); };   // what the preview should show (applied once it's loaded)
  const status = (cur) => { rm.hidden = !cur; st.textContent = cur ? "Livery on" : "Plain team colour"; };

  $("[data-close]").addEventListener("click", m.close);
  $("[data-designer]").addEventListener("click", () => { m.close(); location.href = "/livery.html"; });
  $("[data-tpl]").addEventListener("click", async () => {
    try {
      const c = await (await lib()).buildTemplate();
      const a = Object.assign(document.createElement("a"), { href: c.toDataURL("image/png"), download: "pitwall-livery-template.png" });
      document.body.append(a); a.click(); a.remove();
    } catch (x) { fail(x); }
  });
  const encode = (img, n) => new Promise((res) => {
    const c = document.createElement("canvas"); c.width = c.height = n;
    c.getContext("2d").drawImage(img, 0, 0, n, n);
    c.toBlob((b) => res({ b, c }), "image/png");
  });
  $('input[type="file"]').addEventListener("change", async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    err.hidden = true; up.disabled = true; blob = null;
    try {
      const img = await createImageBitmap(f);
      const exact = f.type === "image/png" && f.size <= LIMIT && img.width === img.height && (img.width === 1024 || img.width === 512);
      let { b, c } = await encode(img, 1024);
      if (!exact && b.size > LIMIT) ({ b, c } = await encode(img, 512));
      if (!exact && b.size > LIMIT) throw new Error(`That image is too detailed to fit in 256 KB as a PNG (${Math.round(b.size / 1024)} KB at 512 × 512). Flat colours compress far better than photos.`);
      blob = exact ? f : b;
      const [L, THREE] = await Promise.all([lib(), import("three")]);
      show(L.prepTexture(new THREE.CanvasTexture(c)));
      st.textContent = `${f.name} · ${Math.round(blob.size / 1024)} KB · not uploaded yet`;
      up.disabled = false;
    } catch (x) { fail(x); }
  });
  up.addEventListener("click", async () => {
    if (!blob) return;
    up.disabled = true; err.hidden = true;
    try {
      const r = await fetch(S.api + "/api/my/livery", { method: "POST", headers: { "Content-Type": "image/png", Authorization: "Bearer " + S.auth.token }, body: blob });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(r.status === 404 ? "This server doesn't take liveries yet." : j.error || r.statusText);
      blob = null; status(j.livery);
      toast("Livery uploaded: your cars repaint within a second");
    } catch (x) { up.disabled = false; fail(x); }
  });
  rm.addEventListener("click", async () => {
    try {
      await api("/api/my/livery/remove", {});
      blob = null; up.disabled = true; status(null); show(null);
      toast("Livery removed");
    } catch (x) { fail(x); }
  });

  // load the current livery and the 3D preview in the background
  api("/api/me").then(async (me) => {
    if (blob || shown) return;           // they already picked something
    status(me.livery);
    if (me.livery) { const t = await (await lib()).liveryTexture(`${S.api}/api/livery/${encodeURIComponent(S.auth.user)}.png?v=${me.livery}`); if (!blob && !shown) show(t); }
  }).catch(() => {});
  try {
    const L = await lib();
    const v = await L.mountPreview($(".liv__view"), color);
    if (!document.body.contains(m.el)) return v.dispose();
    view = v; $(".liv__load")?.remove();
    if (shown) view.setTexture(shown);
    const iv = setInterval(() => { if (!document.body.contains(m.el)) { clearInterval(iv); view.dispose(); } }, 1000);
  } catch { const l = $(".liv__load"); if (l) l.textContent = "The 3D preview couldn't load here; uploads still work."; }
}
