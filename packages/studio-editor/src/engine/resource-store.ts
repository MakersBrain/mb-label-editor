// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Each resource sent to the engine worker once (story E2-31). A document carries its artwork and embedded fonts as
 * base64 in `resources[]` and `fonts[]` (`data`, or `dataBase64` in a canonical v5 document), with their `sha256`; a
 * call of the document methods would copy every one of them into the worker again, and a materialized record would
 * copy them back. Instead the page keeps the set of resources the worker holds (`createResourceSender`) and the worker
 * keeps their data in a store keyed by SHA-256 (`createResourceStore`):
 *
 * - **Page to worker.** The page empties the data of each resource it shares and lists where it emptied it, with the
 *   store key. A resource the worker does not hold yet goes once, as a put beside the arguments of the call that
 *   first needs it; a later call carries only the key. Before it calls the adapter, the worker stores the puts and
 *   writes each listed resource's data back from its store. For the methods the caller names, a byte argument of
 *   64 KiB or more is shared the same way, under the SHA-256 of a copy the page takes when the call is made: the PDF
 *   that the La Poste workflow passes to `inspectLaPoste` and then to every `laPosteSlotDocument`.
 * - **Worker to page.** In a result, the worker empties the data of each resource that equals the data the call's
 *   arguments shared under the same `sha256` (a materialized record keeps the template's artwork), and lists it; the
 *   page writes it back from the arguments it sent. A resource the worker made (a La Poste stamp) comes back whole.
 * - **A key the worker lacks.** The worker's store has a size cap and drops the resource used longest ago. A call
 *   that names a key the store lacks fails with `resource.missing` before the adapter runs; the page forgets the keys
 *   of that call, puts them again and retries once. A key that another failed call has already put again since this
 *   call was shared is not forgotten twice, so calls that fail together put each resource again once. A new worker
 *   starts empty, and the page gives it a new sender, which holds nothing (E2-32).
 *
 * A resource's `sha256` is what its document says, not checked here (the module checks it, as today). So a key
 * stands for the exact text the page put under it: the page shares a resource only when its data is the text it put
 * under that key, and sends a resource whose data differs, which only a damaged document has, as it is. A key is
 * never put twice with two texts: when the page drops a key from its own capped set, it puts that hash under a new
 * key the next time. The worker keeps the first data put under a key. Every output is the one the module gives today.
 *
 * E2-35 replaces the worker's store with the Studio module's own (`putResource`, `docs/engine-api.md`).
 */
import type { EngineError } from './engine.js';

/** Where a value is in a call's arguments or result: array indices and object keys, from the top. */
export type WirePath = (string | number)[];
/** A resource whose data was emptied at `path`: the store key that holds it. */
export interface WireResource {
  path: WirePath;
  key: string;
}
/** Data the worker stores under `key` before the call runs. */
export interface WirePut {
  key: string;
  data: string | Uint8Array;
}
/** What a call posts beside its arguments: the data put, and where the arguments' shared data was emptied. */
export interface WireResources {
  puts: WirePut[];
  shared: WireResource[];
}

/** The code of a call that names a key the worker's store lacks. */
export const RESOURCE_MISSING = 'resource.missing';
/** The size cap of each side's store, in characters of base64 text and bytes. E2-42 measures what it should be. */
export const RESOURCE_STORE_BUDGET = 128 * 1024 * 1024;
/** Base64 text shorter than this travels as it is: its key and path would weigh about as much. */
const MIN_SHARED_TEXT = 512;
/** A byte argument shorter than this travels as it is: hashing it costs more than copying it. */
const MIN_SHARED_BYTES = 64 * 1024;
const RESOURCE_LISTS = new Set(['resources', 'fonts']);
const DATA_KEYS = ['data', 'dataBase64'] as const;
const SHA256 = /^[0-9a-f]{64}$/;
const BYTES = 'bytes:';

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
};

