// Run with a local Pitwall server on port 4173, Chrome and playwright-core.
// Bake glyph density and livery into nova.dat so visitors don't need WebGL on the landing page.
const path = require('node:path');
const output = path.resolve(__dirname, '../static/design/studio/nova.dat');
const { chromium } = require('playwright-core');
const fs = require('fs');
const zlib = require('zlib');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.log(e));
    await page.goto('http://localhost:4173/design/studio/#schedule');
    const data = await page.evaluate(async () => {
      const { novaStatic } = await import('/js/three/nova.js');
      const parts = await novaStatic();
      const T = await import('three');
      const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
      const W = 200,
        H = 106;
      renderer.setSize(W * 3, H * 3);
      const scene = new T.Scene();
      const light = new T.DirectionalLight(0xffffff, 2.5);
      light.position.set(2, 7, -3);
      scene.add(light, new T.HemisphereLight(0xffffff, 0x333333, 1.1));
      const rim = new T.DirectionalLight(0xffffff, 1.9);
      rim.position.set(-4, 2, 4);
      scene.add(rim);
      for (const { g, name } of parts) {
        const red = /F1_Livery|F1_Accent|F1_Paint|HLM_Livery/.test(name);
        const color = red
          ? 0xff2410
          : /White|TyreStripe|Titanium|Gold|Mirror/.test(name)
            ? 0xdadada
            : /Rubber|Carbon/.test(name)
              ? 0x555555
              : 0x848484;
        const mat = new T.MeshPhongMaterial({ color, specular: 0x888888, shininess: 11, side: T.DoubleSide });
        scene.add(new T.Mesh(g, mat));
      }
      const cam = new T.PerspectiveCamera(23, W / (H * 1.12), 0.1, 100);
      const canvas = document.createElement('canvas');
      canvas.width = W * 3;
      canvas.height = H * 3;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const frames = [];
      const angles = 576;
      const elev = 0.45,
        radius = 10.2;
      for (let i = 0; i < angles; i++) {
        const yaw = 0.94 + (i * 2 * Math.PI) / angles;
        // Shift the composition up as the nose turns toward the viewer.
        const shift = 8 * Math.max(0, Math.cos(yaw)) ** 2;
        cam.setViewOffset(W, H, 0, shift, W, H);
        cam.aspect = W / (H * 1.12);
        cam.updateProjectionMatrix();
        cam.position.set(
          radius * Math.cos(yaw) * Math.cos(elev),
          radius * Math.sin(elev) + 0.47,
          -radius * Math.sin(yaw) * Math.cos(elev),
        );
        cam.lookAt(-0.13, 0.41, 0);
        cam.updateMatrixWorld();
        renderer.render(scene, cam);
        ctx.clearRect(0, 0, W * 3, H * 3);
        ctx.drawImage(renderer.domElement, 0, 0);
        const pixels = ctx.getImageData(0, 0, W * 3, H * 3).data;
        let frame = '';
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            let intensity = 0,
              alpha = 0,
              accent = 0;
            for (let a = 0; a < 3; a++)
              for (let b = 0; b < 3; b++) {
                const k = ((y * 3 + a) * W * 3 + x * 3 + b) * 4;
                const [r, g, blue, v] = pixels.subarray(k, k + 4);
                const red = r > g + 40;
                const tone = red ? r * 0.38 + g * 0.62 : g;
                intensity += ((255 - Math.min(230, tone * 0.95)) * v) / 255;
                alpha += v;
                if (red) accent += v;
              }
            const index = alpha === 0 ? 0 : Math.max(1, Math.round((intensity / 2295) * 24));
            frame += String.fromCharCode(32 + index + (accent > alpha * 0.55 ? 32 : 0));
          }
        frames.push(frame);
      }
      return frames;
    });
    for (const [index, frame] of data.entries()) {
      if (frame.length !== 200 * 106 || /[^ ]/.test(frame.slice(0, 400) + frame.slice(-400))) {
        throw Error('Check framing at angle ' + index);
      }
    }
    fs.writeFileSync(output, zlib.gzipSync(data.join(''), { level: 9 }));
    console.log(data.length, 'views saved to', output);
  } finally {
    await browser.close();
  }
})();
