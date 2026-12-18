// Keep the native range's pointer capture, keyboard focus and accessible value.
// The thumb tracks the gesture freely even when the underlying setup uses whole levels.
export function bindSliders(root, onChange) {
  for (const input of root.querySelectorAll('.slider input')) {
    const output = input.nextElementSibling;
    const max = Number(input.max);
    input.step = 'any';
    const track = document.createElement('span');
    track.className = 'scale';
    input.before(track);
    track.append(input);
    const draw = () => {
      const value = input.valueAsNumber;
      track.style.setProperty('--fraction', value / max);
      output.textContent = Math.round(value);
      input.setAttribute('aria-valuetext', Math.round(value) + ' of ' + max);
    };
    draw();
    let last = Math.round(input.valueAsNumber);
    input.oninput = () => {
      draw();
      const value = Math.round(input.valueAsNumber);
      if (last !== value) {
        last = value;
        onChange(input, value);
      }
    };
    input.onchange = () => {
      input.value = Math.round(input.valueAsNumber);
      input.oninput();
    };
    input.onkeydown = (e) => {
      const jump = Math.max(2, max / 10);
      const delta = {
        ArrowLeft: -1,
        ArrowDown: -1,
        ArrowRight: 1,
        ArrowUp: 1,
        PageUp: jump,
        PageDown: -jump,
      }[e.key];
      if (delta == null) return;
      e.preventDefault();
      input.value = Math.round(input.valueAsNumber) + delta;
      input.oninput();
    };
  }
}

export function watchMode(screen, refreshControls) {
  const body = document.body;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let timer;
  const active = () => body.classList.contains('focus');
  function wake() {
    clearTimeout(timer);
    screen.classList.remove('quiet-view');
    if (!active() || reduced.matches) return;
    timer = setTimeout(() => {
      if (
        !screen.matches('.broadcast:not(.paused)') ||
        document.querySelector('dialog[open]') ||
        screen.querySelector(':focus-visible,.dock:hover,.arrows:hover,.sessions:not([hidden])')
      )
        return;
      screen.classList.add('quiet-view');
    }, 3200);
  }
  function set(expanded) {
    body.classList.toggle('focus', expanded);
    wake();
    refreshControls();
    if (!expanded && document.fullscreenElement === document.documentElement)
      document.exitFullscreen().catch(() => {});
  }
  function enter() {
    set(true);
    // Browser fullscreen requires a user gesture. Deep links and unsupported
    // browsers keep the edge-to-edge viewport layout instead.
    if (document.fullscreenEnabled && !document.fullscreenElement) {
      body.classList.remove('window-only');
      document.documentElement.requestFullscreen().catch(() => {
        body.classList.add('window-only');
        refreshControls();
      });
    }
  }
  function exit() {
    set(false);
    screen.querySelector('[data-action=expand]').focus({ preventScroll: true });
  }
  function toggle() {
    if (
      active() &&
      (document.fullscreenElement || !document.fullscreenEnabled || body.classList.contains('window-only'))
    )
      exit();
    else enter();
  }
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && active()) exit();
    else refreshControls();
  });
  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[href="#race"]');
    if (!link || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (!link.closest('nav')) enter();
    else if (location.hash === '#race') set(true);
  });
  for (const event of ['pointermove', 'pointerdown', 'focusin', 'keydown', 'click'])
    screen.addEventListener(event, wake);
  screen.querySelector('#stage').addEventListener('dblclick', (e) => {
    if (e.target.id === 'world3d') toggle();
  });
  reduced.addEventListener('change', wake);
  document.querySelector('dialog').addEventListener('close', wake);
  return { active, set, toggle, exit, wake };
}