/** A JSON pointer of `path`, cut to the 256 characters `isEngineError` allows a field. */
function pointer(path: WirePath): string | undefined {
  const field = path.map((step) => `/${String(step).replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');
  return field.length <= 256 ? field : undefined;
}
export function resourceMissingError(path: WirePath): EngineError {
  const field = pointer(path);
  return {
    version: 1,
    code: RESOURCE_MISSING,
    message: 'A resource the call refers to is not in the engine worker.',
    ...(field && { details: { field } }),
  };
}

/** A text resource in a value: the object that names it, the key of its data, and where that data is. */
interface TextResource {
  owner: Record<string, unknown>;
  dataKey: (typeof DATA_KEYS)[number];
  sha256: string;
  data: string;
  path: WirePath;
}

/**
 * Each resource of `resources[]` and `fonts[]` in `value`, at any depth, whose `sha256` is 64 lower-case hex digits
 * and whose data is base64 text of at least `minLength` characters.
 */
function textResources(value: unknown, minLength: number, found: TextResource[] = [], path: WirePath = []) {
  if (Array.isArray(value)) value.forEach((item, index) => textResources(item, minLength, found, [...path, index]));
  else if (isPlainObject(value))
    for (const key of Object.keys(value)) {
      const item = value[key];
      if (RESOURCE_LISTS.has(key) && Array.isArray(item))
        item.forEach((entry, index) => {
          if (!isPlainObject(entry) || typeof entry.sha256 !== 'string' || !SHA256.test(entry.sha256)) return;
          for (const dataKey of DATA_KEYS) {
            const data = entry[dataKey];
            if (typeof data === 'string' && data.length >= minLength)
              found.push({ owner: entry, dataKey, sha256: entry.sha256, data, path: [...path, key, index, dataKey] });
          }
        });
      else textResources(item, minLength, found, [...path, key]);
    }
  return found;
}

/** Each byte argument of at least `MIN_SHARED_BYTES` in `value`, in arrays and plain objects, with its parent. */
function byteArguments(
  value: unknown,
  found: { parent: Record<string | number, unknown>; step: string | number; path: WirePath }[] = [],
  path: WirePath = [],
) {
  const visit = (parent: Record<string | number, unknown>, step: string | number) => {
    const item = parent[step];
    if (item instanceof Uint8Array) {
      if (item.byteLength >= MIN_SHARED_BYTES) found.push({ parent, step, path: [...path, step] });
    } else byteArguments(item, found, [...path, step]);
  };
  if (Array.isArray(value)) value.forEach((_, index) => visit(value as unknown as Record<number, unknown>, index));
  else if (isPlainObject(value)) for (const key of Object.keys(value)) visit(value, key);
  return found;
}

function at(
  value: unknown,
  path: WirePath,
): { parent: Record<string | number, unknown>; step: string | number } | undefined {
  let parent = value;
  for (const step of path.slice(0, -1))
    parent =
      typeof parent === 'object' && parent !== null ? (parent as Record<string | number, unknown>)[step] : undefined;
  const step = path.at(-1);
  if (typeof parent !== 'object' || parent === null || step === undefined) return undefined;
  return { parent: parent as Record<string | number, unknown>, step };
}

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
const sizeOf = (data: string | Uint8Array) => (typeof data === 'string' ? data.length : data.byteLength);

/** Entries by key, oldest use first, within a total size. */
class Lru<V> {
  readonly #entries = new Map<string, { value: V; size: number }>();
  readonly #budget: number;
  #total = 0;
  constructor(budget: number) {
    this.#budget = budget;
  }
  get(key: string): V | undefined {
    const entry = this.#entries.get(key);
    if (!entry) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.value;
  }
  /** The value of `key`, without counting it as a use. */
  peek(key: string): V | undefined {
    return this.#entries.get(key)?.value;
  }
  has(key: string) {
    return this.#entries.has(key);
  }
  set(key: string, value: V, size: number) {
    this.delete(key);
    this.#entries.set(key, { value, size });
    this.#total += size;
  }
  delete(key: string) {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    this.#total -= entry.size;
  }
  /** Drops the oldest entries until the total fits, except those in `keep`; returns the keys dropped. */
  trim(keep: ReadonlySet<string>): string[] {
    const dropped: string[] = [];
    for (const key of this.#entries.keys()) {
      if (this.#total <= this.#budget) break;
      if (keep.has(key)) continue;
      dropped.push(key);
      this.delete(key);
    }
    return dropped;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Page

/** One call's arguments, ready to post: shared data emptied, the puts and the list beside them. */
export interface SharedCall {
  resources: WireResources;
  /** The data of every key the call shares, to write a result's emptied resources back. */
  local: Map<string, string | Uint8Array>;
  /** The order of this share among the sender's shares, for `forget`. */
  serial: number;
}
/** The page's side: the keys it believes the worker holds. */
export interface ResourceSender {
  /**
   * The SHA-256 of each byte argument of 64 KiB or more in `args`, by path (JSON of the path), or `undefined` when
   * `args` has none, so that a call without one posts in the turn it is made. It first replaces each such argument in
   * `args` (a copy the caller owns) with a copy of its bytes, and hashes that copy, so bytes the caller changes later
   * reach neither the hash nor the store. Asynchronous: the caller awaits it before `share`, which must post in the
   * same turn as it decides. Only byte arguments that `digest` hashed are shared.
   */
  digest(args: unknown): Promise<Map<string, string>> | undefined;
  /**
   * Empties, in `args` (a copy the caller owns), the data of each resource the call shares, and returns what to post
   * beside it. Each resource the worker is not believed to hold becomes a put, and is then believed held: post the
   * call in the same turn.
   */
  share(args: unknown, digests: Map<string, string>): SharedCall;
  /**
   * Forgets that the worker holds `keys`, after `resource.missing` for the share of serial `serial`, so the next call
   * puts them again. A key put by a later share (another failed call's retry) is kept: that put is on its way.
   */
  forget(keys: Iterable<string>, serial: number): void;
  /** Writes back, in a result, the data the worker emptied, from the arguments of its call. */
  restore(value: unknown, shared: WireResource[], local: Map<string, string | Uint8Array>): void;
}

export function createResourceSender(budget = RESOURCE_STORE_BUDGET): ResourceSender {
  // A text key's data is kept to compare a resource's data with what was put under its hash; a byte key's hash is
  // the page's own, so only its size is kept.
  const held = new Lru<{ data?: string; serial: number }>(budget);
  let serials = 0;
  const generations = new Map<string, number>();
  const textKey = (sha256: string) => {
    const generation = generations.get(sha256);
    return generation ? `${sha256}.${generation}` : sha256;
  };
  // A text key the page stops holding is never put again: the worker may still hold it, maybe for a call in flight,
  // so the hash goes under a new key next time. A byte key is the hash of the bytes themselves, and can be reused.
  // A key that is no longer its hash's current one was retired already.
  const retire = (key: string) => {
    if (key.startsWith(BYTES)) return;
    const sha256 = key.slice(0, 64);
    if (key === textKey(sha256)) generations.set(sha256, (generations.get(sha256) ?? 0) + 1);
  };
  return {
    digest(args) {
      const subtle = globalThis.crypto?.subtle;
      const found = subtle ? byteArguments(args) : [];
      if (!subtle || !found.length) return undefined;
      // Copied in this turn, before anything else runs: the hash, the put and the call all read this copy.
      const copies = found.map(({ parent, step, path }) => {
        const bytes = (parent[step] as Uint8Array).slice();
        parent[step] = bytes;
        return { path, bytes };
      });
      return (async () => {
        const digests = new Map<string, string>();
        for (const { path, bytes } of copies) {
          // Bytes `digest` refuses travel as they are.
          const digest = await subtle.digest('SHA-256', bytes).catch(() => undefined);
          if (digest) digests.set(JSON.stringify(path), hex(digest));
        }
        return digests;
      })();
    },
    share(args, digests) {
      const serial = ++serials;
      const puts: WirePut[] = [];
      const shared: WireResource[] = [];
      const local = new Map<string, string | Uint8Array>();
      const use = (key: string, data: string | Uint8Array, path: WirePath, put: () => void) => {
        if (!local.has(key)) {
          local.set(key, data);
          if (!held.has(key)) {
            put();
            puts.push({ key, data });
          }
        }
        held.get(key);
        shared.push({ path, key });
      };
      for (const resource of textResources(args, MIN_SHARED_TEXT)) {
        const key = textKey(resource.sha256);
        const own = local.get(key) ?? held.peek(key)?.data;
        // Another text under a hash already put: a damaged document, sent as it is.
        if (own !== undefined && own !== resource.data) continue;
        use(key, resource.data, resource.path, () =>
          held.set(key, { data: resource.data, serial }, resource.data.length),
        );
        resource.owner[resource.dataKey] = '';
      }
      for (const { parent, step, path } of byteArguments(args)) {
        const digest = digests.get(JSON.stringify(path));
        if (!digest) continue;
        const bytes = parent[step] as Uint8Array;
        const key = BYTES + digest;
        use(key, bytes, path, () => held.set(key, { serial }, bytes.byteLength));
        parent[step] = new Uint8Array(0);
      }
      held.trim(new Set(local.keys())).forEach(retire);
      return { resources: { puts, shared }, local, serial };
    },
    forget(keys, serial) {
      for (const key of keys) {
        const entry = held.peek(key);
        if (entry && entry.serial > serial) continue;
        held.delete(key);
        retire(key);
      }
    },
    restore(value, shared, local) {
      for (const { path, key } of shared) {
        const data = local.get(key);
        const place = at(value, path);
        if (data === undefined || !place) throw new Error('The engine worker emptied a resource it was not sent.');
        place.parent[place.step] = data;
      }
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Worker

/** What a call shared, for `strip`: the data of each of its text resources, by `sha256`. */
export interface ReceivedCall {
  text: Map<string, { key: string; data: string }>;
}
/** The worker's side: the data of each key put, within a size cap. */
export interface ResourceStore {
  /**
   * Stores `resources.puts` and writes each shared resource's data back into `args`. Throws `resource.missing` for a
   * key the store lacks, before anything else reads the arguments.
   */
  receive(args: unknown, resources: WireResources): ReceivedCall;
  /** Empties, in `value` (a result the worker owns), each resource the call shared with the same data; lists them. */
  strip(value: unknown, call: ReceivedCall): WireResource[];
}

export function createResourceStore(budget = RESOURCE_STORE_BUDGET): ResourceStore {
  const store = new Lru<string | Uint8Array>(budget);
  return {
    receive(args, { puts, shared }) {
      for (const { key, data } of puts) if (!store.has(key)) store.set(key, data, sizeOf(data));
      const text = new Map<string, { key: string; data: string }>();
      const used = new Set<string>();
      for (const { path, key } of shared) {
        const data = store.get(key);
        const place = at(args, path);
        if (data === undefined || !place) throw resourceMissingError(path);
        used.add(key);
        // The module may keep nothing it is given, but a result's bytes are transferred: never hand it the store's.
        place.parent[place.step] = typeof data === 'string' ? data : data.slice();
        const owner = typeof data === 'string' ? at(args, path.slice(0, -1)) : undefined;
        const sha256 = owner && (owner.parent[owner.step] as Record<string, unknown> | undefined)?.sha256;
        if (typeof data === 'string' && typeof sha256 === 'string') text.set(sha256, { key, data });
      }
      store.trim(used);
      return { text };
    },
    strip(value, { text }) {
      const stripped: WireResource[] = [];
      if (!text.size) return stripped;
      for (const resource of textResources(value, MIN_SHARED_TEXT)) {
        const sent = text.get(resource.sha256);
        if (sent?.data !== resource.data) continue;
        resource.owner[resource.dataKey] = '';
        stripped.push({ path: resource.path, key: sent.key });
      }
      return stripped;
    },
  };
}
