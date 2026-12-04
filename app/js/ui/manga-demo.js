// Screenshot states for visual QA (`?demo=1&shot=<state>` before the hash; honoured only in the
// offline demo) and placeholder artwork painted on a canvas at runtime (gradients and shapes), so
// QA pages and galleries are not empty without an image provider. The self-test uses
// `tinyPicture` for its canvas-made assets. Importing does nothing.

/**
 * The `shot` URL parameter when the app runs as the offline demo, else ''.
 * @param {object} app
 * @returns {string}
 */
export function shotState(app) {
  if (!app || !app.flags || !app.flags.demo) return '';
  return new URLSearchParams(globalThis.location.search).get('shot') || '';
}

function rng(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PALETTES = [
  ['#0b1a2e', '#35537a', '#f2b880', '#1a1018'],
  ['#120b1f', '#5b2a6e', '#ff7a3d', '#0a0610'],
  ['#0d1f1a', '#2f6b5a', '#d8e6c2', '#071210'],
  ['#1c0f0a', '#7a3b1e', '#ffd27a', '#120806'],
  ['#0a0f1c', '#24365e', '#9ad0ff', '#05070d'],
  ['#1a1a1a', '#555555', '#eeeeee', '#0a0a0a']
];

/**
 * Paint a placeholder scene (sky gradient, moon or sun, layered hills or rooftops, a figure,
 * light rays) and return it as a data URL. Deterministic per seed.
 * @param {number} seed
 * @param {number} [w=768]
 * @param {number} [h=768]
 * @param {{ ink?: boolean, type?: string }} [opts] ink = black-and-white manga look
 * @returns {string}
 */
export function paintDemoArt(seed, w = 768, h = 768, { ink = false, type = 'image/jpeg' } = {}) {
  const r = rng(seed * 7919 + 13);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  const pal = ink ? PALETTES[5] : PALETTES[Math.floor(r() * (PALETTES.length - 1))];
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, pal[0]);
  sky.addColorStop(0.62, pal[1]);
  sky.addColorStop(1, pal[3]);
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  // Light source with a glow.
  const lx = w * (0.2 + r() * 0.6);
  const ly = h * (0.15 + r() * 0.25);
  const lr = Math.min(w, h) * (0.06 + r() * 0.06);
  const glow = g.createRadialGradient(lx, ly, lr * 0.4, lx, ly, lr * 6);
  glow.addColorStop(0, `${pal[2]}cc`);
  glow.addColorStop(1, `${pal[2]}00`);
  g.fillStyle = glow;
  g.fillRect(0, 0, w, h);
  g.fillStyle = pal[2];
  g.beginPath();
  g.arc(lx, ly, lr, 0, Math.PI * 2);
  g.fill();
  // Rays.
  g.globalAlpha = 0.07;
  for (let i = 0; i < 7; i++) {
    const a = r() * Math.PI * 2;
    g.beginPath();
    g.moveTo(lx, ly);
    g.lineTo(lx + Math.cos(a) * w * 1.5, ly + Math.sin(a) * h * 1.5);
    g.lineTo(lx + Math.cos(a + 0.08) * w * 1.5, ly + Math.sin(a + 0.08) * h * 1.5);
    g.fillStyle = pal[2];
    g.fill();
  }
  g.globalAlpha = 1;
  // Layered ground: hills or rooftops, darker toward the viewer.
  const city = r() > 0.5;
  for (let layer = 0; layer < 3; layer++) {
    const base = h * (0.55 + layer * 0.13);
    g.fillStyle = layer === 2 ? pal[3] : `${pal[3]}${['88', 'bb'][layer]}`;
    g.beginPath();
    g.moveTo(0, h);
    if (city) {
      let x = 0;
      while (x < w) {
        const bw = w * (0.05 + r() * 0.1);
        const bh = h * (0.05 + r() * 0.18) * (1 - layer * 0.2);
        g.lineTo(x, base - bh);
        g.lineTo(x + bw, base - bh);
        x += bw;
      }
      g.lineTo(w, base);
    } else {
      g.lineTo(0, base);
      for (let x = 0; x <= w; x += w / 8) g.quadraticCurveTo(x + w / 16, base - h * (0.04 + r() * 0.1), x + w / 8, base - r() * h * 0.03);
    }
    g.lineTo(w, h);
    g.closePath();
    g.fill();
  }
  // A figure in the foreground.
  const fx = w * (0.3 + r() * 0.4);
  const fy = h * 0.98;
  const fh = h * (0.32 + r() * 0.2);
  g.fillStyle = '#050505';
  g.beginPath();
  g.ellipse(fx, fy - fh * 0.86, fh * 0.09, fh * 0.11, 0, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.moveTo(fx - fh * 0.2, fy);
  g.quadraticCurveTo(fx - fh * 0.2, fy - fh * 0.7, fx, fy - fh * 0.74);
  g.quadraticCurveTo(fx + fh * 0.2, fy - fh * 0.7, fx + fh * 0.22, fy);
  g.closePath();
  g.fill();
  // Rim light on the figure.
  g.strokeStyle = `${pal[2]}aa`;
  g.lineWidth = Math.max(1.5, w / 300);
  g.beginPath();
  g.ellipse(fx, fy - fh * 0.86, fh * 0.09, fh * 0.11, 0, lx < fx ? Math.PI * 0.9 : -Math.PI * 0.4, lx < fx ? Math.PI * 1.6 : Math.PI * 0.1);
  g.stroke();
  if (ink) {
    // Screentone dots over the lower half.
    g.fillStyle = 'rgba(0,0,0,0.25)';
    for (let y = h * 0.5; y < h; y += 8) for (let x = (y / 8) % 2 ? 4 : 0; x < w; x += 8) g.fillRect(x, y, 2, 2);
  }
  return c.toDataURL(type, 0.86);
}

/**
 * A tiny canvas-made PNG (gradient and a disc) as a data URL; self-test pictures.
 * @param {number} [seed=1]
 * @param {number} [size=48]
 * @returns {string}
 */
export function tinyPicture(seed = 1, size = 48) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, `hsl(${(seed * 47) % 360} 70% 40%)`);
  grad.addColorStop(1, `hsl(${(seed * 47 + 120) % 360} 60% 15%)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  g.fillStyle = '#ffd27a';
  g.beginPath();
  g.arc(size * 0.65, size * 0.35, size * 0.18, 0, Math.PI * 2);
  g.fill();
  return c.toDataURL('image/png');
}
