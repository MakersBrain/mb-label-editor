// SPDX-License-Identifier: AGPL-3.0-or-later
/** Value helpers shared by the inspector sections. */

/** A colour input needs a hex value; text without a colour prints black. */
export const defaultInk = '#000000';
/** A field's number, or 0 when the text is not one. */
export const number = (value: string) => (Number.isFinite(Number(value)) ? Number(value) : 0);
/** Millimetres rounded to the hundredth the fields show. */
export const millimetres = (value: number) => Math.round(value * 100) / 100;
