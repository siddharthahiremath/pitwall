// Start the model and Draco decoder alongside the 3D view. The Vercel
// build bundles the Three add-ons, so preloading their source URLs wastes requests.
function preloadDependencies() {
  document.head.append(Object.assign(document.createElement("link"), {
    rel: "preload", as: "fetch", crossOrigin: "anonymous", href: "/assets/car_nova_l2.glb",
  }));
  if (!import.meta.resolve) return;
  const addon = path => import.meta.resolve("three/addons/" + path);
  if (window.WebAssembly) for (const file of ["draco_wasm_wrapper.js", "draco_decoder.wasm"]) {
    document.head.append(Object.assign(document.createElement("link"), {
      rel: "preload", as: "fetch", crossOrigin: "anonymous", href: addon("libs/draco/gltf/" + file),
    }));
  }
}

let p = null;
export function v3ready() {
  if (!p) {
    const gl = (() => { try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; } })();
    if (gl) { try { preloadDependencies(); } catch { /* Optional hints. The import handles fallbacks. */ } }
    p = gl ? import("./view3d.js").then(() => window.v3).catch((e) => { console.warn("3D view unavailable", e); return null; }) : Promise.resolve(null);
  }
  return p;
}
