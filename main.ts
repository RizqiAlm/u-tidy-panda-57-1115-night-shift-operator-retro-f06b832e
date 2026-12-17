// Night Shift Operator — a retro-futuristic mission patch for an
// autonomous night-shift AI operator, drawn entirely in code.
//
// One emblem, readable at sleeve size: a crescent moon cradling the
// operator's headset-wearing robot head, an orange orbit ring
// swooping past a tiny satellite, screen-print stripes behind, and
// NIGHT SHIFT / OPERATOR lettered around the band in a hand-built
// stroke font so every letter is crisp and correctly spelled.
// Stitched dashed edging sells the patch.
//
// No image assets and no dependencies: a small signed-distance
// rasteriser renders the scene at 2x and box-downsamples to the
// 1024x1024 PNG the gate asks for, written to /output/entry.png
// (or $MAKEFUN_OUTPUT_DIR/entry.png for local verification).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const W = 1024;
const SS = 2; // supersampling factor for clean edges
const SW = W * SS;

type RGB = [number, number, number];
type Dist = (x: number, y: number) => number;
type Paint = RGB | ((x: number, y: number) => RGB);

function hex(s: string): RGB {
  return [
    parseInt(s.slice(1, 3), 16),
    parseInt(s.slice(3, 5), 16),
    parseInt(s.slice(5, 7), 16),
  ];
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

// Vertical two-stop gradient paint.
function vgrad(top: string, bottom: string, y0: number, y1: number): Paint {
  const a = hex(top);
  const b = hex(bottom);
  return (_x, y) => mix(a, b, clamp01((y - y0) / (y1 - y0)));
}

// Radial gradient paint, centre colour fading to edge colour.
function rgrad(
  inner: string,
  outer: string,
  cx: number,
  cy: number,
  r: number,
): Paint {
  const a = hex(inner);
  const b = hex(outer);
  return (x, y) => mix(a, b, clamp01(Math.hypot(x - cx, y - cy) / r));
}

// --- signed-distance shapes, all in 1024-space ---------------------------

function ellipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rot = 0,
): Dist {
  const cos = Math.cos(-rot);
  const sin = Math.sin(-rot);
  return (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const px = dx * cos - dy * sin;
    const py = dx * sin + dy * cos;
    const k = Math.hypot(px / rx, py / ry);
    if (k === 0) return -Math.min(rx, ry);
    return (k - 1) * Math.min(rx, ry) * (Math.min(rx, ry) / Math.max(rx, ry) + 0.5);
  };
}

function circle(cx: number, cy: number, r: number): Dist {
  return (x, y) => Math.hypot(x - cx, y - cy) - r;
}

function ring(cx: number, cy: number, r: number, w: number): Dist {
  return (x, y) => Math.abs(Math.hypot(x - cx, y - cy) - r) - w / 2;
}

function rrect(
  cx: number,
  cy: number,
  w: number,
  h: number,
  r: number,
  rot = 0,
): Dist {
  const cos = Math.cos(-rot);
  const sin = Math.sin(-rot);
  return (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const px = Math.abs(dx * cos - dy * sin) - (w / 2 - r);
    const py = Math.abs(dx * sin + dy * cos) - (h / 2 - r);
    const ax = Math.max(px, 0);
    const ay = Math.max(py, 0);
    return Math.hypot(ax, ay) + Math.min(Math.max(px, py), 0) - r;
  };
}

// Thick line segment with round caps — lettering strokes, orbit, mic.
function capsule(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  w: number,
): Dist {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const len2 = vx * vx + vy * vy;
  return (x, y) => {
    const t = clamp01(((x - x1) * vx + (y - y1) * vy) / len2);
    return Math.hypot(x - (x1 + vx * t), y - (y1 + vy * t)) - w / 2;
  };
}

