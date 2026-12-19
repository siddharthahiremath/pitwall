// Follow the midpoint of two recorded cars, looking along the Classic centreline.
export function sprintView(canvas, track) {
  const ctx = canvas.getContext('2d');
  const road = new Path2D();
  const n = track.centerline.length;
  for (let i = -30; i <= 190; i++) road.lineTo(...track.centerline[(i + n) % n]);
  const paint = (width, color, dash = []) => {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.setLineDash(dash);
    ctx.stroke(road);
  };
  const box = (x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  function circuit() {
    ctx.lineJoin = 'round';
    paint(44, '#a2acac');
    paint(43.4, '#e8ece9');
    paint(41, '#d4ddda');
    paint(26, '#c2d0cc');
    paint(20, '#f8f8f5');
    paint(18, '#ea472e', [3, 3]);
    paint(15, '#44484c');
    paint(13.8, '#4c5054');
    paint(8, '#464a4e');
    paint(5.2, '#4c5054');
    paint(0.12, '#fff7', [2, 8]);
    ctx.setLineDash([]);
    for (let i = 0; i <= 150; i += 5) {
      ctx.save();
      ctx.translate(...track.centerline[i]);
      ctx.rotate(track.heading[i]);
      for (const sign of [-1, 1]) {
        box(-4, 20 * sign, 8, 0.5, '#aebdb8');
        box(-4, 20 * sign, 5, 0.5, '#fff');
      }
      if (i === 150) {
        for (let j = 0; j < 24; j++)
          for (let k = 0; k < 3; k++)
            box(k * 0.625, j * 0.625 - 7.5, 0.64, 0.64, (j + k) % 2 ? 'white' : '#17191b');
      } else if (i % 25 === 0) {
        ctx.scale(1, -1);
        ctx.font = 'bold 1.6px Geist';
        ctx.fillStyle = '#596961';
        ctx.textAlign = 'center';
        ctx.fillText((150 - i) * 4 + ' m', 0, -12);
      }
      ctx.restore();
    }
  }
  function car([x, y, heading], color) {
    ctx.save();
    ctx.translate(x / 100, y / 100);
    ctx.rotate(heading / 1000);
    ctx.shadowColor = '#0005';
    ctx.shadowOffsetY = 2;
    ctx.shadowBlur = 3;
    box(-2.35, -0.36, 4.97, 0.72, '#141416');
    for (const axle of [-1.65, 1.65]) {
      box(axle - 0.1, -1, 0.2, 2, '#111');
      for (const y of [-1, 0.58]) {
        box(axle - 0.41, y, 0.82, 0.42, '#0a0a0b');
        box(axle - 0.25, y + 0.07, 0.45, 0.06, '#888');
      }
    }
    box(-2.58, -0.77, 0.48, 1.54, color);
    box(2.2, -1, 0.44, 2, color);
    ctx.shadowColor = 'transparent';
    for (const sign of [-1, 1]) {
      ctx.save();
      ctx.scale(1, sign);
      ctx.beginPath();
      ctx.moveTo(-2.12, 0);
      ctx.lineTo(-2.12, 0.29);
      ctx.bezierCurveTo(-0.8, 0.29, -1, 0.85, 0.62, 0.79);
      ctx.lineTo(0.84, 0.41);
      ctx.lineTo(2.46, 0.11);
      ctx.lineTo(2.46, -0.03);
      ctx.fillStyle = color;
      ctx.fill();
      box(-0.7, 0.48, 1.2, 0.12, '#fff9');
      box(2.2, 0.9, 0.42, 0.12, '#101011');
      ctx.restore();
    }
    box(-2.52, -0.67, 0.11, 1.34, '#fff9');
    box(-1.88, -0.08, 1.68, 0.16, '#fff');
    ctx.beginPath();
    ctx.ellipse(0.23, 0, 0.49, 0.34, 0, 0, 2 * Math.PI);
    ctx.fillStyle = '#141416';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0.12, 0, 0.2, 0, 2 * Math.PI);
    ctx.fillStyle = '#ffdf53';
    ctx.fill();
    ctx.restore();
  }
  return (frames, seconds) => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const ratio = Math.min(devicePixelRatio, 2);
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    const index = Math.min(seconds * 10, frames.length - 1);
    const a = frames[Math.floor(index)],
      b = frames[Math.ceil(index)];
    const [you, rival] = a.map((row, i) => row.map((v, j) => v + (b[i][j] - v) * (index % 1)));
    const mid = (you[3] + rival[3]) / 2 / track.spacing;
    const k = Math.floor(mid);
    const heading = track.heading[k] + (track.heading[k + 1] - track.heading[k]) * (mid - k);
    const zoom = Math.min(w / Math.max(39, Math.abs(you[3] - rival[3]) + 18), h / 30);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    box(0, 0, w, h, '#e8ece9');
    ctx.translate(w / 2, h / 2);
    ctx.scale(zoom, -zoom);
    ctx.rotate(-heading);
    ctx.translate(-(you[0] + rival[0]) / 200, -(you[1] + rival[1]) / 200);
    circuit();
    car(rival, '#3888ff');
    car(you, '#ff3917');
    // Labels always sit on opposite sides, even during a wheel-to-wheel pass.
    const matrix = ctx.getTransform();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.font = '600 14px Geist, sans-serif';
    ctx.textAlign = 'center';
    for (const [c, label, sign] of [
      [you, 'You', 1],
      [rival, 'Rival', -1],
    ]) {
      const pt = matrix.transformPoint({ x: c[0] / 100, y: c[1] / 100 });
      const x = pt.x / ratio,
        y = pt.y / ratio;
      const offset = Math.max(30, zoom * 2.5);
      box(x - 0.75, y + sign * zoom * 1.2, 1.5, sign * (offset - zoom * 1.2), '#fff');
      box(x - 25, y + sign * offset - 12, 50, 24, 'white');
      ctx.fillStyle = '#101011';
      ctx.fillText(label, x, y + sign * offset + 5);
    }
    return you;
  };
}
