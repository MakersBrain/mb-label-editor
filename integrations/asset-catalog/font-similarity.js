/* exported fontSimilarity */
// Shared by the offline catalog builder and the import dialog.
const fontSimilarity = (() => {
  const glyphs = 'AHQagimR23';
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 144;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  // Describe shape independently of point size. Keep ink density, dimensions
  // and advance widths so that condensed, bold and monospaced faces differ.
  function describe(family) {
    ctx.font = '64px ' + family + ', monospace';
    const width = ctx.measureText(glyphs).width;
    ctx.font = '64px ' + family + ', serif';
    if (width !== ctx.measureText(glyphs).width) return null;
    const values = [],
      advances = [];
    for (const glyph of glyphs) {
      const m = ctx.measureText(glyph);
      const w = Math.ceil(m.actualBoundingBoxLeft + m.actualBoundingBoxRight);
      const h = Math.ceil(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent);
      if (w < 1 || h < 1 || w > canvas.width || h > canvas.height) return null;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillText(glyph, m.actualBoundingBoxLeft, m.actualBoundingBoxAscent);
      const pixels = ctx.getImageData(0, 0, w, h).data;
      const bins = new Float32Array(64);
      let ink = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const alpha = pixels[4 * (y * w + x) + 3];
          ink += alpha;
          bins[Math.floor((y * 8) / h) * 8 + Math.floor((x * 8) / w)] += alpha;
        }
      }
      if (!ink) return null;
      for (const bin of bins) values.push((64 * bin) / (w * h));
      for (let j = 0; j < 4; j++) values.push(ink / (w * h), w * 4, h * 4, m.width * 4);
      advances.push(m.width);
    }
    values.push(Math.max(...advances) - Math.min(...advances) < 0.1 ? 1 : 0);
    return btoa(String.fromCharCode(...new Uint8ClampedArray(values)));
  }

  function preview(family, sample) {
    const image = document.createElement('canvas');
    image.width = 720;
    image.height = 164;
    const c = image.getContext('2d');
    c.fillStyle = 'white';
    c.fillRect(0, 0, 720, 164);
    c.fillStyle = '#121212';
    c.font = '90px ' + family;
    const m = c.measureText(sample);
    const scale = Math.min(
      1,
      684 / (m.actualBoundingBoxLeft + m.actualBoundingBoxRight),
      134 / (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent),
    );
    c.translate(360, 82);
    c.scale(scale, scale);
    c.fillText(
      sample,
      (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2,
      (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2,
    );
    return image.toDataURL().split(',')[1];
  }

  async function inspect(file, sample) {
    const bytes = await file.arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const sha256 = Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('');
    const family = 'Face' + sha256;
    const face = new FontFace(family, bytes);
    try {
      await face.load();
    } catch {
      return { sha256, chromium: 'rejected' };
    }
    document.fonts.add(face);
    try {
      const vector = describe(family);
      const result = { sha256, chromium: 'loaded', vector };
      if (sample && vector) result.preview = preview(family, sample);
      return result;
    } finally {
      document.fonts.delete(face);
    }
  }

  const decode = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const cache = new WeakMap();
  function suggest(vector, fonts) {
    if (!vector) return null;
    const query = decode(vector);
    const matches = [];
    for (const row of fonts) {
      if (!row.vector || row.origin === 'suggested' || row.style === 'symbols') continue;
      if (!cache.has(row)) cache.set(row, decode(row.vector));
      const features = cache.get(row);
      if (features.at(-1) !== query.at(-1)) continue;
      let distance = 0;
      for (let i = 0; i < features.length; i++) distance += (features[i] - query[i]) ** 2;
      matches.push({ row, distance });
    }
    const nearest = matches.sort((a, b) => a.distance - b.distance).slice(0, 7);
    if (!nearest.length) return null;
    function rank(key, limit) {
      const scores = new Map();
      for (const { row, distance } of nearest) {
        for (const value of [row[key]].flat()) scores.set(value, (scores.get(value) || 0) + 1 / (1000 + distance));
      }
      return [...scores]
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map((entry) => entry[0]);
    }
    return {
      style: rank('style', 1)[0],
      traits: rank('traits', 3),
      uses: rank('uses', 3),
      nearest: nearest[0].row.name,
    };
  }
  return { inspect, suggest };
})();
