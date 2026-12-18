/**
 * Paints the orchard of the team setup window: sky, meadow, bark, every leaf, the apples and the
 * woven baskets. All of it is drawn in code once per window size (there are no picture files to
 * load or license); afterwards the browser only moves the finished layers around.
 */

export interface TreeGeometry {
  width: number;
  height: number;
  /** The box the leaves fill. */
  crown: { left: number; top: number; width: number; height: number };
  horizon: number;
  trunkX: number;
  trunkBase: number;
  trunkWidth: number;
  /** Where apples may hang. */
  canopy: { left: number; top: number; width: number; height: number };
}

/** Kept equal to the basket height in leaderboard-team-setup.css. */
export const basketHeight = (height: number) => Math.min(240, Math.max(168, height * 0.26));

export function treeGeometry(width: number, height: number): TreeGeometry {
  const narrow = width < 800;
  const bottom = Math.max(220, height - basketHeight(height) - Math.max(78, height * 0.095));
  const top = narrow ? 64 : 14;
  const crownHeight = bottom - top;
  const crownWidth = Math.min(width * (narrow ? 0.98 : 0.93), crownHeight * 2.75);
  const left = (width - crownWidth) / 2;
  const fruitTop = narrow ? 118 : 80;
  return {
    width,
    height,
    crown: { left, top, width: crownWidth, height: crownHeight },
    horizon: bottom - crownHeight * 0.1,
    trunkX: width / 2,
    trunkBase: bottom + Math.max(78, height * 0.095) + 34,
    trunkWidth: Math.min(150, Math.max(58, crownWidth * 0.085)),
    canopy: { left: left + crownWidth * 0.015, top: fruitTop, width: crownWidth * 0.97, height: bottom - fruitTop - 6 }
  };
}

/** How wide the treetop is at `t` (0 = top, 1 = bottom), as a share of its full width. */
export function crownShare(t: number): number {
  const u = Math.min(1, Math.abs((t - 0.63) / 0.7));
  return (1 - u ** 2.05) ** (1 / 2.05);
}

type Ctx = CanvasRenderingContext2D;

/** Always the same "random" numbers, so the tree doesn't change shape when the window is resized. */
function dice(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sized(canvas: HTMLCanvasElement, width: number, height: number): Ctx | null {
  // Sharp enough on a high-density screen without painting four times the pixels on a slow PC.
  const scale = Math.min(globalThis.devicePixelRatio || 1, 1.5);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  ctx?.setTransform(scale, 0, 0, scale, 0, 0);
  return ctx;
}

function offscreen(width: number, height: number): [HTMLCanvasElement, Ctx | null] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return [canvas, canvas.getContext('2d')];
}

function glow(ctx: Ctx, x: number, y: number, r: number, color: string, alpha: number) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${color},${alpha})`);
  g.addColorStop(0.5, `rgba(${color},${alpha * 0.4})`);
  g.addColorStop(1, `rgba(${color},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

// ===== Scene: everything that stands still =====

export function paintScene(canvas: HTMLCanvasElement, g: TreeGeometry) {
  const ctx = sized(canvas, g.width, g.height);
  if (!ctx) return;
  const rnd = dice(11);
  paintSky(ctx, g, rnd);
  paintHills(ctx, g, rnd);
  paintMeadow(ctx, g, rnd);
  paintTrunk(ctx, g, dice(5));
  paintGrass(ctx, g, dice(23), g.trunkBase - 14, g.trunkX - g.trunkWidth * 1.5, g.trunkX + g.trunkWidth * 1.5, 260);
}

function paintSky(ctx: Ctx, g: TreeGeometry, rnd: () => number) {
  const sky = ctx.createLinearGradient(0, 0, 0, g.horizon);
  sky.addColorStop(0, '#4d9fd8');
  sky.addColorStop(0.45, '#93cbea');
  sky.addColorStop(0.8, '#dbeef0');
  sky.addColorStop(1, '#fdf0cf');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, g.width, g.height);
  const sunX = g.width * 0.04;
  const sunY = g.height * 0.2;
  glow(ctx, sunX, sunY, g.width * 0.5, '255,236,170', 0.75);
  glow(ctx, sunX, sunY, g.height * 0.14, '255,255,240', 1);

  const clouds = [[0.94, 0.17, 1], [0.8, 0.07, 0.7], [0.2, 0.09, 0.65], [0.03, 0.44, 0.6], [0.985, 0.42, 0.65]];
  for (const [cx, cy, s] of clouds) {
    const size = g.height * 0.1 * s;
    for (let i = 0; i < 34; i++) {
      const along = rnd() * 2 - 1;
      const r = size * (0.35 + rnd() * 0.5) * (1 - Math.abs(along) * 0.45);
      const y = g.height * cy + size * (0.25 - rnd() * 0.75 * (1 - along * along));
      // Underside first in a cool grey, sunlit top after it.
      glow(ctx, g.width * cx + along * size * 1.9, y + r * 0.25, r, '196,214,230', 0.25);
      glow(ctx, g.width * cx + along * size * 1.9 - r * 0.15, y - r * 0.1, r, '255,255,255', 0.55);
    }
  }
}

