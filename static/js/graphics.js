// Browser hardwareConcurrency exposes logical processors. Memory, when
// reported, is a coarse upper bound. Actual frame times still govern scene
// resolution independently of the game stream's network quality.
import { local } from "./store.js";

const KEY = "pw_gfx";
export const LEVELS = ["auto","low","medium","high"];
// How many of the display's frames the 3D scene draws. The processor's share of
// rendering is per frame, so this is what a fast display costs. See three/frame-pace.js.
export const PACES = ["smooth","balanced","saver"];
// What the scene is doing now, for the settings panel: display rate, and refreshes per drawn frame.
export const frame = { hz: 0, every: 1 };
export function hardwareLevel(cores, memory, handheld) {
  if (handheld || (cores > 0 && cores <= 4) || (memory > 0 && memory <= 4)) return "low";
  if (cores >= 12 && !(memory > 0 && memory < 8)) return "high";
  return "medium";
}
export const detected = hardwareLevel(globalThis.navigator?.hardwareConcurrency,
  globalThis.navigator?.deviceMemory,globalThis.matchMedia?.("(pointer: coarse)")?.matches);

const profiles = {
  low:    { shadows:false, shadowRes:1024, ao:false, bloom:false, resolution:0.8 },
  medium: { shadows:true,  shadowRes:1536, ao:false, bloom:true,  resolution:1 },
  high:   { shadows:true,  shadowRes:2048, ao:true,  bloom:true,  resolution:1 },
};

function settings(level, uhd=false) {
  const tier = level==="auto" ? detected : level;
  return { preset:"broadcast", level, tier, uhd, ...profiles[tier] };
}
function restore() {
  try {
    const saved=JSON.parse(local.get(KEY) || "{}");
    // Retain explicit lightweight choices on older phones. Deliberately
    // ignore old day, weather, shadow and forced resolution preferences.
    const level=LEVELS.includes(saved.level) ? saved.level :
      ["potato","low"].includes(saved.preset) ? "low" : "auto";
    return { ...settings(level,saved.level==="high" && saved.uhd===true),
      pace: PACES.includes(saved.pace) ? saved.pace : "balanced" };
  } catch { return { ...settings("auto"), pace: "balanced" }; }
}
export const prefs=restore();
export const sceneMode=()=>"broadcast";
const watchers=new Set();
export function onGraphics(fn) { watchers.add(fn); return ()=>watchers.delete(fn); }
export function setLevel(level,uhd=false) {
  if (!LEVELS.includes(level)) return;
  Object.assign(prefs,settings(level,level==="high" && uhd));
  save();
  for (const fn of watchers) fn();
}
export function setPace(pace) {
  if (!PACES.includes(pace) || pace === prefs.pace) return;
  prefs.pace = pace;
  save();
  for (const fn of watchers) fn();
}
// The default frame rate isn't written, so the stored choice stays as it was for most people.
function save() {
  local.set(KEY, JSON.stringify({ level: prefs.level, uhd: prefs.uhd, ...(prefs.pace !== "balanced" && { pace: prefs.pace }) }));
}

// Fit UHD within the device limits without stretching the circuit on phones
// or ultrawide displays. The stage is measured in CSS pixels, independent of DPR.
export function uhdSize(width, height, limit = 3840) {
  const landscape = width >= height;
  const scale = Math.min((landscape ? 3840 : 2160) / width,
    (landscape ? 2160 : 3840) / height, limit / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}
