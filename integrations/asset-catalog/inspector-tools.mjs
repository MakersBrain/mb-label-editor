// SPDX-License-Identifier: AGPL-3.0-or-later
export { encodeBarcode, encodeQr } from '../../packages/studio-editor/src/core/codes/encoders.ts';
export { pineRidge, cropGeometry, toneImage };

export function rotateVector(x, y, angle = 0) {
  const radians = (angle * Math.PI) / 180;
  const c = Math.cos(radians),
    s = Math.sin(radians);
  return { x: x * c - y * s, y: x * s + y * c };
}

// Model dimensions are local to the layer. Snapping and print checks use the
// outer edges of the rotated box in label coordinates.
export function bounds({ x, y, w, h, angle }) {
  if (!angle) return { x, y, w, h };
  const a = rotateVector(w, 0, angle),
    b = rotateVector(0, h, angle);
  const width = Math.abs(a.x) + Math.abs(b.x),
    height = Math.abs(a.y) + Math.abs(b.y);
  return { x: x + (w - width) / 2, y: y + (h - height) / 2, w: width, h: height };
}

// Resize in the object's own axes. Moving the centre by half the rotated
// change keeps the opposite corner stationary, including when constrained.
export function resizeCorner(base, corner, dx, dy, linked, media) {
  const sx = corner[1] === 'l' ? -1 : 1,
    sy = corner[0] === 't' ? -1 : 1;
  const delta = rotateVector(dx, dy, -(base.angle || 0));
  let dw = Math.max(0.1 - base.w, sx * delta.x),
    dh = Math.max(0.1 - base.h, sy * delta.y);
  if (linked) {
    const change = Math.max(
      0.1 / Math.min(base.w, base.h) - 1,
      (dw * base.w + dh * base.h) / (base.w ** 2 + base.h ** 2),
    );
    dw = base.w * change;
    dh = base.h * change;
  }
  const offset = rotateVector((sx * dw) / 2, (sy * dh) / 2, base.angle);
  const at = (t) => ({
    x: base.x + t * (offset.x - dw / 2),
    y: base.y + t * (offset.y - dh / 2),
    w: base.w + t * dw,
    h: base.h + t * dh,
  });
  const edges = (o) => {
    const { x, y, w, h } = bounds(o);
    return [x, y, media.w - x - w, media.h - y - h];
  };
  // All four clearances are linear along a drag. Stop at the first edge.
  const before = edges(base),
    after = edges({ ...at(1), angle: base.angle });
  let t = 1;
  for (const [i, gap] of after.entries()) {
    if (gap < 0 && gap < before[i] - 1e-8) t = Math.min(t, Math.max(0, before[i] / (before[i] - gap)));
  }
  return at(t);
}

// Keep sheet coordinates in millimetres, relative to the upper left corner.
// The first sheet may already have some stock peeled off.
export function sheetPlan({ w, h }, { paper, landscape, margin, gap, start, copies, lines }, rows) {
  const [short, long] = { A6: [105, 148], A5: [148, 210], A4: [210, 297], Letter: [215.9, 279.4] }[paper];
  const width = landscape ? long : short,
    height = landscape ? short : long;
  const fit = (space, size) => Math.max(0, Math.floor((space - 2 * margin + gap + 1e-8) / (size + gap)));
  const cols = fit(width, w),
    down = fit(height, h),
    capacity = cols * down;
  const skip = Math.max(0, Math.min(capacity - 1, start - 1));
  const count = rows.length * copies;
  const pages = capacity && count ? Math.ceil((skip + count) / capacity) : 0;
  const left = (width - cols * w - (cols - 1) * gap) / 2,
    top = (height - down * h - (down - 1) * gap) / 2;
  function cells(index) {
    return Array.from({ length: capacity }, (_, position) => {
      const n = index * capacity + position - skip;
      return {
        x: left + (position % cols) * (w + gap),
        y: top + Math.floor(position / cols) * (h + gap),
        used: n < 0,
        row: n < 0 || n >= count ? null : rows[Math.floor(n / copies)],
      };
    });
  }
  return { w, h, width, height, cols, down, capacity, skip, count, pages, cells, lines };
}

