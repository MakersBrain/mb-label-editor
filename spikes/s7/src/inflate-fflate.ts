// SPDX-License-Identifier: AGPL-3.0-or-later
import { Inflate } from 'fflate';
import { refuse, SLICE, type Details } from './package-reader.ts';

/**
 * P11 with fflate's `Inflate`, fed in slices. fflate does not say how many input bytes the stream used, so this cannot
 * see bytes left after the final block: `deflate-trailing-bytes.mbs` is accepted (evidence/probes.jsonl).
 */
export function inflateFflate(raw: Uint8Array, size: number, item: Details) {
  const out = new Uint8Array(size);
  let produced = 0;
  let ended = false;
  let over = false;
  const inflate = new Inflate((chunk, final) => {
    if (produced + chunk.length > size) over = true;
    else out.set(chunk, produced);
    produced += chunk.length;
    if (final) ended = true;
  });
  try {
    for (let at = 0; at < raw.length && !over && !ended; at += SLICE)
      inflate.push(raw.subarray(at, at + SLICE), at + SLICE >= raw.length);
  } catch {
    if (over) throw refuse('package.size_mismatch', item);
    throw refuse('package.malformed', item);
  }
  if (over) throw refuse('package.size_mismatch', item);
  if (!ended) throw refuse('package.malformed', item);
  return produced === size ? out : out.subarray(0, produced);
}