function paintHills(ctx: Ctx, g: TreeGeometry, rnd: () => number) {
  const ridge = (base: number, size: number, waves: number, from: string, to: string) => {
    const a = rnd() * 9, b = rnd() * 9;
    ctx.beginPath();
    ctx.moveTo(0, g.height);
    for (let x = 0; x <= g.width + 6; x += 6) {
      const u = (x / g.width) * Math.PI * waves;
      ctx.lineTo(x, base - size * (0.5 + 0.32 * Math.sin(u + a) + 0.18 * Math.sin(u * 2.3 + b)));
    }
    ctx.lineTo(g.width, g.height);
    const fill = ctx.createLinearGradient(0, base - size, 0, base + size * 0.5);
    fill.addColorStop(0, from);
    fill.addColorStop(1, to);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  const unit = g.height * 0.1;
  ridge(g.horizon, unit * 1.7, 2.2, '#8fb4cf', '#c9dbdf');
  ridge(g.horizon, unit * 1.1, 3.1, '#7ea9a8', '#b9d0b8');
  ridge(g.horizon + 6, unit * 0.65, 2.6, '#86ad72', '#a9c47a');
  // A far-off line of trees.
  for (let x = -10; x < g.width + 10; x += 5 + rnd() * 9) {
    const r = 5 + rnd() * 9;
    const y = g.horizon + 4 - r * 0.5;
    const tree = ctx.createRadialGradient(x - r * 0.4, y - r * 0.5, 0, x, y, r);
    tree.addColorStop(0, '#8fb35e');
    tree.addColorStop(1, '#4d7a45');
    ctx.fillStyle = tree;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * (0.8 + rnd() * 0.4), 0, 0, 7);
    ctx.fill();
  }
}

function paintMeadow(ctx: Ctx, g: TreeGeometry, rnd: () => number) {
  const meadow = ctx.createLinearGradient(0, g.horizon, 0, g.height);
  meadow.addColorStop(0, '#b9cf6c');
  meadow.addColorStop(0.25, '#86b548');
  meadow.addColorStop(0.65, '#558f32');
  meadow.addColorStop(1, '#2f6423');
  ctx.fillStyle = meadow;
  ctx.fillRect(0, g.horizon + 3, g.width, g.height);
  paintGrass(ctx, g, rnd, g.horizon + 4, 0, g.width, Math.round((g.width * (g.height - g.horizon)) / 75));

  // The shade under the tree, with spots of sun that came through the leaves.
  ctx.save();
  ctx.translate(g.trunkX + g.crown.width * 0.05, g.trunkBase + 6);
  ctx.scale(1, 0.17);
  glow(ctx, 0, 0, g.crown.width * 0.5, '20,50,20', 0.75);
  for (let i = 0; i < 70; i++) {
    glow(ctx, (rnd() - 0.5) * g.crown.width * 0.75, (rnd() - 0.5) * g.crown.width * 0.5, 30 + rnd() * 50, '220,238,120', 0.16);
  }
  ctx.restore();

  for (let i = 0; i < g.width / 16; i++) {
    const depth = rnd() ** 0.7;
    const x = rnd() * g.width;
    const y = g.horizon + 14 + depth * (g.height - g.horizon - 20);
    const r = 1.2 + depth * 3.2;
    const petals = ['#ffffff', '#ffffff', '#fde68a', '#f9a8d4', '#c4b5fd'][Math.floor(rnd() * 5)];
    ctx.fillStyle = petals;
    for (let p = 0; p < 6; p++) {
      const a = (p / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.ellipse(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.6, r * 0.72, r * 0.45, a, 0, 7);
      ctx.fill();
    }
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.arc(x, y, r * 0.5, 0, 7);
    ctx.fill();
  }
}

function paintGrass(ctx: Ctx, g: TreeGeometry, rnd: () => number, top: number, from: number, to: number, count: number) {
  const span = g.height - g.horizon;
  const band = top > g.horizon + 5 ? 34 : g.height - top;
  const blades = Array.from({ length: count }, () => ({ x: from + rnd() * (to - from), y: top + rnd() ** 0.8 * band, c: rnd(), lean: rnd() - 0.4 }));
  blades.sort((a, b) => a.y - b.y);
  ctx.lineCap = 'round';
  for (const { x, y, c, lean } of blades) {
    const depth = Math.min(1, (y - g.horizon) / span);
    const length = 3 + depth * 20;
    ctx.strokeStyle = `hsla(${78 + c * 26},${48 + c * 14}%,${(50 - depth * 24) * (0.68 + c * 0.62)}%,${0.75 - depth * 0.1})`;
    ctx.lineWidth = 0.7 + depth * 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y + length * 0.4);
    ctx.quadraticCurveTo(x, y - length * 0.2, x + lean * length * 0.8, y - length * 0.6);
    ctx.stroke();
  }
}

