// A starter is ordinary API v3 Python. Only constants from these presets enter the script.
import { S, guestMode, local, myCars } from "../store.js";
import { api } from "../net.js";
import { act } from "../track.js";
import { modal, toast } from "./components.js";
import { hushSound } from "../sound/index.js";
import { garage } from "./garage.js";
import { starterCode, passDistance } from "./starter.js";

// Only preset names leave the guest browser. Practice runs the server's copy of the starter.
export async function runGuest(setup = S.guest?.setup || "balanced", pass = S.guest?.pass || "normal") {
  if (!guestMode || S.sample || S.auth.user) return;
  const key = S.guest?.key || crypto.randomUUID().replaceAll("-", "");
  const { owner } = await api("/api/practice/guest", { key, setup, pass });
  if (!owner) throw Error("Practice is unavailable. Try again in a moment.");
  S.guest = { key, owner, setup, pass };
  local.set("pw_guest", JSON.stringify(S.guest));
}

export function openFirstDrive(openScript, { guest = false, claim = false, passing = false, raceNow = false } = {}) {
  const user = S.auth.user;
  const demo = guest && S.demo;
  const preset = S.demo || ((guest || claim) && S.guest);
  if (!user && !(guest && preset)) return;
  act("first_drive_open");
  hushSound(true);
  let cleanup;
  const m = modal(`<form class="first-drive">
    <button type="button" class="drive-close" data-close aria-label="Close">✕</button>
    ${!guest && !raceNow && !claim ? `<button type="button" class="drive-import btn btn--sm" data-import>Import PNG</button>
      <input data-png type="file" accept="image/png,image/jpeg,image/webp" hidden>` : ""}
    <section data-demo class="drive-demo">
      <video muted playsinline poster="/assets/first-lap.webp" aria-label="Two Python drivers racing wheel to wheel in Pitwall"></video>
      <div class="drive-demo__copy">
        <div class="drive-kicker">Pitwall &nbsp; / &nbsp; Race replay</div>
        <h2>Every car runs on code.</h2>
        <p>Pick your tactics and we’ll write your first driver.</p>
        <button type="button" class="btn btn--primary" data-skip>Skip to setup &nbsp; →</button>
      </div>
      <a href="https://sketchfab.com/3d-models/f1-2022-freedownload-e3b0f2bfb00d42c98945385a5506141b" target="_blank" rel="noopener">Car adapted from F1 – 2022 by timo74</a>
      <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>
    </section>
    <section data-garage hidden>
      <div class="wind">
        <canvas tabindex="0" role="img" aria-label="NOVA race car. Drag or use arrow keys to orbit. Home resets the view."></canvas>
        <div class="wind__label"><span class="label">NOVA</span><strong data-team></strong></div>
        <div class="wind__controls"><span data-status aria-live="polite">Loading car…</span>
          <button type="button" data-reset aria-label="Reset camera">↺</button>
        </div>
      </div>
      <div class="drive-settings">
        <div class="label">First practice</div>
        <h2>Set your strategy</h2>
        <fieldset><legend>Car setup</legend>
          <div class="first-drive__choices">
            <label><input type="radio" name="setup" value="grip"><span>Grip</span></label>
            <label><input type="radio" name="setup" value="balanced" checked><span>Balanced</span></label>
            <label><input type="radio" name="setup" value="speed"><span>Speed</span></label>
          </div>
          <p class="muted" data-setup aria-live="polite"></p>
        </fieldset>
        <fieldset><legend>Overtaking</legend>
          <div class="first-drive__choices">
            <label><input type="radio" name="pass" value="early"><span>Early</span></label>
            <label><input type="radio" name="pass" value="normal" checked><span>Standard</span></label>
            <label><input type="radio" name="pass" value="late"><span>Late</span></label>
          </div>
          <p class="muted" data-pass aria-live="polite"></p>
        </fieldset>
        ${guest ? `<details class="drive-script"><summary>See the Python</summary>
          <p class="muted">Your choices change the car setup and the distance at which it tries to pass. Pitwall handles steering and speed.</p>
          <pre class="ed__log" tabindex="0"></pre></details>` : ""}
        <p role="alert" class="err" hidden></p>
        <button class="btn btn--primary" type="submit">Send it</button>
        <p class="muted drive-note">Watch your car in practice now. Your team enters qualifying automatically.</p>
        <button class="btn btn--ghost" type="button" data-code>Write my own script</button>
      </div>
    </section>
  </form>`, { label: guest ? "Tune bot" : "Your first lap", onClose: () => { cleanup?.(); hushSound(false); } });
  m.el.classList.add("drive-modal");
  const f = m.el.querySelector("form");
  f.querySelector("[data-team]").textContent = user || "Your bot";
  if (preset) {
    f.setup.value = preset.setup;
    f.pass.value = preset.pass;
  }
  if (guest) {
    f.querySelector(".drive-settings .label").textContent = demo ? "Recorded demo" : "Guest practice";
    if (passing) {
      f.querySelector(".drive-settings h2").textContent = "Time your pass";
      f.querySelector('[name="pass"]').closest("fieldset").after(f.querySelector('[name="setup"]').closest("fieldset"));
    }
    f.querySelector('[type="submit"]').textContent = demo ? "Watch this run" : "Apply to my car";
    f.querySelector("[data-code]").hidden = true;
  }
  if (S.demo && !guest) f.querySelector('[type="submit"]').textContent = "Enter qualifying & join practice";
  const showChoices = () => {
    f.querySelector("[data-setup]").textContent = {
      grip: "More downforce to carry speed through corners.",
      balanced: "A mix of corner grip and straight-line speed.",
      speed: "Less drag to go faster on the straights.",
    }[f.setup.value];
    const gap = passDistance[f.pass.value];
    f.querySelector("[data-pass]").textContent = {
      early: `Move out ${gap} m back for more space.`,
      normal: `Move out ${gap} m behind the car ahead.`,
      late: `Stay in the slipstream until ${gap} m back.`,
    }[f.pass.value];
    if (guest) {
      f.querySelector(".drive-script pre").textContent = starterCode(f.setup.value, f.pass.value);
      const diff = gap - passDistance[preset.pass];
      const changed = diff || preset.setup !== f.setup.value;
      f.querySelector('[type="submit"]').disabled = !changed;
      f.querySelector(".drive-note").textContent = diff
        ? `Your bot will pull out ${Math.abs(diff)} m ${diff > 0 ? "earlier" : "later"} than it does now.`
        : changed && demo ? "Compare this recorded run with your previous time."
        : changed ? "Watch your top speed and compare lap times on track."
        : passing ? "Pick Early or Late to try a different passing distance." : "Change one setting to see what it does on track.";
    }
  };
  showChoices();
  cleanup = garage(f, !!preset || raceNow, guest ? myCars()[0]?.color : undefined);
  f.addEventListener("change", showChoices);
  f.querySelector("[data-close]").onclick = m.close;
  f.querySelector("[data-code]").onclick = () => { m.close(); openScript(); };
  const picker = f.querySelector("[data-png]");
  if (picker) {
    const trigger = f.querySelector("[data-import]");
    trigger.onclick = () => picker.click();
    picker.onchange = async () => {
      const image = picker.files[0], session = S.auth;
      picker.value = "";
      if (!image || session.user !== user || !session.token) return;
      // Keep strategy choices and the replay intact. Load the livery viewer only for a selected file.
      trigger.disabled = true;
      try {
        const { openLiveryUpload } = await import("./livery-upload.js");
        if (!f.isConnected || S.auth !== session || button.disabled) return;
        f.inert = true;
        openLiveryUpload({
          initialFile: image, color: myCars()[0]?.color || "#ff2d55",
          onChange(version) { trigger.textContent = version ? "Change PNG" : "Import PNG"; },
          onClose() { f.inert = false; trigger.focus({ preventScroll: true }); },
          async onExpired() {
            if (S.auth !== session) return;
            m.close();
            const { logout } = await import("./account.js");
            if (S.auth === session) await logout();
          },
        });
      } catch {
        f.inert = false;
        toast("The livery preview could not open. Try again.", true);
      } finally { trigger.disabled = false; }
    };
  }
  const button = f.querySelector('[type="submit"]');
  const error = f.querySelector(".err");
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (f.querySelector("[data-garage]").hidden || button.disabled || user !== S.auth.user) return;
    const setup = f.setup.value, pass = f.pass.value;
    const code = starterCode(setup, pass);
    act("first_drive_start", { setup, pass });
    f.querySelectorAll("button, fieldset").forEach((b) => { b.disabled = true; });
    error.hidden = true;
    let saved = false;
    try {
      if (demo) {
        m.close();
        demo.play(setup, pass);
        return;
      }
      if (guest) {
        button.textContent = "Updating your bot…";
        await runGuest(setup, pass);
        m.close();
        toast(`${setup[0].toUpperCase() + setup.slice(1)} setup · Pass at ${passDistance[pass]} m`);
        return;
      }
      button.textContent = "Entering your team…";
      // Check both slots even on older race servers without create_only support.
      const [race, practice] = await Promise.all([
        api("/api/my/bot"),
        api("/api/practice/me").catch((x) => { if (x.status !== 404) throw x; return null; }),
      ]);
      if (!f.isConnected || user !== S.auth.user) return;
      if (race.code != null && race.code !== code) {
        f.querySelector("[data-code]").textContent = "Open My script";
        throw new Error("You already have a race script. Open My script to edit it.");
      }
      if (race.code == null) {
        const result = await api("/api/my/bot", { code, create_only: true });
        act("first_race_saved", { queued: !!result.queued });
      }
      saved = true;
      if (!f.isConnected || user !== S.auth.user) return;
      if (!practice) { m.close(); toast("Team entered for qualifying. Practice is closed."); return; }
      if (practice.code != null && practice.code !== code) throw new Error("Your existing practice script is unchanged.");
      button.textContent = "Starting practice…";
      if (practice.code == null) {
        await api("/api/practice/bot", { code, create_only: true });
        act("first_practice_saved");
      }
      if (claim && preset) {
        await api("/api/practice/guest", { key: preset.key, stop: true }).catch(() => {});
        S.guest = null;
        local.set("pw_guest", null);
      }
      if (f.isConnected && user === S.auth.user) location.assign("/practice?first");
    } catch (x) {
      act("first_drive_error", { saved, status: x.status || 0 });
      error.hidden = false;
      error.textContent = (saved ? "Team entered for qualifying. " : "") + x.message;
      button.textContent = saved ? "Retry practice" : "Try again";
      f.querySelectorAll("button, fieldset").forEach((b) => { b.disabled = saved && b.tagName === "FIELDSET"; });
      if (saved || x.status === 409) f.querySelector("[data-code]").textContent = "Open My script";
    }
  });
  if (raceNow || (claim && preset)) f.requestSubmit();
}
