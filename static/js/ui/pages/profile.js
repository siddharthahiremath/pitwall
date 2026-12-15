import { S, on, local } from "../../store.js";
import { api } from "../../net.js";
import { esc } from "../../fmt.js";
import { openScript } from "../account.js";

export const getProfile = (name) => api("/api/team/" + encodeURIComponent(name));

// Only contact the team's media host after a visitor explicitly requests playback.
export function addPlayer(container, src, label, video = false, loop = false) {
  if (!src) return;
  let url;
  try { url = new URL(src); } catch { return; }
  if (url.protocol !== "https:" || url.username || url.password) return;
  const slot = document.createElement("div");
  slot.className = "team-media";
  const button = document.createElement("button");
  button.className = "btn";
  button.textContent = "▶ " + label;
  button.title = url.host;
  slot.append(button);
  container.append(slot);
  button.onclick = () => {
    const player = document.createElement(video ? "video" : "audio");
    player.controls = true;
    player.playsInline = true;
    player.loop = loop;
    player.setAttribute("aria-label", label);
    player.onerror = () => {
      button.textContent = "Retry " + label;
      slot.replaceChildren(button, " Couldn’t play media from " + url.host);
    };
    slot.replaceChildren(player);
    player.src = url.href;
    player.play().catch(() => {}); // Native controls remain available if playback is blocked.
  };
}

export function mountProfile(el, name) {
  const draftKey = "pw_profile_draft:" + name;
  let profile, error, draft;
  try { draft = JSON.parse(local.get(draftKey)); } catch {}
  async function load() {
    error = null;
    render();
    try { profile = await getProfile(name); }
    catch (e) {
      error = e.status === 404 && e.message === "not found"
        ? "The race server doesn’t support team profiles yet."
        : "Can’t reach your team profile right now.";
    }
    render();
  }
  const mine = () => S.auth.user === name;
  function render() {
    el.innerHTML = "";
    if (profile && Object.keys(profile).length) {
      const { headline, about, anthem, video } = profile;
      el.innerHTML = `<section class="card card--pad team-intro">
        <span class="label">About the team</span>
        ${headline ? `<h2>${esc(headline)}</h2>` : ""}
        ${about ? `<p>${esc(about)}</p>` : ""}
      </section>`;
      addPlayer(el.firstElementChild, anthem, "Team anthem", false, true);
      addPlayer(el.firstElementChild, video, "Launch video", true);
    }
    if (!mine()) return;
    el.insertAdjacentHTML("beforeend", `<div class="row team-tools">
      ${error ? `<span role="status">${error}</span><button class="btn" data-retry>Retry</button>` : ""}
      ${draft && (profile || error) ? '<span class="muted">Unpublished draft on this device</span>' : ""}
      ${profile || error ? `<button class="btn btn--team" data-edit>${draft ? "Review draft" : profile ? "Edit team page" : "Draft team page"}</button>` : ""}
      <button class="btn" data-script>Upload or edit Python script</button>
      <a class="btn btn--ghost" href="/livery.html" data-external>Design livery</a>
    </div>`);
    el.querySelector("[data-script]").onclick = openScript;
    if (error) el.querySelector("[data-retry]").onclick = load;
    if (profile || error) el.querySelector("[data-edit]").onclick = edit;
  }
  function edit() {
    el.innerHTML = `<form class="card card--pad stack team-intro">
      <label class="field">Team headline<input class="input" name="headline" maxlength="80"></label>
      <label class="field">Introduction<textarea class="input" name="about" rows="5" maxlength="1200"></textarea></label>
      <label class="field">Team anthem<input class="input" name="anthem" type="url" maxlength="1024" placeholder="https://example.com/anthem.mp3"></label>
      <label class="field">Launch video<input class="input" name="video" type="url" maxlength="1024" placeholder="https://example.com/launch.mp4"></label>
      <small class="muted">Published fields are public. Use direct HTTPS media links you have permission to share. Clear a field to remove it. Your anthem also appears on winning race results.</small>
      ${error ? '<small>Publishing is unavailable. Save a draft in this browser, then retry and review it before publishing.</small>' : ""}
      ${profile && draft ? '<small>Publishing this draft replaces all current profile fields, including any left blank.</small>' : ""}
      <div class="row team-tools">
        ${profile ? '<button class="btn btn--team" value="publish">Publish team page</button>' : ""}
        <button class="btn" value="draft">Save draft on device</button>
        <button type="button" class="btn" data-cancel>Cancel</button>
        ${draft ? '<button type="button" class="btn btn--ghost" data-discard>Discard draft</button>' : ""}
      </div>
      <span role="alert"></span>
    </form>`;
    const form = el.querySelector("form");
    for (const field of form.querySelectorAll("input, textarea")) field.value = (draft || profile)?.[field.name] || "";
    form.elements.headline.focus();
    form.querySelector("[data-cancel]").onclick = render;
    function discard() {
      local.set(draftKey, null);
      draft = null;
    }
    if (draft) form.querySelector("[data-discard]").onclick = () => { discard(); render(); };
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (!mine()) return;
      const payload = Object.fromEntries(new FormData(form));
      if (!profile || event.submitter?.value !== "publish") {
        const value = JSON.stringify(payload);
        local.set(draftKey, value);
        if (local.get(draftKey) !== value) {
          form.querySelector("[role=alert]").textContent = "Browser storage is unavailable. Keep this tab open to preserve your edits.";
          return;
        }
        draft = payload;
        render();
        return;
      }
      for (const field of form.elements) field.disabled = true;
      try {
        profile = await api("/api/my/profile", payload);
        discard();
        render();
      } catch (e) {
        for (const field of form.elements) field.disabled = false;
        form.querySelector("[role=alert]").textContent = e.message;
      }
    };
  }
  let owner = mine();
  const off = on("auth", () => {
    if (owner !== mine()) { owner = mine(); render(); }
  });
  load();
  return off;
}