// ===== Trunk and branches =====

interface Point { x: number; y: number }

function paintTrunk(ctx: Ctx, g: TreeGeometry, rnd: () => number) {
  const { trunkX: x, trunkBase: base, trunkWidth: w, crown } = g;
  const at = (u: number, v: number): Point => ({ x: crown.left + crown.width * u, y: crown.top + crown.height * v });
  const fork: Point = { x: x + w * 0.02, y: crown.top + crown.height + w * 0.3 };
  const [woodCanvas, wood] = offscreen(Math.ceil(g.width), Math.ceil(fork.y + 2));
  if (!wood) return;

  const branch = (from: Point, to: Point, w0: number, w1: number, depth: number) => {
    // Branches leave the trunk steeply before they spread out.
    const bend: Point = { x: from.x + (to.x - from.x) * (depth === 2 ? 0.12 : 0.35), y: from.y + (to.y - from.y) * 0.62 + (rnd() - 0.5) * 20 };
    limb(wood, rnd, from, bend, to, w0, w1);
    if (!depth) return;
    for (let i = 0; i < 3; i++) {
      const t = 0.45 + i * 0.22;
      const p = curve(from, bend, to, t);
      const reach = crown.height * (0.2 + rnd() * 0.14) * (depth === 2 ? 1 : 0.6);
      const angle = Math.atan2(to.y - from.y, to.x - from.x) + (i % 2 ? 0.75 : -0.75) * (0.7 + rnd() * 0.5);
      const width = w0 + (w1 - w0) * t;
      branch(p, { x: p.x + Math.cos(angle) * reach, y: p.y + Math.sin(angle) * reach }, width * 0.6, width * 0.14, depth - 1);
    }
  };
  const limbs: [number, number, number][] = [[0.14, 0.5, 0.44], [0.86, 0.48, 0.44], [0.3, 0.42, 0.5], [0.71, 0.4, 0.5], [0.5, 0.36, 0.55]];
  for (const [u, v, thick] of limbs) branch({ x: fork.x + (u - 0.5) * w * 0.4, y: fork.y }, at(u, v), w * thick, w * 0.08, 2);
  // The branches grow out of the trunk without a seam: their lower ends fade into its bark.
  const fade = wood.createLinearGradient(0, fork.y - w * 0.75, 0, fork.y - w * 0.05);
  fade.addColorStop(0, 'rgba(0,0,0,0)');
  fade.addColorStop(1, 'rgba(0,0,0,1)');
  wood.globalCompositeOperation = 'destination-out';
  wood.fillStyle = fade;
  wood.fillRect(0, fork.y - w * 0.75, g.width, w);

  // Roots run out into the grass.
  for (const side of [-1, -0.55, 0.6, 1]) {
    limb(ctx, rnd, { x: x + side * w * 0.2, y: base - w * 0.55 }, { x: x + side * w * 0.5, y: base - 4 }, { x: x + side * w * 1.15, y: base + 12 - Math.abs(side) * 6 }, w * 0.42, w * 0.08);
  }
  limb(ctx, rnd, { x, y: base + 6 }, { x: x - w * 0.07, y: (base + fork.y) / 2 }, { x: fork.x, y: fork.y - w * 0.95 }, w, w * 0.8);
  ctx.drawImage(woodCanvas, 0, 0);
}

