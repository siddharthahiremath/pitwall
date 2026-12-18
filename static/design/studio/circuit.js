// Orthographic projection of the Classic fixture. Cache the model separately
// from its HTML markers so only transforms change during the race.
function project(x, y) {
  return [x + 86 - (y - 420) * 0.32, (420 - y) * 0.66 - (x + 86) * 0.085];
}

function terrain(track) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  canvas.width = 4000;
  canvas.height = 2300;
  ctx.translate(2000, 1150);
  ctx.scale(2, 2);
  let seed = 52;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const points = track.centerline.map((p) => project(...p));
  function road(path, width, color, dash = []) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.stroke(path);
  }
  function line(ps, loop = false) {
    const path = new Path2D();
    ps.forEach(([x, y]) => path.lineTo(x, y));
    if (loop) path.closePath();
    return path;
  }
  const loop = line(points, true);
  const pit = line(track.pit.path.map((p) => project(...p)));
  function fill(p, color) {
    ctx.fillStyle = color;
    ctx.fill(line(p, true));
  }
  // Stepped plinth, painted concrete runoffs, kerbs and rubber.
  ctx.save();
  ctx.translate(7, 16);
  ctx.shadowBlur = 44;
  ctx.shadowColor = '#292f3c60';
  ctx.shadowOffsetY = 18;
  road(loop, 69, '#bcc0c4');
  ctx.restore();
  ctx.lineJoin = 'round';
  for (let i = 13; i >= 0; i--) {
    ctx.save();
    ctx.translate(i * 0.36, i);
    road(loop, 70, i ? '#b6babd' : '#fcfcfc');
    ctx.restore();
  }
  road(loop, 60, '#dee0e1');
  road(loop, 56, '#f5f6f7');
  road(loop, 50, '#d4d7d9', [2, 4]);
  road(loop, 43, '#fefefe');
  road(pit, 22, '#fff');
  road(pit, 16, '#8e9196');
  road(pit, 1, '#fff', [9, 7]);
  for (let i = 0; i < points.length - 7; i += 6) {
    if (Math.abs(track.curvature[i]) > 0.003) {
      road(line(points.slice(i, i + 7)), 39, '#ef5045', [8, 7]);
    }
  }
  road(loop, 30, '#323438');
  road(loop, 26, '#66696d');
  road(loop, 24, '#44464b');
  road(loop, 16, '#3c3e42');
  road(loop, 1.5, '#ffffff80', [10, 12]);
  ctx.save();
  ctx.translate(...points[0]);
  ctx.rotate(-0.085);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 8; j++) {
      ctx.fillStyle = (i + j) % 2 ? 'white' : '#181820';
      ctx.fillRect(i * 4, j * 4 - 16, 4, 4);
    }
  ctx.restore();

  // The pit complex and stands are little architectural models.
  function stand(x, y, length, depth, height, steps) {
    const p = (u, v, h = 0) => {
      const [a, b] = project(x + u, y + v);
      return [a, b - h];
    };
    ctx.save();
    ctx.shadowBlur = 28;
    ctx.shadowOffsetX = 14;
    ctx.shadowOffsetY = 15;
    ctx.shadowColor = '#282e394f';
    fill([p(0, 0), p(length, 0), p(length, depth), p(0, depth)], '#afb4b8');
    ctx.restore();
    fill([p(0, 0), p(length, 0), p(length, 0, height), p(0, 0, height)], '#858991');
    fill([p(length, 0), p(length, depth), p(length, depth, height), p(length, 0, height)], '#aeb3b8');
    for (let i = 4; i < length - 6; i += 13) {
      fill([p(i, 0, 2), p(i + 9, 0, 2), p(i + 9, 0, height - 3), p(i, 0, height - 3)], '#555960');
    }
    fill(
      [p(-3, -3, height), p(length + 3, -3, height), p(length + 3, depth, height), p(-3, depth, height)],
      '#fff',
    );
    if (steps) {
      for (let i = 0; i < depth; i += 5) road(line([p(0, i, height), p(length, i, height)]), 2, '#babec1');
    }
    for (let i = 6; i < length; i += 24)
      road(line([p(i, 0, height), p(i, depth, height)]), 2, steps ? '#fff' : '#d9dbde');
  }
  stand(-286, -124, 198, 32, 21, false);
  stand(-78, -124, 166, 32, 21, false);
  stand(-230, 54, 202, 44, 14, true);
  stand(-20, 54, 125, 44, 14, true);
  stand(-220, 934, 245, 38, 16, true);
  stand(33, 934, 130, 38, 16, true);
  stand(106, 712, 94, 34, 19, false);

  // A monochrome miniature forest around the racing line.
  const trees = [];
  for (const [x, y, n, spread] of [
    [-460, 170, 52, 142],
    [-626, 490, 45, 120],
    [-355, 692, 31, 82],
    [415, 400, 45, 115],
    [596, 545, 38, 126],
    [322, 147, 18, 80],
    [85, 595, 12, 55],
    [-140, 355, 24, 90],
    [-451, -76, 12, 40],
    [640, 294, 9, 55],
    [321, 937, 15, 70],
  ]) {
    for (let i = 0; i < n; i++) {
      const [a, b] = project(x + (rand() - 0.5) * spread * 2, y + (rand() - 0.5) * spread * 2);
      if (points.some(([u, v]) => Math.hypot(a - u, b - v) < 65)) continue;
      trees.push([a, b, 6 + rand() * 10]);
    }
  }
  trees.sort((a, b) => a[1] - b[1]);
  for (const [x, y, r] of trees) {
    ctx.fillStyle = '#656d751f';
    ctx.beginPath();
    ctx.ellipse(x + r * 0.8, y + 2, r * 1.7, r * 0.64, 0.34, 0, Math.PI * 2);
    ctx.fill();
    const tip = [x, y - 2.7 * r],
      left = [x - r, y - 4],
      right = [x + r, y - 4],
      base = [x - 0.15 * r, y + 2];
    fill([tip, left, base], '#fff');
    fill([tip, base, right], '#bfc5c9');
    fill([tip, [x + r * 0.66, y], right], '#a6adb4');
  }
  return canvas;
}

