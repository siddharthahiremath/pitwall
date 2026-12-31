import { toast } from "./components.js";
import { dragPanel, GRID } from "./hud-geometry.js";

// Layout preferences belong to this browser. Leave untouched panels on the
// broadcast's responsive defaults, including when the viewport changes.
const KEY = "pw.hudLayout.v1";
const panels = {
  tower: { name: "Standings", x: 0, y: 0, width: [216, 480, 238], height: true },
  card: { name: "Car", x: 100, y: 100, width: [284, 580, 324], height: true },
  battle: { name: "Battle", x: 50, y: 100, width: [420, 780, 458], bottom: 80 },
  top: { name: "Race alerts", x: 50, y: 0 },
  cam: { name: "Camera controls", x: 0, y: 100 },
};
const tabs = { standings: "Standings", car: "Car", grid: "Grid", rc: "Race control" };
const clamp = (n, min, max) => Math.max(min, Math.min(n, max));

function fields(id) {
  const p = panels[id];
  if (!p) return [
    ["width", "Width", 30, 100, 100],
    ["height", "Height", 30, 90, 75],
    ["opacity", "Opacity", 0, 100, 100],
  ];
  return [
    ["scale", "Scale", 75, id === "cam" ? 110 : 130, 100],
    ...(p.width ? [["width", "Width", ...p.width, "px"]] : []),
    ...(p.height ? [["height", "Height", 20, 100, 100]] : []),
    ["x", "Horizontal", 0, 100, p.x],
    ["y", "Vertical", 0, 100, p.y],
    ...(id === "cam" ? [] : [["opacity", "Opacity", 0, 100, id === "top" ? 86 : 56]]),
  ];
}

// The two layouts keep independent sizes, even for the car panel.
function load() {
  const result = { desktop: {}, mobile: {}, snap: true };
  try {
    const stored = JSON.parse(localStorage.getItem(KEY));
    result.snap = stored?.snap !== false;
    for (const [mode, items] of [["desktop", panels], ["mobile", tabs]]) {
      for (const id of Object.keys(items)) {
        if (id !== "cam" && stored?.[mode]?.[id]?.hidden === true) result[mode][id] = { hidden: true };
        for (const [key, , min, max] of fields(mode === "desktop" ? id : null)) {
          const n = stored?.[mode]?.[id]?.[key];
          if (Number.isFinite(n)) (result[mode][id] ??= {})[key] = clamp(n, min, max);
        }
      }
    }
  } catch { /* Storage may be unavailable. */ }
  return result;
}