function curve(a: Point, b: Point, c: Point, t: number): Point {
  const s = 1 - t;
  return { x: s * s * a.x + 2 * s * t * b.x + t * t * c.x, y: s * s * a.y + 2 * s * t * b.y + t * t * c.y };
}

/** One piece of wood: thick to thin along a curve, round in the light, with furrowed bark. */
function limb(ctx: Ctx, rnd: () => number, a: Point, b: Point, c: Point, w0: number, w1: number) {
  const steps = 18;
  const spine = Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const p = curve(a, b, c, t);
    const q = curve(a, b, c, Math.min(1, t + 0.02));
    const o = t === 1 ? curve(a, b, c, 0.98) : p;
    const end = t === 1 ? p : q;
    const len = Math.hypot(end.x - o.x, end.y - o.y) || 1;
    return { ...p, nx: -(end.y - o.y) / len, ny: (end.x - o.x) / len, r: (w0 + (w1 - w0) * t) / 2 };
  });
  // Across the wood: side -1 always means the sunny (left/top) side.
  const flip = spine[steps >> 1].nx + spine[steps >> 1].ny * 0.6 > 0 ? -1 : 1;
  const line = (side: number, wobble = 0) => spine.map((p, i) => {
    const s = side * flip + (wobble ? Math.sin(i * 1.3 + wobble) * 0.06 : 0);
    return { x: p.x + p.nx * p.r * s, y: p.y + p.ny * p.r * s };
  });
  const trace = (points: Point[], start = true) => points.forEach((p, i) => (i || !start ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const bands = w0 > 16 ? 12 : 5;
  const tones = ['#b98d5e', '#a87b4e', '#936640', '#7c5433', '#654228', '#4f321e', '#3d2617', '#4a3020'];
  for (let i = 0; i < bands; i++) {
    const from = -1 + (2 * i) / bands;
    ctx.beginPath();
    trace(line(from));
    trace(line(1).reverse(), false);
    ctx.closePath();
    ctx.fillStyle = tones[Math.min(tones.length - 1, Math.floor((i / bands) * tones.length))];
    ctx.fill();
  }
  const furrows = Math.round(w0 * 0.9);
  for (let i = 0; i < furrows; i++) {
    const side = rnd() * 1.9 - 0.95;
    const path = line(side, 1 + rnd() * 20);
    const from = Math.floor(rnd() * steps * 0.8);
    const piece = path.slice(from, from + 3 + Math.floor(rnd() * 7));
    const dark = rnd() < 0.62;
    ctx.strokeStyle = dark ? `rgba(38,22,12,${0.25 + rnd() * 0.4})` : `rgba(222,184,135,${(0.12 + rnd() * 0.3) * (side < 0.2 ? 1 : 0.35)})`;
    ctx.lineWidth = (dark ? 1 + rnd() * w0 * 0.025 : 0.8 + rnd()) * 1;
    ctx.beginPath();
    trace(piece);
    ctx.stroke();
  }
}

// ===== Leaves =====

const LEAF_TONES = ['#0f2f17', '#17401c', '#1f5122', '#2b6427', '#34702b', '#42822f', '#549335', '#6ca53c', '#8dba49', '#b9d468'];
let leafSprites: HTMLCanvasElement[][] | null = null;

function leaves(): HTMLCanvasElement[][] {
  leafSprites ??= LEAF_TONES.map((tone, i) =>
    [0.42, 0.34].map(fat => {
      const [canvas, ctx] = offscreen(40, 40);
      if (ctx) paintLeaf(ctx, 40, fat, tone, LEAF_TONES[Math.min(LEAF_TONES.length - 1, i + 1)], LEAF_TONES[Math.max(0, i - 2)]);
      return canvas;
    })
  );
  return leafSprites;
}

/** A leaf pointing right, stalk on the left. One half catches more light than the other. */
function paintLeaf(ctx: Ctx, size: number, fat: number, tone: string, light: string, vein: string) {
  const m = size / 2;
  const half = (dir: number, color: string) => {
    ctx.beginPath();
    ctx.moveTo(size * 0.06, m);
    ctx.bezierCurveTo(size * 0.25, m + dir * size * fat, size * 0.65, m + dir * size * fat * 0.95, size * 0.97, m);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  };
  half(1, tone);
  half(-1, light);
  ctx.strokeStyle = vein;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = size * 0.03;
  ctx.beginPath();
  ctx.moveTo(0, m);
  ctx.lineTo(size * 0.9, m);
  for (const t of [0.3, 0.5, 0.68]) {
    for (const dir of [-1, 1]) {
      ctx.moveTo(size * t, m);
      ctx.lineTo(size * (t + 0.14), m + dir * size * fat * 0.5);
    }
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** Leaves falling down use the same leaves as the tree. */
let fallingLeafUrls: string[] | null = null;
export function leafPictures(): string[] {
  fallingLeafUrls ??= leaves().slice(4).map(([leaf]) => leaf.toDataURL());
  return fallingLeafUrls;
}

/**
 * `back` is the dark inside of the treetop, `front` the sunlit bunches of leaves. They are two
 * layers so they can sway differently, and so the sign's ropes can hang between them.
 */
export function paintLeaves(canvas: HTMLCanvasElement, g: TreeGeometry, layer: 'back' | 'front') {
  const ctx = sized(canvas, g.width, g.height);
  if (!ctx) return;
  const { crown } = g;
  const rnd = dice(layer === 'back' ? 71 : 42);
  const sprites = leaves();
  const step = Math.min(crown.height * 0.2, crown.width * 0.2);
  const leaf = Math.max(13, Math.min(21, step * 0.2));

  const bunches: { x: number; y: number; rx: number; ry: number }[] = [];
  for (let y = step * 0.72; y < crown.height - step * 0.3; y += step * 0.62) {
    const half = (crownShare(y / crown.height) * crown.width) / 2;
    const count = Math.max(2, Math.round((half * 2) / (step * 1.05)));
    for (let i = 0; i < count; i++) {
      const r = step * (0.62 + rnd() * 0.34);
      const reach = Math.max(0, half - r);
      const x = crown.left + crown.width / 2 + (count > 1 ? (i / (count - 1)) * 2 - 1 : 0) * reach + (rnd() - 0.5) * step * 0.45;
      let by = crown.top + y + (rnd() - 0.5) * step * 0.4;
      // Nothing hangs down over the sign.
      const bottom = crown.top + crown.height;
      if (x > g.trunkX && x < g.trunkX + g.trunkWidth + 330) by = Math.min(by, bottom - r * 1.05);
      // Open in the middle of the lower edge, where the trunk divides into its branches.
      if (by > crown.top + crown.height * 0.74 && x > g.trunkX - g.trunkWidth * (layer === 'front' ? 1.5 : 0.9) && x < g.trunkX + g.trunkWidth * 0.75) continue;
      bunches.push({
        x,
        y: by,
        rx: r * 1.25,
        ry: r * 0.88
      });
    }
  }

  // Top to bottom: the bright top of each bunch lies over the dark underside of the one above.
  for (const { x, y, rx, ry } of bunches) {
    const grow = layer === 'back' ? 0.98 : 1;
    const count = Math.round(((rx * ry * Math.PI) / (leaf * leaf)) * (layer === 'back' ? 3 : 4.2));
    const down = (y - crown.top) / crown.height;
    const across = (x - crown.left) / crown.width;
    const set = Array.from({ length: count }, () => {
      const a = rnd() * Math.PI * 2;
      const d = Math.sqrt(rnd()) * (0.86 + rnd() * 0.26) * grow;
      const u = Math.cos(a) * d;
      const v = Math.sin(a) * d;
      const light = layer === 'back'
        ? 0.06 + rnd() * 0.2 - v * 0.08
        : 0.4 - v * 0.42 - u * 0.2 + (0.42 - down) * 0.3 + (0.5 - across) * 0.2 + (rnd() - 0.5) * 0.3;
      return { u, v, light };
    }).sort((p, q) => p.light - q.light);
    for (const { u, v, light } of set) {
      const tone = Math.max(0, Math.min(sprites.length - 1, Math.floor(light * sprites.length)));
      const size = leaf * (0.75 + rnd() * 0.6);
      ctx.save();
      ctx.translate(x + u * rx, y + v * ry);
      ctx.rotate(Math.atan2(v + 0.45, u) + (rnd() - 0.5) * 1.5);
      ctx.drawImage(sprites[tone][rnd() < 0.5 ? 0 : 1], -size / 2, -size / 2, size, size);
      ctx.restore();
    }
  }

  if (layer === 'front') {
    // Warm light from the sun on the left, cool shade on the far side. Only on the leaves.
    ctx.globalCompositeOperation = 'source-atop';
    const light = ctx.createLinearGradient(crown.left, crown.top, crown.left + crown.width, crown.top + crown.height * 0.9);
    light.addColorStop(0, 'rgba(255,226,120,0.2)');
    light.addColorStop(0.4, 'rgba(255,226,120,0.04)');
    light.addColorStop(1, 'rgba(8,42,48,0.3)');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, g.width, g.height);
    ctx.globalCompositeOperation = 'source-over';
  }
}

// ===== Apples =====

interface AppleLook { light: string; main: string; dark: string; streak: string; dots: string }
const APPLES: AppleLook[] = [
  { light: '#ff7a5c', main: '#d4182a', dark: '#6d0717', streak: '255,170,90', dots: '255,225,190' },
  { light: '#fff0a0', main: '#f2b91d', dark: '#a8620a', streak: '226,72,32', dots: '160,96,20' },
  { light: '#e8f7a0', main: '#86bd2c', dark: '#3c6b12', streak: '236,250,170', dots: '245,255,210' },
  { light: '#ffc0a8', main: '#ec5a55', dark: '#93213a', streak: '255,214,120', dots: '255,238,210' }
];
let applePictures: string[] | null = null;

export function apples(): string[] {
  applePictures ??= APPLES.map((look, i) => paintApple(look, dice(100 + i)));
  return applePictures;
}

function paintApple(look: AppleLook, rnd: () => number): string {
  const S = 256;
  const [canvas, ctx] = offscreen(S, S);
  if (!ctx) return '';
  const shape = new Path2D('M128 62 C150 40 206 38 228 84 C250 134 218 214 176 236 C156 246 144 238 128 238 C112 238 100 246 80 236 C38 214 6 134 28 84 C50 38 106 40 128 62 Z');

  // The shadow is part of the picture: a CSS shadow under 30 swinging apples is slow on a weak PC.
  ctx.save();
  ctx.shadowColor = 'rgba(5,25,5,0.75)';
  ctx.shadowBlur = 12;
  ctx.shadowOffsetY = 7;
  ctx.fillStyle = look.dark;
  ctx.fill(shape);
  ctx.restore();

  ctx.save();
  ctx.clip(shape);
  const body = ctx.createRadialGradient(88, 104, 8, 128, 140, 136);
  body.addColorStop(0, look.light);
  body.addColorStop(0.38, look.main);
  body.addColorStop(0.75, look.main);
  body.addColorStop(1, look.dark);
  ctx.fillStyle = body;
  ctx.fillRect(0, 0, S, S);
  // Fine streaks run from the stalk around the belly, as on a ripe apple.
  for (let i = 0; i < 150; i++) {
    const bow = (rnd() * 2 - 1) * 112;
    const start = 62 + rnd() * 70;
    const end = start + 25 + rnd() * 90;
    const x = (y: number) => 128 + bow * Math.sin(Math.min(Math.PI, ((y - 50) / 195) * Math.PI)) ** 0.6;
    ctx.strokeStyle = `rgba(${look.streak},${0.05 + rnd() * 0.16})`;
    ctx.lineWidth = 1 + rnd() * 3;
    ctx.beginPath();
    ctx.moveTo(x(start), start);
    ctx.quadraticCurveTo(x((start + end) / 2), (start + end) / 2, x(Math.min(240, end)), end);
    ctx.stroke();
  }
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = `rgba(${look.dots},${0.25 + rnd() * 0.35})`;
    ctx.beginPath();
    ctx.arc(rnd() * S, 70 + rnd() * 170, 0.7 + rnd() * 1.1, 0, 7);
    ctx.fill();
  }
  // Shade on the lower right, light thrown back from the leaves along the edge.
  const shade = ctx.createRadialGradient(98, 102, 60, 112, 124, 148);
  shade.addColorStop(0, 'rgba(40,0,10,0)');
  shade.addColorStop(0.72, 'rgba(40,0,10,0.12)');
  shade.addColorStop(1, 'rgba(40,0,10,0.62)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = 'rgba(255,240,190,0.22)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(126, 138, 100, 0.15, 1.15);
  ctx.stroke();
  // The hollow around the stalk.
  ctx.save();
  ctx.translate(128, 64);
  ctx.scale(1, 0.42);
  glow(ctx, 0, 0, 56, '45,18,4', 0.85);
  ctx.restore();
  // Window light.
  ctx.save();
  ctx.translate(74, 104);
  ctx.rotate(-0.55);
  ctx.scale(0.55, 1);
  glow(ctx, 0, 0, 46, '255,255,255', 0.95);
  ctx.restore();
  ctx.restore();

  ctx.lineCap = 'round';
  for (const [color, width, shift] of [['#3b2110', 10, 0], ['#8a5a33', 4, -2]] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(128 + shift, 70);
    ctx.quadraticCurveTo(126 + shift, 40, 140 + shift, 12);
    ctx.stroke();
  }
  ctx.save();
  ctx.translate(132, 46);
  ctx.rotate(-0.42);
  ctx.shadowColor = 'rgba(0,30,0,0.45)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 5;
  ctx.translate(0, -42);
  paintLeaf(ctx, 88, 0.36, '#4f9130', '#8cc34a', '#23511d');
  ctx.restore();
  return canvas.toDataURL();
}

// ===== Baskets =====

export interface BasketArt { back: string; front: string }
const basketArts = new Map<string, BasketArt>();

/** A wicker basket with a band woven in the team's colour. The apples lie between back and front. */
export function basketArt(teamColor: string): BasketArt {
  let art = basketArts.get(teamColor);
  if (!art) {
    art = { back: paintBasketBack(teamColor), front: paintBasketFront(teamColor) };
    basketArts.set(teamColor, art);
  }
  return art;
}

const BW = 640;
const BH = 440;
const RIM = 172;

/** A strand going over its neighbour: rounded, lit from above. */
function strand(ctx: Ctx, x: number, y: number, w: number, h: number, hue: [string, string, string]) {
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, hue[1]);
  g.addColorStop(0.3, hue[0]);
  g.addColorStop(1, hue[2]);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, h / 2);
  ctx.fill();
}