// An original grayscale specimen for testing thermal image adjustments.
function pineRidge() {
  const canvas = document.createElement('canvas');
  canvas.width = 1800;
  canvas.height = 720;
  const c = canvas.getContext('2d');
  c.scale(5, 5);
  function fill(color, d) {
    c.fillStyle = color;
    c.fill(new Path2D(d));
  }
  let seed = 27;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  c.fillStyle = '#fff';
  c.fillRect(0, 0, 360, 144);
  c.fillStyle = '#111';
  c.beginPath();
  c.arc(241, 47, 24, 0, 2 * Math.PI);
  c.fill();
  // Snow, distant ridges and a low cloud bank.
  fill('#888', 'M0 81L62 50 90 61 125 43 171 70 203 48 231 63 266 51 310 33 360 65V100H0Z');
  fill('#fff', 'M249 67L311 33 302 43 304 48 280 55 275 62 291 56 270 70ZM180 67L203 48 201 55 207 59 191 58Z');
  fill('#161616', 'M0 32L55 61 103 33 117 38 145 15 163 33 168 32 209 66 230 75 295 57 360 48V107H0Z');
  fill(
    '#fff',
    'M79 55L103 34 113 46 99 42ZM97 63L145 16 136 35 143 31 130 47 127 42 110 58 112 50ZM145 16L162 34 169 34 190 53 172 45 175 51 157 39 161 46 150 35 150 29ZM144 40L139 58 131 63ZM121 55L118 66 103 72Z',
  );
  fill('#555', 'M0 41Q43 60 91 70T195 86Q231 87 285 64T360 31V104H0Z');
  fill('#fff', 'M0 89Q155 98 360 84V144H0Z');
  fill('#111', 'M0 65Q65 78 137 93L65 95 113 100H0ZM360 55Q294 69 210 91L284 90 262 96H360Z');
  const tree = (x, y, h) => {
    c.save();
    c.translate(x, y);
    c.scale(h / 100, h / 100);
    c.fillStyle = '#101010';
    c.fillRect(-1.6, -95, 3.2, 96);
    for (let j = 0; j < 10; j++) {
      const a = -100 + j * 8,
        b = 4 + j * 1.35;
      for (const sign of [-1, 1]) {
        const reach = sign * b * (0.72 + rand() * 0.45);
        fill(
          '#101010',
          `M0 ${a}L${reach * 0.5} ${a + 10} ${reach * 0.36} ${a + 10} ${reach} ${a + 19} ${reach * 0.32} ${a + 16} ${reach * 0.45} ${a + 20} 0 ${a + 15}Z`,
        );
      }
    }
    c.restore();
  };
  for (let i = 0; i < 65; i++) {
    const n = rand(),
      x = i % 2 ? 282 + n * 82 : 81 - 84 * n;
    tree(x, 90 - 15 * n, 7 + n * 24 * rand());
  }
  for (let i = 0; i < 83; i++) {
    const x = 75 + rand() * 218,
      y = 95 + rand() * 49;
    c.fillStyle = i % 4 ? '#222' : '#888';
    c.fillRect(x, y, rand() * 19 + 3, rand() * 1.7 + 0.65);
  }
  fill(
    '#111',
    'M0 82Q40 82 100 116L145 129 121 132 178 144H0ZM360 74Q295 102 257 115L283 116 205 138 227 139 182 144H360Z',
  );
  for (const t of [
    [1, 97, 77],
    [29, 114, 106],
    [53, 120, 67],
    [81, 127, 45],
    [104, 137, 32],
    [308, 102, 47],
    [335, 113, 99],
    [357, 97, 68],
    [276, 129, 45],
  ])
    tree(...t);
  fill(
    '#111',
    'M63 21Q73 19 76 25 81 18 92 19 82 22 76 30 72 24 63 21ZM184 18Q191 17 194 21 199 15 207 16 197 19 194 25 191 21 184 18Z',
  );
  return canvas;
}

function cropGeometry(o, w, h, image) {
  const sw = image?.naturalWidth || image?.width || 1,
    sh = image?.naturalHeight || image?.height || 1;
  const rotated = o.turn % 2 === 1;
  const vw = rotated ? sh : sw,
    vh = rotated ? sw : sh;
  const ratio = ((o.cover ? Math.max : Math.min)(w / vw, h / vh) * (o.magnify ?? 100)) / 100;
  return {
    width: sw * ratio,
    height: sh * ratio,
    dx: Math.max(0, (vw * ratio - w) / 2),
    dy: Math.max(0, (vh * ratio - h) / 2),
  };
}
// Apply the tone conversion before compositing, preserving transparent backgrounds.
function toneImage(ctx, w, h, o) {
  const pixels = ctx.getImageData(0, 0, w, h);
  const d = pixels.data;
  const pattern = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const cutoff = (o.ink ?? 50) * 2.55;
  for (let i = 0; i < w * h; i++) {
    const j = i * 4;
    const gray = 0.2126 * d[j] + 0.7152 * d[j + 1] + 0.0722 * d[j + 2];
    const offset = o.tone === 'Dither' ? (pattern[(((i / w) | 0) % 4) * 4 + (i % 4)] - 7.5) * 16 : 0;
    const black = gray < Math.min(255, Math.max(1, cutoff + offset));
    d[j] = d[j + 1] = d[j + 2] = black !== !!o.negative ? 0 : 255;
  }
  ctx.putImageData(pixels, 0, 0);
}
