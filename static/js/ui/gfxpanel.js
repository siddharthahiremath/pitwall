// Performance is local. Lighting and weather always follow the race.
import { detected, prefs, setLevel, setPace, onGraphics, LEVELS, PACES, frame } from "../graphics.js";
import { icon } from "./components.js";
import { act } from "../track.js";

const name=level=>level[0].toUpperCase()+level.slice(1);

export function paintGfxBtn(b) {
  if (!b) return;
  if (!b._h) { b.innerHTML=icon.sliders; b._h=true; }
  b.classList.toggle("is-custom",prefs.level!=="auto");
  b.title="Graphics settings · "+name(prefs.level);
  b.setAttribute("aria-label",b.title);
}

let open=null;
export function closeGfxPanel() {
  if (!open) return;
  open.off.forEach(fn=>fn());
  open.el.remove();
  open.anchor.setAttribute("aria-expanded","false");
  open=null;
}

export function toggleGfxPanel(anchor,host,layout) {
  if (open) return closeGfxPanel();
  const el=document.createElement("div");
  el.className="gfx glass";
  el.setAttribute("role","dialog");
  el.setAttribute("aria-label","Graphics");
  el.innerHTML=`<div class="snd__h"><b>Graphics</b><button class="btn btn--sm btn--ghost" data-close>Done</button></div>
    <div class="gfx__choices" role="radiogroup" aria-label="Rendering quality">
      ${LEVELS.map(key=>`<label><input type="radio" name="level" value="${key}"><span>${name(key)}</span></label>`).join("")}
    </div>
    <p class="snd__hint muted" data-description></p>
    <div data-fixed hidden><div class="gfx__row"><span>Fixed 4K</span><label class="sw"><input type="checkbox" data-uhd aria-label="Fixed 4K"><i></i></label></div></div>
    <div class="gfx__row gfx__row--head"><span>Frame rate</span></div>
    <div class="gfx__choices" role="radiogroup" aria-label="Frame rate">
      ${PACES.map(key=>`<label><input type="radio" name="pace" value="${key}"><span>${name(key)}</span></label>`).join("")}
    </div>
    <p class="snd__hint muted" data-pace></p>
    <p class="snd__hint muted">Everyone shares the 20-minute day and night cycle and race weather.</p>`;
  if (layout && !layout.editing()) {
    const shortcuts = document.createElement("div");
    shortcuts.className = "gfx__row";
    shortcuts.innerHTML = `<label class="check"><input type="checkbox" data-car-panel>Car panel</label>
      <button class="btn btn--sm" data-reset-layout>Reset HUD</button>`;
    const car = shortcuts.querySelector("input");
    car.checked = layout.carVisible();
    car.onchange = () => layout.setCarVisible(car.checked);
    shortcuts.querySelector("button").onclick = () => {
      if (confirm("Reset the HUD layout for this screen size?")) {
        layout.reset();
        car.checked = true;
      }
    };
    el.append(shortcuts);
  }
  host.append(el);
  anchor.setAttribute("aria-expanded","true");
  function repaint() {
    for(const input of el.querySelectorAll("[name=level]")) input.checked=input.value===prefs.level;
    el.querySelector("[data-fixed]").hidden=prefs.level!=="high";
    el.querySelector("[data-uhd]").checked=prefs.uhd;
    el.querySelector("[data-description]").textContent=
      (prefs.level==="auto" ? "Auto selected "+name(detected)+" for this device. " : "")+
      (prefs.uhd ? "Fixed 4K disables adaptive resolution and can reduce frame rate." :
        "Resolution adapts during the race. Changing detail levels reloads the view.");
    for(const input of el.querySelectorAll("[name=pace]")) input.checked=input.value===prefs.pace;
    paintPace();
    paintGfxBtn(anchor);
  }
  // The processor's share of the 3D scene is per frame drawn, so a fast display costs more.
  function paintPace() {
    const hz=Math.round(frame.hz), fps=Math.round(frame.hz/frame.every);
    el.querySelector("[data-pace]").textContent=!hz ? "Balanced and Saver draw fewer frames on fast displays to spare the processor." :
      frame.every>1 ? `Drawing ${fps} frames a second on this ${hz} Hz display. Smooth draws as many of the ${hz} as it can, for up to ${frame.every}× the processor load.` :
      prefs.pace==="smooth" ? `Drawing every frame the display asks for, about ${hz} a second. Balanced and Saver draw fewer on fast displays to spare the processor.` :
      `Drawing every frame, about ${hz} a second.`;
  }
  const paceTimer=setInterval(paintPace,1000);
  el.addEventListener("change",e=>{
    if(e.target.name==="pace") return setPace(e.target.value);
    if (e.target.hasAttribute("data-car-panel")) return;
    const level=e.target.name==="level" ? e.target.value : prefs.level;
    const uhd=e.target.hasAttribute("data-uhd") && e.target.checked;
    act("graphics",{preset:level,uhd});
    setLevel(level,uhd);
  });
  el.querySelector("[data-close]").addEventListener("click",closeGfxPanel);
  repaint();
  // beside the button: above it when it's low on the screen (camera bar), below when high (phone strip)
  const r = anchor.getBoundingClientRect(), w = Math.min(370, innerWidth - 24);
  el.style.width = w + "px";
  el.style.left = Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2)) + "px";
  const above=r.top>innerHeight/2;
  el.style.maxHeight=Math.max(0,(above ? r.top : innerHeight-r.bottom)-20)+"px";
  if (above) el.style.bottom = innerHeight - r.top + 8 + "px"; else el.style.top = r.bottom + 8 + "px";
  const away = (e) => { if (!el.contains(e.target) && !e.target.closest("[data-gfx]")) closeGfxPanel(); };   // the button toggles it itself
  const esc = (e) => { if (e.key === "Escape") closeGfxPanel(); };
  document.addEventListener("pointerdown", away, true);
  document.addEventListener("keydown", esc);
  open = { el, anchor, off: [onGraphics(repaint), () => clearInterval(paceTimer), () => document.removeEventListener("pointerdown", away, true), () => document.removeEventListener("keydown", esc)] };
}