const WILLOW: [string, string, string] = ['#e6bd83', '#c8935a', '#7a4a22'];

/** Mixes a #rrggbb colour with white (255) or black (0). */
function mix(color: string, share: number, other: number): string {
  const parts = [1, 3, 5].map(i => Math.round(parseInt(color.slice(i, i + 2), 16) * share + other * (1 - share)));
  return parts.some(Number.isNaN) ? color : `rgb(${parts.join()})`;
}

function dyed(color: string): [string, string, string] {
  return [mix(color, 0.62, 255), color, mix(color, 0.55, 0)];
}

/** Two strands twisted around each other along a curve. */
function braid(ctx: Ctx, points: Point[], thick: number, hue: [string, string, string]) {
  points.forEach((p, i) => {
    const next = points[i + 1] ?? p;
    const prev = points[i - 1] ?? p;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(Math.atan2(next.y - prev.y, next.x - prev.x) - 0.55);
    strand(ctx, -thick * 0.85, -thick * 0.33, thick * 1.7, thick * 0.66, hue);
    ctx.restore();
  });
}

const arc = (cx: number, cy: number, rx: number, ry: number, from: number, to: number, gap: number): Point[] => {
  const count = Math.round((Math.abs(to - from) * (rx + ry)) / 2 / gap);
  return Array.from({ length: count + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / count;
    return { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry };
  });
};

