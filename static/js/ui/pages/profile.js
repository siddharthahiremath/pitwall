import { S, on } from "../../store.js";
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
  let profile, failed = false;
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
      ${profile ? '<button class="btn btn--team" data-edit>Edit team page</button>' : failed ? "Couldn’t load team profile." : ""}
      <button class="btn" data-script>Upload or edit Python script</button>
      <a class="btn btn--ghost" href="/livery.html" data-external>Design livery</a>
    </div>`);
    el.querySelector("[data-script]").onclick = openScript;
    if (profile) el.querySelector("[data-edit]").onclick = edit;
  }
  function edit() {
    el.innerHTML = `<form class="card card--pad stack team-intro">
      <label class="field">Team headline<input class="input" name="headline" maxlength="80"></label>
      <label class="field">Introduction<textarea class="input" name="about" rows="5" maxlength="1200"></textarea></label>
      <label class="field">Team anthem<input class="input" name="anthem" type="url" maxlength="1024" placeholder="https://example.com/anthem.mp3"></label>
      <label class="field">Launch video<input class="input" name="video" type="url" maxlength="1024" placeholder="https://example.com/launch.mp4"></label>
      <small class="muted">Everything here is public. Use direct HTTPS media links you have permission to share. Clear a field to remove it. Your anthem also appears on winning race results.</small>
      <div class="row"><button class="btn btn--team">Save team page</button><button type="button" class="btn">Cancel</button></div>
      <span role="alert"></span>
    </form>`;
    const form = el.querySelector("form");
    for (const [key, value] of Object.entries(profile)) form.elements[key].value = value;
    form.elements.headline.focus();
    form.querySelector('[type="button"]').onclick = render;
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (!mine()) return;
      const payload = Object.fromEntries(new FormData(form));
      for (const field of form.elements) field.disabled = true;
      try {
        profile = await api("/api/my/profile", payload);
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
  render();
  getProfile(name).then((data) => { profile = data; }, () => { failed = true; }).then(render);
  return off;
}