export function circuit(el, track, cars, pick) {
  const model = document.createElement('div');
  model.className = 'model';
  model.append(terrain(track));
  el.append(model);
  const pins = new Map();
  for (const car of cars) {
    const pin = document.createElement('button');
    pin.style.setProperty('--team', car.color);
    pin.setAttribute('aria-label', 'Follow ' + car.name);
    pin.className = 'pin';
    pin.addEventListener('click', () => pick(car.id));
    pin.innerHTML = `<b></b><span>${car.name}</span>`;
    pins.set(car.id, pin);
    model.append(pin);
  }
  let scale = 1,
    zoom = 1,
    x = 0,
    y = 0,
    drag;
  function layout() {
    const w = el.clientWidth,
      h = el.clientHeight;
    if (!w || !h) return;
    scale = Math.min(w / 1710, (h - (w < 640 ? 137 : 163)) / 785);
    const bound = (v, n) => Math.max(-n, Math.min(n, v));
    x = bound(x, (zoom - 1) * w * 0.5);
    y = bound(y, (zoom - 1) * h * 0.5);
    model.style.transform = `translate(${x}px,${y}px) scale(${scale * zoom})`;
    model.style.setProperty('--inverse', (w < 640 ? 0.74 : 1) / scale / zoom);
    el.classList.toggle('zoomed', zoom > 1);
  }
  new ResizeObserver(layout).observe(el);
  function magnify(factor) {
    zoom = Math.min(3, Math.max(1, zoom * factor));
    layout();
  }
  el.addEventListener('pointerdown', (e) => {
    if (zoom === 1 || e.target.closest('button')) return;
    drag = [e.clientX - x, e.clientY - y];
    el.setPointerCapture(e.pointerId);
    model.classList.add('drag');
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    x = e.clientX - drag[0];
    y = e.clientY - drag[1];
    layout();
  });
  el.addEventListener('lostpointercapture', () => {
    drag = null;
    model.classList.remove('drag');
  });
  return {
    magnify,
    draw(cars, selected) {
      // Separate the two front markers just enough to select either car.
      const [first, second] = cars.slice(0, 2).map((c) => project(c.x, c.y));
      const dx = first[0] - second[0],
        dy = first[1] - second[1];
      const separation = Math.hypot(dx, dy) || 1;
      const offset = Math.max(0, (34 / (scale * zoom) - separation) / 2) / separation;
      for (const c of cars) {
        const pin = pins.get(c.id);
        let [a, b] = project(c.x, c.y);
        if (c.pos <= 2) {
          const shift = c.pos === 1 ? offset : -offset;
          a += dx * shift;
          b += dy * shift;
        }
        pin.style.transform = `translate(${a}px,${b}px) scale(var(--inverse))`;
        const active = c.id === selected;
        if (pin.classList.contains('picked') !== active) pin.classList.toggle('picked', active);
        pin.classList.toggle('under', b < -165);
        if (pin.firstChild.textContent != c.pos) pin.firstChild.textContent = c.pos;
      }
    },
  };
}
