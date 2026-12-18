// Each sample from bake_nova.cjs encodes density in five bits and livery in the next bit.
const cols = 200,
  rows = 106,
  cells = cols * rows;
const ramp = '  .,:;=-+x*~7o0OXSZ8%#&@@';
const turnMs = 24_000;

// Typeset once per size. Each frame only copies the glyphs needed for that angle.
function makeGlyphs(size) {
  const atlas = document.createElement('canvas');
  atlas.width = size * 64;
  atlas.height = size * 2;
  const ctx = atlas.getContext('2d');
  ctx.font = '500 ' + size * 1.46 + 'px Plex';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 64; i++) {
    const tone = i % 32;
    if (!ramp[tone]) continue;
    ctx.fillStyle = i >= 32 ? '#f5300d' : '#030405';
    ctx.globalAlpha = Math.min(1, 0.47 + tone * 0.063);
    ctx.fillText(ramp[tone], (i + 0.5) * size, size);
  }
  return atlas;
}

let animation;
function frames() {
  return (animation ??= loadFrames().catch((error) => {
    animation = undefined;
    throw error;
  }));
}
async function loadFrames() {
  const response = await fetch(new URL('./nova.dat', import.meta.url));
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
  const [buffer] = await Promise.all([
    new Response(stream).arrayBuffer(),
    document.fonts.load('500 12px Plex'),
  ]);
  const data = new Uint8Array(buffer);
  const count = data.length / cells;
  if (!Number.isInteger(count) || !count) throw Error('Incomplete NOVA animation');
  return { data, count };
}
function draw(canvas, data, frame, atlas, size) {
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  let offset = frame * cells;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const glyph = data[offset++] - 32;
      if (glyph < 2) continue;
      context.drawImage(atlas, glyph * size, 0, size, size * 2, x * size, y * size, size, size * 2);
    }
  }
}

export async function sideView(canvas) {
  const { data, count } = await frames();
  const size = 4;
  canvas.width = cols * size;
  canvas.height = rows * size;
  draw(canvas, data, Math.round(count * 0.1), makeGlyphs(size), size);
}

export async function showroom() {
  const canvas = document.querySelector('#nova');
  const { data, count } = await frames();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let atlas, size, request, previous, drawn;
  let elapsed = 0,
    visible = false;
  function paint(frame) {
    if (frame === drawn) return;
    drawn = frame;
    draw(canvas, data, frame, atlas, size);
  }
  function tick(now) {
    if (previous != null) elapsed = (elapsed + now - previous) % turnMs;
    previous = now;
    paint(Math.floor((elapsed * count) / turnMs));
    request = requestAnimationFrame(tick);
  }
  function update() {
    cancelAnimationFrame(request);
    previous = null;
    if (!visible || document.hidden || !atlas) return;
    if (reduced.matches) paint(0);
    else request = requestAnimationFrame(tick);
  }
  new ResizeObserver(() => {
    if (!canvas.clientWidth) return;
    const unit = Math.min(14, Math.max(5, Math.ceil((canvas.clientWidth * devicePixelRatio) / cols)));
    if (unit === size) return;
    size = unit;
    canvas.width = cols * size;
    canvas.height = rows * size;
    atlas = makeGlyphs(size);
    drawn = undefined;
    update();
  }).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    update();
  }).observe(canvas);
  document.addEventListener('visibilitychange', update);
  reduced.addEventListener('change', update);
}
