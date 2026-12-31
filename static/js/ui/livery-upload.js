// The designer and first drive share this preview and explicit upload confirmation.
import { S } from "../store.js";
import { liveryApi as api, uploadPNG } from "./livery-api.js";
import { CanvasTexture } from "three";
import { buildTemplate, liveryTexture, mountPreview, prepTexture } from "../three/livery.js";
import { modal, teamStyle, toast } from "./components.js";

const LIMIT = 256 * 1024;
async function prepare(file) {
  const img = await createImageBitmap(file);
  try {
    // Preserve compatible PNGs (including indexed sheets). Re-encode 16-bit and
    // interlaced exports because the race server only accepts non-interlaced 8-bit pixels.
    let exact = false;
    if (file.type === "image/png" && file.size <= LIMIT && img.width === img.height && [512, 1024].includes(img.width)) {
      const header = new Uint8Array(await file.slice(0, 29).arrayBuffer());
      const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => header[i] === byte);
      exact = png && header[28] === 0 && (header[24] === 8 || header[25] === 3);
    }
    const canvas = document.createElement("canvas");
    for (const size of exact ? [img.width] : [1024, 512]) {
      canvas.width = canvas.height = size;
      canvas.getContext("2d").drawImage(img, 0, 0, size, size);
      const png = exact ? file : await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      if (!png) throw new Error("Couldn't encode this image.");
      if (png.size <= LIMIT) return { png, canvas };
    }
    throw new Error("This image is too detailed to fit in 256 KB. Try simplifying the colours or exporting an indexed PNG.");
  } finally { img.close(); }
}

export function openLiveryUpload({ color, onChange, onExpired, onClose, chooseNow = false, initialFile }) {
  const { user, token } = S.auth;
  let view, shown, preview, blob, busy = false, touched = false;
  const m = modal(`<div style="${teamStyle(color)};display:contents">
    <div class="modal__h" style="flex-wrap:wrap;row-gap:2px"><h2>Upload livery</h2><span class="muted" data-st role="status" style="overflow-wrap:anywhere"></span></div>
    <div class="liv__view" aria-label="Your car, drag to turn it"><span class="muted liv__load">Loading the car…</span></div>
    <p class="muted" style="margin:0;font-size:13px">Preview your full livery here. Upload replaces the livery on your car. Transparent areas show your team colour. Use a 1024 × 1024 or 512 × 512 PNG up to 256 KB. Other images are scaled to fit.</p>
    <p class="err" role="alert" hidden></p>
    <div class="modal__actions"><button class="btn btn--ghost" data-tpl>Download template</button><button class="btn btn--ghost" data-rm hidden>Remove livery</button>
      <button class="btn btn--ghost" data-choose>Choose image</button><input type="file" accept="image/png,image/jpeg,image/webp" hidden>
      <button class="btn" data-close>Close</button><button class="btn btn--team" data-up disabled>Upload</button></div></div>`,
    { wide: true, label: "Upload livery", onClose() { view?.dispose(); preview?.dispose(); onClose?.(); } });
  const $ = q => m.el.querySelector(q);
  const err = $(".err"), st = $("[data-st]"), up = $("[data-up]"), rm = $("[data-rm]"), file = $('input[type="file"]');
  const fail = x => {
    if (x.status === 401) {
      m.close(); onExpired(); toast("Your session expired. Log in to upload your livery.", true);
      return;
    }
    err.hidden = false; err.textContent = x.message || String(x);
  };
  const sync = () => { file.disabled = $("[data-choose]").disabled = rm.disabled = busy; up.disabled = busy || !blob; };
  const show = t => { shown = t; view?.setTexture(t); };
  const status = cur => { rm.hidden = !cur; st.textContent = cur ? "Livery on your car" : "Plain team colour"; };

  $("[data-close]").addEventListener("click", m.close);
  $("[data-tpl]").addEventListener("click", async () => {
    try {
      const c = await buildTemplate();
      const a = Object.assign(document.createElement("a"), { href: c.toDataURL("image/png"), download: "pitwall-livery-template.png" });
      document.body.append(a); a.click(); a.remove();
    } catch (x) { fail(x); }
  });
  $("[data-choose]").addEventListener("click", () => file.click());
  file.addEventListener("change", () => {
    previewFile(file.files[0]);
    file.value = "";
  });
  async function previewFile(f) {
    if (!f || busy) return;
    touched = busy = true; blob = null; err.hidden = true; sync();
    st.textContent = "Preparing image…";
    try {
      const { png, canvas } = await prepare(f);
      if (!m.el.isConnected) return;
      blob = png;
      st.textContent = `${f.name} · ${Math.round(blob.size / 1024)} KB · ready to upload`;
      preview?.dispose();
      preview = prepTexture(new CanvasTexture(canvas));
      show(preview);
    } catch (x) { fail(x); st.textContent = "Choose another image"; }
    finally { busy = false; sync(); }
  }
  async function apply(remove) {
    if (busy || (!remove && !blob)) return;
    if (token !== S.auth.token) return m.close();
    touched = busy = true; err.hidden = true; sync();
    try {
      let version = null;
      if (remove) {
        const result = await api("/api/my/livery/remove", {});
        if (!result.ok) throw new Error("The server did not confirm removal.");
      } else version = await uploadPNG(blob);
      if (token !== S.auth.token) return m.close();
      blob = null; status(version); onChange(version);
      if (remove) show(null);
      toast(remove ? "Livery removed" : "Livery uploaded. Your cars will repaint within a second.");
    } catch (x) { fail(x); }
    finally { busy = false; sync(); }
  }
  up.addEventListener("click", () => apply(false));
  rm.addEventListener("click", () => apply(true));

  // The Import button has a user gesture. After an async login, use Choose image instead.
  if (initialFile) previewFile(initialFile);
  else if (chooseNow) file.click();

  // A late response must never replace a selected file or a completed upload.
  if (!initialFile) api("/api/me").then(async me => {
    if (touched || !m.el.isConnected) return;
    status(me.livery);
    if (!me.livery) return;
    const t = await liveryTexture(`${S.api}/api/livery/${encodeURIComponent(user)}.png?v=${me.livery}`);
    if (!touched && m.el.isConnected) show(t);
  }).catch(() => {});
  mountPreview($(".liv__view"), color).then(v => {
    if (!m.el.isConnected) return v.dispose();
    view = v; $(".liv__load")?.remove();
    if (shown) view.setTexture(shown);
  }).catch(() => { const l = $(".liv__load"); if (l) l.textContent = "The 3D preview couldn't load here. Uploads still work."; });
}