// Closed polygon distance (sign from even-odd test), squared
// distances in the inner loop so big blobs stay fast.
function polygon(pts: [number, number][]): Dist {
  const n = pts.length;
  return (x, y) => {
    let d2 = Infinity;
    let inside = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = pts[i][0];
      const yi = pts[i][1];
      const xj = pts[j][0];
      const yj = pts[j][1];
      const vx = xi - xj;
      const vy = yi - yj;
      let t = ((x - xj) * vx + (y - yj) * vy) / (vx * vx + vy * vy);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = x - (xj + vx * t);
      const ey = y - (yj + vy * t);
      const dd = ex * ex + ey * ey;
      if (dd < d2) d2 = dd;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
    const d = Math.sqrt(d2);
    return inside ? -d : d;
  };
}

// Smooth closed blob through control points (Catmull-Rom sampling).
function blob(pts: [number, number][], per = 6): Dist {
  const out: [number, number][] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i + n - 1) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    for (let k = 0; k < per; k++) {
      const t = k / per;
      const t2 = t * t;
      const t3 = t2 * t;
      out.push([
        0.5 *
          (2 * p1[0] +
            (-p0[0] + p2[0]) * t +
            (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
            (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 *
          (2 * p1[1] +
            (-p0[1] + p2[1]) * t +
            (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
            (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  return polygon(out);
}

// Arc stroke: distance to a circular arc of radius r, width w.
function arc(
  cx: number,
  cy: number,
  r: number,
  a0: number,
  a1: number,
  w: number,
): Dist {
  return (x, y) => {
    let a = Math.atan2(y - cy, x - cx);
    while (a < a0) a += Math.PI * 2;
    while (a > a0 + Math.PI * 2) a -= Math.PI * 2;
    const ca = Math.min(Math.max(a, a0), a1);
    const px = cx + Math.cos(ca) * r;
    const py = cy + Math.sin(ca) * r;
    return Math.hypot(x - px, y - py) - w / 2;
  };
}

// Elliptical arc stroke (the orbit ring), sampled as short capsules.
function ellipseArc(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rot: number,
  a0: number,
  a1: number,
  w: number,
): Dist {
  const segs: Dist[] = [];
  const steps = 40;
  let prev: [number, number] | null = null;
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    const lx = Math.cos(a) * rx;
    const ly = Math.sin(a) * ry;
    const px = cx + lx * Math.cos(rot) - ly * Math.sin(rot);
    const py = cy + lx * Math.sin(rot) + ly * Math.cos(rot);
    if (prev) segs.push(capsule(prev[0], prev[1], px, py, w));
    prev = [px, py];
  }
  return union(...segs);
}

const union =
  (...ds: Dist[]): Dist =>
  (x, y) =>
    Math.min(...ds.map((d) => d(x, y)));

const intersect =
  (a: Dist, b: Dist): Dist =>
  (x, y) =>
    Math.max(a(x, y), b(x, y));

// Difference: a with b carved out (the crescent moon).
const subtract =
  (a: Dist, b: Dist): Dist =>
  (x, y) =>
    Math.max(a(x, y), -b(x, y));

// Four-point sparkle star.
function sparkle(cx: number, cy: number, r: number): Dist {
  return polygon([
    [cx, cy - r], [cx + r * 0.22, cy - r * 0.22],
    [cx + r, cy], [cx + r * 0.22, cy + r * 0.22],
    [cx, cy + r], [cx - r * 0.22, cy + r * 0.22],
    [cx - r, cy], [cx - r * 0.22, cy - r * 0.22],
  ]);
}

// --- stroke lettering ------------------------------------------------------
// A tiny hand-built geometric font: each glyph is a set of polylines
// in a 0.72 x 1 box (y down). Only the letters the patch needs.

type Glyph = [number, number][][];

const GLYPHS: Record<string, Glyph> = {
  A: [
    [[0, 1], [0.36, 0], [0.72, 1]],
    [[0.15, 0.66], [0.57, 0.66]],
  ],
  E: [
    [[0.68, 0], [0, 0], [0, 1], [0.68, 1]],
    [[0, 0.5], [0.56, 0.5]],
  ],
  F: [
    [[0.68, 0], [0, 0], [0, 1]],
    [[0, 0.48], [0.54, 0.48]],
  ],
  G: [
    [
      [0.7, 0.24], [0.5, 0.02], [0.22, 0.02], [0.02, 0.24],
      [0.02, 0.76], [0.22, 0.98], [0.52, 0.98], [0.7, 0.8],
      [0.7, 0.56], [0.42, 0.56],
    ],
  ],
  H: [
    [[0, 0], [0, 1]],
    [[0.72, 0], [0.72, 1]],
    [[0, 0.5], [0.72, 0.5]],
  ],
  I: [
    [[0.36, 0], [0.36, 1]],
    [[0.08, 0], [0.64, 0]],
    [[0.08, 1], [0.64, 1]],
  ],
  N: [
    [[0, 1], [0, 0], [0.72, 1], [0.72, 0]],
  ],
  O: [
    [
      [0.2, 0], [0.52, 0], [0.72, 0.22], [0.72, 0.78],
      [0.52, 1], [0.2, 1], [0, 0.78], [0, 0.22], [0.2, 0],
    ],
  ],
  P: [
    [[0, 1], [0, 0], [0.5, 0], [0.72, 0.18], [0.72, 0.4], [0.5, 0.56], [0, 0.56]],
  ],
  R: [
    [[0, 1], [0, 0], [0.5, 0], [0.72, 0.18], [0.72, 0.4], [0.5, 0.56], [0, 0.56]],
    [[0.38, 0.56], [0.72, 1]],
  ],
  S: [
    [
      [0.68, 0.2], [0.48, 0.02], [0.2, 0.02], [0.02, 0.2],
      [0.02, 0.38], [0.2, 0.52], [0.52, 0.52], [0.7, 0.66],
      [0.7, 0.82], [0.5, 0.98], [0.18, 0.98], [0.02, 0.82],
    ],
  ],
  T: [
    [[0, 0], [0.72, 0]],
    [[0.36, 0], [0.36, 1]],
  ],
  '0': [
    [
      [0.2, 0], [0.52, 0], [0.72, 0.22], [0.72, 0.78],
      [0.52, 1], [0.2, 1], [0, 0.78], [0, 0.22], [0.2, 0],
    ],
    [[0.14, 0.84], [0.58, 0.16]],
  ],
  '3': [
    [
      [0.08, 0.14], [0.3, 0], [0.56, 0.06], [0.68, 0.26],
      [0.52, 0.46], [0.3, 0.5],
    ],
    [
      [0.3, 0.5], [0.54, 0.54], [0.7, 0.74], [0.56, 0.96],
      [0.28, 1], [0.06, 0.86],
    ],
  ],
  ':': [
    [[0.36, 0.28], [0.36, 0.3]],
    [[0.36, 0.7], [0.36, 0.72]],
  ],
  ' ': [],
};

// Draw one glyph with its centre at (cx, cy), cap height h, rotated
// by rot radians, stroke width w.
function drawGlyph(
  c: Canvas,
  ch: string,
  cx: number,
  cy: number,
  h: number,
  rot: number,
  w: number,
  paint: Paint,
): void {
  const glyph = GLYPHS[ch] ?? [];
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const place = (p: [number, number]): [number, number] => {
    const lx = (p[0] - 0.36) * h;
    const ly = (p[1] - 0.5) * h;
    return [cx + lx * cos - ly * sin, cy + lx * sin + ly * cos];
  };
  for (const stroke of glyph) {
    for (let i = 0; i + 1 < stroke.length; i++) {
      const [x1, y1] = place(stroke[i]);
      const [x2, y2] = place(stroke[i + 1]);
      c.fill(capsule(x1, y1, x2, y2, w), paint);
    }
    if (stroke.length === 1) {
      const [x, y] = place(stroke[0]);
      c.fill(circle(x, y, w / 2), paint);
    }
  }
}

// Lettering along a circular arc. flip=true for the bottom band so
// the letters stand upright relative to the patch edge.
function arcText(
  c: Canvas,
  text: string,
  cx: number,
  cy: number,
  radius: number,
  centreAngle: number,
  h: number,
  w: number,
  paint: Paint,
  flip: boolean,
): void {
  const advance = (h * 1.08) / radius; // radians per character
  const total = advance * (text.length - 1);
  for (let i = 0; i < text.length; i++) {
    const offset = -total / 2 + i * advance;
    const a = flip ? centreAngle - offset : centreAngle + offset;
    const x = cx + Math.cos(a) * radius;
    const y = cy + Math.sin(a) * radius;
    const rot = flip ? a - Math.PI / 2 : a + Math.PI / 2;
    drawGlyph(c, text[i], x, y, h, rot, w, paint);
  }
}

// --- canvas ---------------------------------------------------------------

class Canvas {
  buf = new Float32Array(SW * SW * 3);

  fill(dist: Dist, paint: Paint, opacity = 1, blur = 0): void {
    let minX = SW;
    let minY = SW;
    let maxX = -1;
    let maxY = -1;
    const step = 16;
    for (let sy = 0; sy < SW; sy += step) {
      for (let sx = 0; sx < SW; sx += step) {
        if (dist((sx + 0.5) / SS, (sy + 0.5) / SS) < blur + step) {
          if (sx < minX) minX = sx;
          if (sx > maxX) maxX = sx;
          if (sy < minY) minY = sy;
          if (sy > maxY) maxY = sy;
        }
      }
    }
    if (maxX < 0) return;
    const pad = Math.ceil((blur + 2) * SS) + step;
    minX = Math.max(0, minX - pad);
    minY = Math.max(0, minY - pad);
    maxX = Math.min(SW - 1, maxX + pad);
    maxY = Math.min(SW - 1, maxY + pad);
    const solid = Array.isArray(paint) ? (paint as RGB) : null;
    for (let sy = minY; sy <= maxY; sy++) {
      const y = (sy + 0.5) / SS;
      for (let sx = minX; sx <= maxX; sx++) {
        const x = (sx + 0.5) / SS;
        const d = dist(x, y);
        const a =
          blur > 0
            ? clamp01(0.5 - d / (2 * blur)) * opacity
            : clamp01(0.5 - d * SS) * opacity;
        if (a <= 0) continue;
        const col = solid ?? (paint as (x: number, y: number) => RGB)(x, y);
        const i = (sy * SW + sx) * 3;
        this.buf[i] += (col[0] - this.buf[i]) * a;
        this.buf[i + 1] += (col[1] - this.buf[i + 1]) * a;
        this.buf[i + 2] += (col[2] - this.buf[i + 2]) * a;
      }
    }
  }

  toPng(): Buffer {
    const raw = Buffer.alloc(W * (W * 3 + 1));
    for (let y = 0; y < W; y++) {
      const row = y * (W * 3 + 1);
      raw[row] = 0;
      for (let x = 0; x < W; x++) {
        for (let ch = 0; ch < 3; ch++) {
          let sum = 0;
          for (let dy = 0; dy < SS; dy++) {
            for (let dx = 0; dx < SS; dx++) {
              sum += this.buf[((y * SS + dy) * SW + x * SS + dx) * 3 + ch];
            }
          }
          raw[row + 1 + x * 3 + ch] = Math.round(sum / (SS * SS));
        }
      }
    }
    const idat = deflateSync(raw, { level: 9 });
    const chunk = (type: string, data: Buffer): Buffer => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(body) >>> 0);
      return Buffer.concat([len, body, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(W, 0);
    ihdr.writeUInt32BE(W, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('IDAT', idat),
      chunk('IEND', Buffer.alloc(0)),
    ]);
  }
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return c ^ 0xffffffff;
}

// --- the patch -------------------------------------------------------------
// Palette: midnight navy, mission cream, signal orange, operator teal.

function draw(c: Canvas): void {
  const navy = '#10233c';
  const deep = '#0a1626';
  const cream = '#f4ead2';
  const orange = '#f2762e';
  const teal = '#35c4b5';
  const gold = '#f2c14e';

  // Card background: deep space with a soft centre glow and stars.
  c.fill(rrect(512, 512, 1400, 1400, 0), rgrad('#16304f', deep, 512, 512, 760));
  const bgStars: [number, number, number][] = [
    [90, 120, 4], [180, 60, 3], [880, 90, 4], [950, 210, 3],
    [70, 860, 4], [150, 950, 3], [920, 900, 4], [850, 960, 3],
    [60, 480, 3], [964, 520, 3],
  ];
  for (const [sx, sy, sr] of bgStars) {
    c.fill(circle(sx, sy, sr), hex(cream), 0.7);
  }
  c.fill(sparkle(120, 250, 20), hex(gold), 0.9);
  c.fill(sparkle(906, 760, 24), hex(gold), 0.9);

  // Patch drop shadow, then the patch itself.
  c.fill(circle(512, 534, 442), hex('#000000'), 0.45, 30);
  c.fill(circle(512, 512, 442), hex(cream));
  c.fill(circle(512, 512, 424), hex(navy));
  // Stitched dashed edging just inside the rim.
  for (let i = 0; i < 72; i++) {
    const a0 = (i / 72) * Math.PI * 2;
    c.fill(
      arc(512, 512, 406, a0, a0 + 0.045, 7),
      hex(cream),
      0.85,
    );
  }
  // Inner field with a dusk gradient, ringed in orange.
  c.fill(circle(512, 512, 322), vgrad('#1d4a63', '#0d2138', 190, 834));
  c.fill(ring(512, 512, 322, 10), hex(orange));

  const inner = circle(512, 512, 318);

  // Retro screen-print stripes across the lower sky.
  const stripes: [number, string][] = [
    [640, '#f2762e'], [676, '#e4572e'], [712, '#c94f6d'], [748, '#8e4a7a'],
  ];
  for (const [sy, col] of stripes) {
    c.fill(
      intersect(inner, rrect(512, sy, 680, 17, 8)),
      hex(col),
      0.85,
    );
  }
  // Halftone dots fading down the upper sky.
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 11; col++) {
      const dx = 262 + col * 50 + (row % 2) * 25;
      const dy = 252 + row * 42;
      if (Math.hypot(dx - 512, dy - 512) > 292) continue;
      c.fill(circle(dx, dy, 5 - row * 0.7), hex(teal), 0.28);
    }
  }
  // Stars inside the field.
  for (const [sx, sy, sr] of [
    [300, 330, 16], [716, 300, 20], [770, 470, 13], [268, 520, 12],
  ] as [number, number, number][]) {
    c.fill(sparkle(sx, sy, sr), hex(cream));
  }
  for (const [sx, sy] of [
    [356, 262], [648, 246], [796, 386], [238, 428], [700, 560],
  ] as [number, number][]) {
    c.fill(circle(sx, sy, 5), hex(cream), 0.9);
  }

  // The crescent moon, cradling the operator from the left.
  const moon = subtract(circle(430, 500, 208), circle(516, 452, 186));
  c.fill(intersect(inner, moon), vgrad('#fbeecb', '#eec987', 300, 710));
  // Craters on the crescent.
  for (const [cx, cy, cr] of [
    [302, 428, 26], [282, 548, 20], [348, 636, 16],
  ] as [number, number, number][]) {
    c.fill(intersect(moon, circle(cx, cy, cr)), hex('#dfba7d'), 0.8);
  }

  // Orbit ring behind the head (upper sweep), orange.
  c.fill(
    intersect(
      inner,
      ellipseArc(512, 512, 296, 118, -0.42, Math.PI * 0.95, Math.PI * 1.98, 13),
    ),
    hex(orange),
  );

  // ---- THE OPERATOR: robot head in a headset, calmly on watch ----
  // Shoulders / uniform silhouette rising from the stripes.
  c.fill(
    intersect(
      inner,
      blob([
        [392, 834], [404, 716], [470, 664], [590, 664], [662, 716],
        [676, 834],
      ]),
    ),
    hex('#132c47'),
  );
  // Uniform collar and a glowing status light.
  c.fill(
    polygon([
      [486, 672], [578, 672], [532, 736],
    ]),
    hex(cream),
  );
  c.fill(circle(532, 764, 15), hex(teal), 0.5, 12);
  c.fill(circle(532, 764, 9), hex(teal));
  // Shoulder rank stripes.
  for (let i = 0; i < 3; i++) {
    c.fill(capsule(424, 736 + i * 24, 466, 724 + i * 24, 10), hex(gold));
    c.fill(capsule(640, 736 + i * 24, 598, 724 + i * 24, 10), hex(gold));
  }

  // Head casing: rounded square, cream-rimmed so it pops off the moon.
  c.fill(rrect(532, 500, 252, 238, 84), hex(cream));
  c.fill(rrect(532, 500, 228, 214, 74), vgrad('#2b5878', '#173a56', 390, 610));
  // Face screen.
  c.fill(rrect(532, 508, 182, 152, 58), hex('#0a1c2e'));
  // Calm glowing eyes — awake so the world can sleep. One brow
  // line of concentration above them.
  c.fill(capsule(466, 462, 598, 462, 9), hex(teal), 0.55);
  for (const ex of [492, 572]) {
    c.fill(circle(ex, 500, 24), hex(teal), 0.45, 14);
    c.fill(ellipse(ex, 500, 17, 21), hex('#a7f3ea'));
    c.fill(circle(ex + 6, 492, 6), hex('#ffffff'));
  }
  // Small flat mouth: unhurried, professional.
  c.fill(capsule(506, 552, 558, 552, 10), hex(teal));
  // Cheek vents.
  for (const vx of [462, 602]) {
    for (let i = 0; i < 3; i++) {
      c.fill(capsule(vx - 12, 540 + i * 16, vx + 12, 540 + i * 16, 6), hex(teal), 0.5);
    }
  }
  // Antenna with a signal light.
  c.fill(capsule(532, 388, 532, 322, 12), hex(cream));
  c.fill(circle(532, 308, 26), hex(orange), 0.5, 16);
  c.fill(circle(532, 308, 15), hex(orange));
  c.fill(circle(526, 302, 5), hex('#ffd9b0'));
  // Headset: band over the casing, ear cups, boom microphone.
  c.fill(arc(532, 506, 142, Math.PI * 1.08, Math.PI * 1.92, 22), hex(orange));
  c.fill(rrect(392, 516, 52, 96, 24), hex(orange));
  c.fill(rrect(672, 516, 52, 96, 24), hex(orange));
  c.fill(rrect(392, 516, 28, 62, 14), hex('#c94f1e'));
  c.fill(rrect(672, 516, 28, 62, 14), hex('#c94f1e'));
  c.fill(capsule(672, 556, 640, 622, 13), hex(cream));
  c.fill(capsule(640, 622, 584, 634, 13), hex(cream));
  c.fill(circle(574, 634, 17), hex(orange));
  c.fill(circle(574, 634, 8), hex('#ffd9b0'));

  // Orbit ring front sweep, passing in front of the shoulders.
  c.fill(
    intersect(
      inner,
      ellipseArc(512, 512, 296, 118, -0.42, Math.PI * -0.02, Math.PI * 0.95, 13),
    ),
    hex(orange),
  );
  // Tiny satellite riding the orbit, top right.
  const satX = 742;
  const satY = 330;
  c.fill(rrect(satX, satY, 44, 44, 10, 0.6), hex(cream));
  c.fill(rrect(satX - 52, satY + 30, 58, 30, 6, 0.6), hex(teal));
  c.fill(rrect(satX + 52, satY - 30, 58, 30, 6, 0.6), hex(teal));
  c.fill(circle(satX, satY, 9), hex(orange));
  c.fill(capsule(satX, satY, satX + 34, satY - 44, 6), hex(cream));
  c.fill(circle(satX + 38, satY - 48, 7), hex(gold));

  // ---- Lettering around the band ----
  arcText(c, 'NIGHT SHIFT', 512, 512, 372, -Math.PI / 2, 62, 13, hex(cream), false);
  arcText(c, 'OPERATOR', 512, 512, 372, Math.PI / 2, 62, 13, hex(cream), true);
  // Separator stars at the sides of the band.
  c.fill(sparkle(140, 512, 24), hex(gold));
  c.fill(sparkle(884, 512, 24), hex(gold));
  // The hour itself, small at the foot of the inner field.
  const hour = '03:00';
  for (let i = 0; i < hour.length; i++) {
    drawGlyph(c, hour[i], 512 + (i - 2) * 38, 788, 42, 0, 9, hex(cream));
  }
}

function main(): void {
  const canvas = new Canvas();
  draw(canvas);
  const png = canvas.toPng();
  if (png.length > 1048576) {
    throw new Error(`entry.png is ${png.length} bytes, gate allows 1048576`);
  }
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'entry.png'), png);
}

main();
