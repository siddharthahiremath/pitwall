// Runs before the site's own scripts. Photo mode has to stop the race view, which redraws itself with
// requestAnimationFrame, so route those callbacks through a gate that can be closed.
(() => {
  const raf = window.requestAnimationFrame.bind(window), cancel = window.cancelAnimationFrame.bind(window);
  const held = new Map();   // id -> callback, while the gate is closed
  let closed = false;
  window.requestAnimationFrame = (callback) => {
    const id = raf((now) => { if (closed) held.set(id, callback); else callback(now); });
    return id;
  };
  window.cancelAnimationFrame = (id) => { held.delete(id); cancel(id); };
  window.pitwallMac = {
    raf,
    freeze() { closed = true; },
    thaw() {
      closed = false;
      const waiting = [...held.values()];
      held.clear();
      waiting.forEach((callback) => window.requestAnimationFrame(callback));
    },
  };
})();