function paintBasketBack(color: string): string {
  const [canvas, ctx] = offscreen(BW, BH);
  if (!ctx) return '';
  // Handle.
  ctx.shadowColor = 'rgba(30,15,0,0.35)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 4;
  braid(ctx, arc(BW / 2, RIM + 6, 262, 148, Math.PI, Math.PI * 2, 15), 24, WILLOW);
  braid(ctx, arc(BW / 2, RIM + 6, 262, 148, Math.PI * 1.36, Math.PI * 1.64, 15), 27, dyed(color));
  ctx.shadowColor = 'transparent';
  // Inside.
  const inside = ctx.createLinearGradient(0, RIM - 36, 0, RIM + 40);
  inside.addColorStop(0, '#6b4220');
  inside.addColorStop(1, '#2b1608');
  ctx.fillStyle = inside;
  ctx.beginPath();
  ctx.ellipse(BW / 2, RIM, 290, 38, 0, 0, 7);
  ctx.fill();
  braid(ctx, arc(BW / 2, RIM, 292, 38, Math.PI, Math.PI * 2, 15), 19, WILLOW);
  return canvas.toDataURL();
}

function paintBasketFront(color: string): string {
  const [canvas, ctx] = offscreen(BW, BH);
  if (!ctx) return '';
  const rnd = dice(9);
  const body = new Path2D('M26 172 C32 300 50 380 72 408 C90 432 550 432 568 408 C590 380 608 300 614 172 C590 222 50 222 26 172 Z');
  ctx.save();
  ctx.clip(body);
  ctx.fillStyle = '#4a2a12';
  ctx.fillRect(0, 0, BW, BH);
  const rows = 15;
  const stakes = 21;
  const rowHeight = 17.5;
  const band = dyed(color);
  for (let r = 0; r < rows; r++) {
    const y0 = RIM + 8 + r * rowHeight;
    for (let c = -1; c <= stakes; c++) {
      if ((c + r) % 2) continue;
      // Rows sag in the middle and the weave gets tighter towards the sides, so it looks round.
      const edge = (k: number) => BW / 2 + Math.sin(Math.max(-1, Math.min(1, (k / stakes) * 2 - 1)) * (Math.PI / 2)) * (296 - r * 3.4);
      const from = edge(c) - 5;
      const to = edge(c + 1) + 5;
      const middle = ((from + to) / 2 - BW / 2) / 300;
      const y = y0 + 34 * Math.sqrt(Math.max(0, 1 - middle * middle)) - 12 + (rnd() - 0.5) * 2;
      // The strand running behind, then the one lying over the stake.
      ctx.globalAlpha = 0.55;
      strand(ctx, to - 8, y + 1, edge(c + 2) - edge(c + 1) + 6, rowHeight - 4, r === 10 || r === 11 || r === 12 ? band : WILLOW);
      ctx.globalAlpha = 1;
      strand(ctx, from, y, to - from, rowHeight - 1, r === 10 || r === 11 || r === 12 ? band : WILLOW);
    }
  }
  const round = ctx.createLinearGradient(20, 0, 620, 0);
  round.addColorStop(0, 'rgba(40,18,2,0.55)');
  round.addColorStop(0.16, 'rgba(40,18,2,0.05)');
  round.addColorStop(0.35, 'rgba(255,236,190,0.2)');
  round.addColorStop(0.65, 'rgba(40,18,2,0.08)');
  round.addColorStop(1, 'rgba(40,18,2,0.7)');
  ctx.fillStyle = round;
  ctx.fillRect(0, 0, BW, BH);
  const low = ctx.createLinearGradient(0, 300, 0, 430);
  low.addColorStop(0, 'rgba(30,12,0,0)');
  low.addColorStop(1, 'rgba(30,12,0,0.3)');
  ctx.fillStyle = low;
  ctx.fillRect(0, 0, BW, BH);
  ctx.restore();
  // The rim in front of the apples.
  ctx.shadowColor = 'rgba(30,12,0,0.6)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 6;
  braid(ctx, arc(BW / 2, RIM, 294, 40, Math.PI, 0, 15), 25, WILLOW);
  return canvas.toDataURL();
}

