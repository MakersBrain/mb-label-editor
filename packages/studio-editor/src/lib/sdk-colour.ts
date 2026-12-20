// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Colours as the printer SDK (document v5) stores them: `#rrggbb`.
 * The editor keeps whatever CSS colour the user chose; this is the printable part of it.
 */
const named: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  lime: '#00ff00',
  blue: '#0000ff',
  yellow: '#ffff00',
  cyan: '#00ffff',
  aqua: '#00ffff',
  magenta: '#ff00ff',
  fuchsia: '#ff00ff',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  maroon: '#800000',
  navy: '#000080',
  olive: '#808000',
  purple: '#800080',
  teal: '#008080',
  orange: '#ffa500',
};
const hex2 = (value: number) =>
  Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');

/**
 * `#rrggbb` for a CSS hex, `rgb()`/`rgba()` or common named colour; `undefined` for anything
 * else (including `none` and `transparent`), which the SDK then prints in its default black.
 * Alpha is dropped: element opacity is the printable form of transparency.
 */
export function sdkColour(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const text = value.trim().toLowerCase();
  if (named[text]) return named[text];
  let match = /^#([0-9a-f])([0-9a-f])([0-9a-f])([0-9a-f])?$/.exec(text);
  if (match) return `#${match[1]}${match[1]}${match[2]}${match[2]}${match[3]}${match[3]}`;
  match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(text);
  if (match) return `#${match[1]}`;
  match = /^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:\s*[,/]\s*[\d.]+%?)?\s*\)$/.exec(text);
  if (match) {
    const channel = (item: string) => (item.endsWith('%') ? (parseFloat(item) * 255) / 100 : parseFloat(item));
    return `#${hex2(channel(match[1]))}${hex2(channel(match[2]))}${hex2(channel(match[3]))}`;
  }
  return undefined;
}

/** Reads an SDK colour back; anything but `#rrggbb` is ignored. */
export function fromSdkColour(value: unknown): string | undefined {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : undefined;
}
