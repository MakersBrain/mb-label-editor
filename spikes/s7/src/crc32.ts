// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * CRC-32 (IEEE 802.3, the zip polynomial), slice-by-8 over eight 256-entry tables. Browsers expose no CRC-32, and a
 * stored entry must still be checked against the central directory's (P11 of schema/studio-package.md).
 */
const TABLES = new Int32Array(256 * 8);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  TABLES[n] = c;
}
for (let n = 0; n < 256; n++)
  for (let t = 1; t < 8; t++) {
    const previous = TABLES[(t - 1) * 256 + n];
    TABLES[t * 256 + n] = (previous >>> 8) ^ TABLES[previous & 0xff];
  }

/** Continues `crc` (the CRC-32 of the bytes before `data`, 0 to start) over `data`. */
export function crc32(data: Uint8Array, crc = 0): number {
  const t = TABLES;
  let c = ~crc;
  let i = 0;
  const end8 = data.length - (data.length % 8);
  for (; i < end8; i += 8) {
    c ^= data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24);
    c =
      t[1792 + (c & 0xff)] ^
      t[1536 + ((c >>> 8) & 0xff)] ^
      t[1280 + ((c >>> 16) & 0xff)] ^
      t[1024 + (c >>> 24)] ^
      t[768 + data[i + 4]] ^
      t[512 + data[i + 5]] ^
      t[256 + data[i + 6]] ^
      t[data[i + 7]];
  }
  for (; i < data.length; i++) c = t[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}