// ===== The wooden sign =====

let woodPicture: string | null = null;
export function woodSign(): string {
  if (woodPicture !== null) return woodPicture;
  const [canvas, ctx] = offscreen(440, 130);
  if (!ctx) return (woodPicture = '');
  const rnd = dice(31);
  const plank = new Path2D('M14 10 C120 4 320 8 428 8 C436 40 430 90 432 120 C300 126 110 120 10 124 C4 90 12 50 14 10 Z');
  ctx.save();
  ctx.clip(plank);
  const wood = ctx.createLinearGradient(0, 0, 0, 130);
  wood.addColorStop(0, '#f0c98d');
  wood.addColorStop(0.5, '#dba45f');
  wood.addColorStop(1, '#a96c32');
  ctx.fillStyle = wood;
  ctx.fillRect(0, 0, 440, 130);
  for (let i = 0; i < 70; i++) {
    const y = rnd() * 130;
    const wave = 3 + rnd() * 7;
    ctx.strokeStyle = rnd() < 0.7 ? `rgba(96,52,16,${0.08 + rnd() * 0.22})` : `rgba(255,236,196,${0.1 + rnd() * 0.2})`;
    ctx.lineWidth = 0.8 + rnd() * 1.8;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(130, y - wave, 280, y + wave, 440, y - wave * 0.4);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(84,42,10,0.6)';
  ctx.lineWidth = 7;
  ctx.stroke(plank);
  ctx.restore();
  for (const x of [34, 406]) {
    ctx.fillStyle = '#3b1f0b';
    ctx.beginPath();
    ctx.arc(x, 28, 8, 0, 7);
    ctx.fill();
  }
  return (woodPicture = canvas.toDataURL());
}