export function hudLayout(root, mobile, showSheet) {
  const button = root.querySelector("[data-layout]");
  const sheet = root.querySelector(".bc__sheet");
  const tabButtons = [...sheet.querySelectorAll("[data-tab]")];
  const nodes = Object.fromEntries(Object.keys(panels).map(id => [id, root.querySelector(".bc__" + id)]));
  const editor = document.createElement("section");
  editor.className = "hud-editor glass";
  editor.setAttribute("role", "dialog");
  editor.setAttribute("aria-label", "HUD layout");
  editor.hidden = true;
  editor.innerHTML = `
    <div class="hud-editor__head"><b>HUD layout</b><button class="btn btn--ghost btn--sm" data-reset>Reset all</button></div>
    <select class="input" aria-label="Panel"></select>
    <div class="hud-editor__toggles">
      <label><input type="checkbox" name="visible">Visible</label>
      <label><input type="checkbox" name="snap">Snap to grid</label>
    </div>
    <div class="hud-editor__fields"></div>
    <p class="muted"></p>
    <div class="hud-editor__actions">
      <button class="btn btn--sm btn--ghost" data-default>Reset panel</button>
      <button class="btn btn--sm" data-cancel>Cancel</button>
      <button class="btn btn--sm btn--primary" data-save>Save</button>
    </div>`;
  root.append(editor);
  const handles = document.createElement("div");
  handles.className = "hud-handles";
  handles.hidden = true;
  handles.setAttribute("aria-hidden", "true");
  handles.innerHTML = ["nw", "ne", "sw", "se"].map(c => `<i data-corner="${c}"></i>`).join("");
  root.append(handles);
  root.style.setProperty("--hud-grid", GRID + "px");
  const visible = editor.querySelector("[name=visible]");
  const snap = editor.querySelector("[name=snap]");
  const picker = editor.querySelector("select");
  const controls = editor.querySelector(".hud-editor__fields");
  const hint = editor.querySelector("p");
  let saved = load(), draft = null, tab = "standings", previousSheet, drag;
  const mode = () => mobile.matches ? "mobile" : "desktop";
  const selected = () => picker.value;
  const folded = node => node.classList.contains("tower--collapsed");
  const active = () => (draft || saved)[mode()];

  // The race renderer replaces panel contents on each tick. Keep the grips
  // outside those panels, including the scrollable and clipped ones.
  function placeHandles() {
    if (!draft || selected() === "cam") { handles.hidden = true; return; }
    const panel = mobile.matches ? sheet : nodes[selected()];
    const r = panel.getBoundingClientRect();
    handles.hidden = !r.width || !r.height || (mobile.matches && !sheet.classList.contains("is-open"));
    if (!handles.hidden) Object.assign(handles.style, {
      left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px",
    });
  }
  const observer = new ResizeObserver(placeHandles);

  function applySheet() {
    const p = (draft || saved).mobile[tab];
    sheet.style.setProperty("--hud-opacity", p?.opacity == null ? "" : p.opacity / 100);
    for (const b of tabButtons) {
      b.classList.toggle("hud-disabled", !!(draft || saved).mobile[b.dataset.tab]?.hidden);
    }
    sheet.classList.toggle("hud-disabled", !!p?.hidden);
    sheet.style.setProperty("--hud-sheet-width", p?.width ? p.width + "%" : "");
    sheet.style.setProperty("--hud-sheet-height", p?.height ? p.height + "dvh" : "");
    sheet.classList.toggle("hud-width", !!p?.width);
    sheet.classList.toggle("hud-height", !!p?.height);
  }

  function apply() {
    for (const [id, node] of Object.entries(nodes)) {
      const p = (draft || saved).desktop[id];
      node.classList.toggle("hud-custom", !!p && ["scale", "width", "height", "x", "y"].some(key => p[key] != null));
      node.classList.toggle("hud-disabled", !!p?.hidden);
      node.classList.toggle("hud-tinted", p?.opacity != null);
      node.classList.toggle("hud-selected", !!draft && !mobile.matches && id === selected());
      const set = (key, value) => node.style.setProperty("--hud-" + key, value);
      set("zoom", (p?.scale ?? 100) / 100);
      set("opacity", p?.opacity == null ? "" : p.opacity / 100);
      set("bottom", (panels[id].bottom ?? 28) + "px");
      set("width", p?.width ? p.width + "px" : "");
      set("height", p?.height ? p.height / 100 : "");
      set("x", (p?.x ?? panels[id].x) / 100);
      set("y", (p?.y ?? panels[id].y) / 100);
    }
    applySheet();
    placeHandles();
  }

  function update(input) {
    const n = input.valueAsNumber;
    input.style.setProperty("--fill", (n - input.min) / Math.max(1, input.max - input.min) * 100 + "%");
    input.nextElementSibling.textContent = n + input.dataset.unit;
    input.setAttribute("aria-valuetext", n + input.dataset.unit);
  }

  function choose(id, preview = true) {
    picker.value = id;
    visible.checked = !active()[id]?.hidden;
    snap.parentElement.hidden = mobile.matches || id === "cam";
    visible.closest(".hud-editor__toggles").hidden = id === "cam";
    snap.checked = draft.snap;
    if (mobile.matches && preview) showSheet(true, id);
    apply();
    const node = nodes[id];
    const options = fields(mobile.matches ? null : id);
    controls.innerHTML = options.map(([key, label, min, max, initial, unit = "%"]) => {
      if (mobile.matches && key === "width") {
        min = clamp(Math.ceil(310 / innerWidth * 100), min, 100);
        initial = Math.round(100 * sheet.offsetWidth / innerWidth);
      }
      if (mobile.matches && key === "height") {
        min = Math.max(min, Math.ceil(150 / innerHeight * 100));
        max = clamp(Math.floor(100 * (innerHeight - editor.offsetTop) / innerHeight), min, max);
        initial = Math.round(100 * sheet.offsetHeight / innerHeight);
      }
      if (!mobile.matches && key === "width" && node.offsetWidth && !folded(node))
        initial = node.offsetWidth;
      if (!mobile.matches && key === "height" && node.offsetHeight && !folded(node))
        initial = Math.round(100 * node.getBoundingClientRect().height / Math.max(1, innerHeight - 100));
      const value = active()[id]?.[key] ?? initial;
      return `<label class="slider"><span>${label}</span><input type="range" name="${key}" aria-label="${label}"
        min="${min}" max="${max}" value="${value}" data-unit="${unit}"><b></b></label>`;
    }).join("");
    controls.querySelectorAll("input").forEach(update);
    hint.textContent = !visible.checked ? "Turn on Visible to show this panel." :
      mobile.matches ? "Drag the top corners or adjust the sliders." :
      id === "cam" ? "Drag a panel to move it, or use the sliders." :
      folded(node) ? "Width and height apply when expanded." :
      node.offsetHeight ? "Drag to move. Pull a corner to resize." : "This panel appears when race data is available.";
  }

  function open() {
    if (draft) return;
    draft = JSON.parse(JSON.stringify(saved));
    previousSheet = { tab, open: sheet.classList.contains("is-open"), mobile: mobile.matches };
    const items = mobile.matches ? Object.entries(tabs).filter(([id]) => !sheet.querySelector(`[data-tab="${id}"]`).hidden)
      : Object.entries(panels).map(([id, p]) => [id, p.name]);
    picker.replaceChildren(...items.map(([id, name]) => new Option(name, id)));
    root.classList.add("hud-editing");
    for (const node of [root, sheet, ...Object.values(nodes)]) observer.observe(node);
    editor.hidden = false;
    button.setAttribute("aria-expanded", "true");
    choose(mobile.matches ? tab : "tower");
    picker.focus();
  }

  function close() {
    if (!draft) return;
    drag = draft = null;
    observer.disconnect();
    root.classList.remove("hud-editing", "hud-snapping");
    editor.hidden = true;
    button.setAttribute("aria-expanded", "false");
    apply();
    if (previousSheet.mobile) showSheet(previousSheet.open, previousSheet.tab);
    (mobile.matches ? root.querySelector("[data-view]") : button).focus();
  }

  visible.onchange = () => {
    (active()[selected()] ??= {}).hidden = !visible.checked;
    choose(selected());
  };
  snap.onchange = () => { draft.snap = snap.checked; };
  controls.addEventListener("input", e => {
    const input = e.target;
    (active()[selected()] ??= {})[input.name] = input.valueAsNumber;
    update(input);
    apply();
  });
  picker.onchange = () => choose(selected());
  editor.querySelector("[data-default]").onclick = () => {
    delete active()[selected()];
    choose(selected());
  };
  editor.querySelector("[data-reset]").onclick = () => {
    draft[mode()] = {};
    if (!mobile.matches) draft.snap = true;
    choose(selected());
  };
  editor.querySelector("[data-cancel]").onclick = close;
  editor.querySelector("[data-save]").onclick = () => {
    saved = draft;
    persist();
    close();
  };
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(saved)); }
    catch { toast("Storage unavailable. Changes only last for this visit.", true); }
  }

  function start(e) {
    if (!draft || !e.isPrimary || e.button !== 0) return;
    const corner = e.target.dataset.corner;
    if (mobile.matches && !corner) return;
    const id = corner ? selected() : Object.keys(nodes).find(key => nodes[key].contains(e.target));
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    if (selected() !== id) choose(id);
    const node = mobile.matches ? sheet : nodes[id];
    const panel = folded(node) ? {} : panels[id];
    drag = {
      id, panel, corner, pointer: e.pointerId, x: e.clientX, y: e.clientY,
      rect: node.getBoundingClientRect(), scale: (active()[id]?.scale ?? 100) / 100,
    };
    root.setPointerCapture(e.pointerId);
  }

  function move(e) {
    if (!drag || drag.pointer !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    const grid = drag.id !== "cam" && !drag.corner && draft.snap && !e.shiftKey;
    root.classList.toggle("hud-snapping", grid);
    let changes;
    if (mobile.matches) {
      // Mobile sheets stay centered on the bottom edge.
      const w = drag.rect.width + (drag.corner === "nw" ? -2 : 2) * dx;
      changes = { width: 100 * w / innerWidth, height: 100 * (drag.rect.height - dy) / innerHeight };
    } else {
      changes = dragPanel(drag, dx, dy, grid, { width: innerWidth, height: innerHeight });
    }
    const p = active()[drag.id] ??= {};
    for (const [key, n] of Object.entries(changes)) {
      const input = controls.querySelector(`[name="${key}"]`);
      p[key] = clamp(n, +input.min, +input.max);
      input.value = p[key];
      update(input);
    }
    apply();
  }

  function end(e) {
    if (drag?.pointer !== e.pointerId) return;
    drag = null;
    root.classList.remove("hud-snapping");
  }
  root.addEventListener("pointerdown", start, true);
  root.addEventListener("pointermove", move);
  root.addEventListener("lostpointercapture", end);
  mobile.addEventListener("change", close);
  apply();
  return {
    open, cancel: close, editing: () => !!draft,
    carVisible: () => !(mobile.matches ? saved.mobile.car : saved.desktop.card)?.hidden,
    setCarVisible(visible) {
      const id = mobile.matches ? "car" : "card";
      (saved[mode()][id] ??= {}).hidden = !visible;
      if (!visible && mobile.matches && tab === "car") showSheet(false, "standings");
      apply();
      persist();
    },
    reset() {
      saved[mode()] = {};
      if (!mobile.matches) saved.snap = true;
      apply();
      persist();
    },
    revealCar() {
      if (draft) close();
      const panel = mobile.matches ? saved.mobile.car : saved.desktop.card;
      if (panel) delete panel.hidden;
      apply();
    },
    revealMobileTiming() {
      if (draft) close();
      // Session-only recovery. Leave the stored custom layout intact.
      for (const id of ["standings", "car"]) if (saved.mobile[id]) delete saved.mobile[id].hidden;
      apply();
    },
    availableTab(id) {
      if (draft || !saved.mobile[id]?.hidden) return id;
      return tabButtons.find(b => !b.hidden && !saved.mobile[b.dataset.tab]?.hidden)?.dataset.tab ?? id;
    },
    setTab(id) {
      if (tab === id) return;
      tab = id;
      applySheet();
      if (draft && mobile.matches && selected() !== id) choose(id, false);
    },
    dispose() {
      mobile.removeEventListener("change", close);
      observer.disconnect();
      editor.remove();
      handles.remove();
    },
  };
}
