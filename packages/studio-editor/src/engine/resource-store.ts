// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Each resource sent to the engine worker once (story E2-31), and into the Studio module once (story E2-35). A
 * document carries its artwork and embedded fonts as base64 in `resources[]` and `fonts[]` (`data`, or `dataBase64`
 * in a canonical v5 document), with their `sha256`; a call of the document methods would copy every one of them into
 * the worker and into WebAssembly again, have the module hash each again, and a materialized record would copy them
 * back. Instead the page keeps the set of resources the worker holds (`createResourceSender`), and the worker puts
 * each into the Studio module's own store, keyed by SHA-256 (`createResourceStore`, over the module's `putResource`):
 *
 * - **Page to worker.** The page empties the data of each resource it shares and lists where it emptied it, with the
 *   store key. A resource the worker does not hold yet goes once, as a put beside the arguments of the call that
 *   first needs it; a later call carries only the key. Before it calls the adapter, the worker puts each put's bytes
 *   into the module, which hashes them once, and leaves each listed resource's data empty: the module reads an empty
 *   `dataBase64` from its store, so only the document's structure enters WebAssembly. For the methods the caller
 *   names, a byte argument of 64 KiB or more is shared the same way, under the SHA-256 of a copy the page takes when
 *   the call is made: the PDF that the La Poste workflow passes to `inspectLaPoste` and then to every
 *   `laPosteSlotDocument`. The module has no store for those, so the worker keeps them and writes them back.
 * - **What the module refuses.** Data that is not canonical base64 (padded, no line breaks, no `data:` prefix), or
 *   whose bytes the module refuses (`resource.hash_mismatch`, `resource.too_large`), the worker keeps as the page put
 *   it, and writes back into each call that names it, so the module reads the document as it would have read it
 *   with its data, and gives the same error.
 * - **Worker to page.** In a result, a resource whose data the module left empty and whose `sha256` this call shared
 *   (a materialized record keeps the template's artwork) is listed with its key, and so is one whose data equals the
 *   data the worker wrote back under the same `sha256`, which the worker empties; the page writes each back from the
 *   arguments it sent. A resource the worker made (a La Poste stamp) comes back whole.
 * - **What the stores keep** (story E2-47). The module's store keeps what is put into it until `retainResources`
 *   leaves its hash out, and refuses a put past its ceiling (256 MiB) with `resource.store_full`, which the worker
 *   keeps as the other refusals. A retain the module accepts makes the worker forget each key whose hash it drops
 *   (`ResourceStore.retain`), so the worker never counts as held a hash the module lacks, and drop each refusal for a
 *   full store, so the next call that names it puts it again; the page then forgets those keys too
 *   (`ResourceSender.retain`). What the worker keeps of its own has a size cap and drops the entry used longest ago.
 * - **A key the worker lacks.** A call that names a key the worker lacks fails with `resource.missing` before the
 *   adapter runs; the page forgets the keys of that call, puts them again and retries once. A key that another
 *   failed call has already put again since this call was shared is not forgotten twice, so calls that fail together
 *   put each resource again once. A module that answers `resource.missing` for a resource the call left to its store
 *   fails the call the same way, with the field of the page's data. One that answers it for data the page did not
 *   empty (a version 5 document that names stored bytes itself) gives the document's own error: the page retries only
 *   a `resource.missing` whose field is the path of data it shared, and passes any other on as it is. A new worker
 *   starts empty, and the page gives it a new sender, which holds nothing (E2-32).
 *
 * A resource's `sha256` is what its document says, not checked on the page (the module checks it). So a key stands
 * for the exact text the page put under it: the page shares a resource only when its data is the text it put under
 * that key, and sends a resource whose data differs, which only a damaged document has, as it is. A key is never put
 * twice with two texts: when the page drops a key from its own capped set, it puts that hash under a new key the next
 * time. The module holds the bytes of a hash once, and accepts the same bytes under it again without hashing them;
 * the worker does not put them again under the new key at all when their SHA-256, which it computes only for a hash
 * the module already holds, is that hash (story E2-46), so a resource the page sends again takes no more WebAssembly
 * memory.
 *
 * Every output is the one the module gives the document with its data, with two exceptions. A JSON syntax error after
 * an emptied resource reports the column of the shorter text the module was given. And the module's 16 MiB input
 * limit counts the base64 of the resources it reads from its store, but not other data the page empties: the copy of
 * each embedded font's data in the editor-state extension (`editor-metadata.ts`), whose `fonts[]` the page shares
 * too, so a document near the limit with embedded fonts may pass where it failed. The resources the adapter makes in
 * the worker for a thermal render (the SVG of a fitted QR code or of text runs, `thermal-svg.ts`) carry their data,
 * so the module hashes them on every call.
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
/**
 * The size cap of the page's set of keys, in characters of base64 text and bytes, and of what the worker keeps of its
 * own (the byte arguments and the data the module refused). E2-42 measures what it should be.
 */
export const RESOURCE_STORE_BUDGET = 128 * 1024 * 1024;
/**
 * Base64 text shorter than this travels as it is. Every resource with data is shared, however short, so that the
 * module hashes each resource once (story E2-35): a short one's key and path weigh about as much as its data.
 */
const MIN_SHARED_TEXT = 1;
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
    // The Studio module's message for the code (story E2-35), so the page shows one message for either.
    message: 'A resource the call refers to is not in the label engine.',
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
 * and whose data is base64 text of at least `minLength` characters. The `dataBase64` of a resource in an object whose
 * numeric `version` is below 5 is left out: the module reads only a version 5 document's empty `dataBase64` from its
 * store, and a version 4 one's as an empty resource. The editor's own document, version 4 too, names its data `data`.
 */
function textResources(value: unknown, minLength: number, found: TextResource[] = [], path: WirePath = []) {
  if (Array.isArray(value)) value.forEach((item, index) => textResources(item, minLength, found, [...path, index]));
  else if (isPlainObject(value)) {
    const readsStore = !(typeof value.version === 'number' && value.version < 5);
    for (const key of Object.keys(value)) {
      const item = value[key];
      if (RESOURCE_LISTS.has(key) && Array.isArray(item))
        item.forEach((entry, index) => {
          if (!isPlainObject(entry) || typeof entry.sha256 !== 'string' || !SHA256.test(entry.sha256)) return;
          for (const dataKey of DATA_KEYS) {
            if (dataKey === 'dataBase64' && !readsStore) continue;
            const data = entry[dataKey];
            if (typeof data === 'string' && data.length >= minLength)
              found.push({ owner: entry, dataKey, sha256: entry.sha256, data, path: [...path, key, index, dataKey] });
          }
        });
      else textResources(item, minLength, found, [...path, key]);
    }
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

/** Entries by key, oldest use first, within a total size. */
class Lru<V> {
  readonly #entries = new Map<string, { value: V; size: number }>();
  readonly #budget: number;
  #total = 0;
  constructor(budget: number) {
    this.#budget = budget;
  }
  keys() {
    return this.#entries.keys();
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
  /**
   * After the worker answered a `retainResources` of serial `serial` (story E2-47): forgets every text key whose hash
   * is not in `keep`, and the keys the worker `dropped`, so the next call that names one puts it again. A key put by a
   * later share is kept, as for `forget`: the worker ran the retain before that put. Byte keys are the worker's own,
   * which no retain drops.
   */
  retain(keep: ReadonlySet<string>, dropped: Iterable<string>, serial: number): void;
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
  const forget = (keys: Iterable<string>, serial: number) => {
    for (const key of keys) {
      const entry = held.peek(key);
      if (entry && entry.serial > serial) continue;
      held.delete(key);
      retire(key);
    }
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
    forget,
    retain(keep, dropped, serial) {
      const freed = [...held.keys()].filter((key) => !key.startsWith(BYTES) && !keep.has(key.slice(0, 64)));
      forget([...freed, ...dropped], serial);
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

/** The most bytes the module stores for one resource; it refuses more with `resource.too_large`. */
const MAX_RESOURCE_BYTES = 50 * 1024 * 1024;

/** The function of the Studio module that the worker's store puts each resource with (story E2-35). */
export interface ResourceModule {
  putResource(sha256: string, mediaType: string, bytes: Uint8Array): void;
}

/**
 * What a call shared, for `strip` and `missing`: by `sha256`, the key and the path of each resource left to the
 * module's store, and the data of each the worker wrote back.
 */
export interface ReceivedCall {
  stored: Map<string, { key: string; path: WirePath }>;
  text: Map<string, { key: string; data: string }>;
}
/** The worker's side: the keys whose bytes the module holds, and what the worker keeps of its own. */
export interface ResourceStore {
  /**
   * Puts `resources.puts` into the module, keeping what it refuses, and writes back into `args` the data of each shared
   * resource the module does not hold: the others it leaves empty, for the module to read from its store. Rejects
   * with `resource.missing` for a key it lacks, before anything else reads the arguments. A module that traps rejects,
   * as the module threw. It awaits only the SHA-256 of a put whose hash the module already holds.
   */
  receive(args: unknown, resources: WireResources): Promise<ReceivedCall>;
  /** Lists, in `value` (a result the worker owns), each resource the call shared, emptying the data written back. */
  strip(value: unknown, call: ReceivedCall): WireResource[];
  /**
   * The worker's own `resource.missing` for the resource of `sha256`, after the module answered `resource.missing`
   * for it, where `call` left that resource to the module's store: the page puts it again and retries. `undefined`
   * where the call did not, so the module's answer is the document's own. Either way the worker no longer counts
   * `sha256` as held, and where the call left it to the store no hash the call left there either: the page puts them
   * all again, and each goes into the module.
   */
  missing(call: ReceivedCall, sha256: string | undefined): EngineError | undefined;
  /**
   * After the module's `retainResources` kept only `keep` (story E2-47): forgets each text key and hash it dropped,
   * drops each key the module refused with `resource.store_full`, so the next put of it reaches the module, which may
   * have room again, and drops refused text whose hash is not in `keep`. Returns the keys dropped, for the page to
   * forget. Byte arguments stay: the module never held them.
   */
  retain(keep: ReadonlySet<string>): string[];
}

/** The module's refusal of a put past its store's ceiling (story E2-47). */
export const RESOURCE_STORE_FULL = 'resource.store_full';

const isResourceError = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  typeof (error as { code?: unknown }).code === 'string' &&
  (error as { code: string }).code.startsWith('resource.');

/**
 * The bytes of canonical base64 text, as the module decodes it: padded, with no other character and no stray bits.
 * Anything else, `undefined`: the worker sends that text to the module as it is, which reads it as it always did.
 */
function canonicalBytes(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (text.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return undefined;
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    return undefined;
  }
  if (btoa(binary) !== text) return undefined;
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** The SHA-256 of `bytes` as 64 lower-case hex digits, or `undefined` where `crypto.subtle` is missing or refuses. */
async function digest(bytes: Uint8Array<ArrayBuffer>): Promise<string | undefined> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return undefined;
  try {
    return hex(await subtle.digest('SHA-256', bytes));
  } catch {
    return undefined;
  }
}

/** The media type of the resource that owns the data at `path`: `mediaType` in a canonical document, else `mimeType`. */
function mediaTypeAt(args: unknown, path: WirePath): string {
  const owner = at(args, path.slice(0, -1));
  const resource = owner?.parent[owner.step] as Record<string, unknown> | undefined;
  const type = resource?.mediaType ?? resource?.mimeType;
  return typeof type === 'string' ? type : 'application/octet-stream';
}

/** The `sha256` of the resource that owns the data at `path`. */
function sha256At(args: unknown, path: WirePath): string | undefined {
  const owner = at(args, path.slice(0, -1));
  const sha256 = (owner?.parent[owner.step] as Record<string, unknown> | undefined)?.sha256;
  return typeof sha256 === 'string' ? sha256 : undefined;
}

export function createResourceStore(module: ResourceModule, budget = RESOURCE_STORE_BUDGET): ResourceStore {
  // The text keys whose bytes the module holds. A key names one text, so it never needs putting twice.
  const held = new Set<string>();
  // The hashes whose bytes the module holds. The page puts a hash under a new key once it has dropped the first from
  // its own set. When the SHA-256 of that put's bytes is the hash, they are the bytes the module holds, and the worker
  // skips the put, which would copy them into WebAssembly only for the module to compare them and free the copy (story
  // E2-46). Other bytes under a held hash, which only a damaged document has, are put, and the module refuses them as
  // before. A first put is not hashed here: the module hashes it.
  const hashes = new Set<string>();
  // The byte arguments, and the text the module refused, which the worker writes back itself.
  const kept = new Lru<string | Uint8Array>(budget);
  // The keys of `kept` the module refused with `resource.store_full`: a retain may free room for them.
  const full = new Set<string>();
  const put = async (key: string, data: string, mediaType: string) => {
    // Bytes over the module's limit are refused there; refused here, they never grow its memory.
    const bytes = (data.length / 4) * 3 - 2 > MAX_RESOURCE_BYTES ? undefined : canonicalBytes(data);
    if (bytes && bytes.byteLength <= MAX_RESOURCE_BYTES) {
      const sha256 = key.slice(0, 64);
      if (hashes.has(sha256) && (await digest(bytes)) === sha256) {
        held.add(key);
        return;
      }
      try {
        module.putResource(sha256, mediaType, bytes);
        hashes.add(sha256);
        held.add(key);
        return;
      } catch (error) {
        // A trap is not a refusal: the call fails with it.
        if (!isResourceError(error)) throw error;
        if ((error as { code: string }).code === RESOURCE_STORE_FULL) full.add(key);
      }
    }
    kept.set(key, data, data.length);
  };
  return {
    async receive(args, { puts, shared }) {
      for (const { key, data } of puts) {
        if (held.has(key) || kept.has(key)) continue;
        if (typeof data !== 'string') kept.set(key, data, data.byteLength);
        else await put(key, data, mediaTypeAt(args, shared.find((entry) => entry.key === key)?.path ?? []));
      }
      const stored: ReceivedCall['stored'] = new Map();
      const text = new Map<string, { key: string; data: string }>();
      const used = new Set<string>();
      for (const { path, key } of shared) {
        const place = at(args, path);
        if (!place) throw resourceMissingError(path);
        const sha256 = typeof place.parent[place.step] === 'string' ? sha256At(args, path) : undefined;
        if (held.has(key)) {
          // Left empty: the module reads it from its store.
          if (sha256 === undefined) throw resourceMissingError(path);
          stored.set(sha256, { key, path });
          continue;
        }
        const data = kept.get(key);
        if (data === undefined) throw resourceMissingError(path);
        used.add(key);
        // The module may keep nothing it is given, but a result's bytes are transferred: never hand it the store's.
        place.parent[place.step] = typeof data === 'string' ? data : data.slice();
        if (typeof data === 'string' && sha256 !== undefined) text.set(sha256, { key, data });
      }
      kept.trim(used);
      return { stored, text };
    },
    strip(value, { stored, text }) {
      const stripped: WireResource[] = [];
      if (!stored.size && !text.size) return stripped;
      for (const resource of textResources(value, 0)) {
        if (resource.data === '') {
          const key = stored.get(resource.sha256)?.key;
          if (key !== undefined) stripped.push({ path: resource.path, key });
          continue;
        }
        const sent = text.get(resource.sha256);
        if (sent?.data !== resource.data || resource.data.length < MIN_SHARED_TEXT) continue;
        resource.owner[resource.dataKey] = '';
        stripped.push({ path: resource.path, key: sent.key });
      }
      return stripped;
    },
    missing({ stored }, sha256) {
      if (sha256 === undefined) return undefined;
      // The module does not hold the hash: a put under the page's next key goes into it again.
      hashes.delete(sha256);
      const entry = stored.get(sha256);
      if (!entry) return undefined;
      // The page puts every resource of the call again, and the module may lack more than the one it named: each goes
      // into it again, not only that one.
      for (const hash of stored.keys()) hashes.delete(hash);
      return resourceMissingError(entry.path);
    },
    retain(keep) {
      const dropped: string[] = [];
      for (const key of held)
        if (!keep.has(key.slice(0, 64))) {
          held.delete(key);
          dropped.push(key);
        }
      for (const hash of hashes) if (!keep.has(hash)) hashes.delete(hash);
      for (const key of [...kept.keys()]) {
        if (key.startsWith(BYTES) || (keep.has(key.slice(0, 64)) && !full.has(key))) continue;
        kept.delete(key);
        dropped.push(key);
      }
      full.clear();
      return dropped;
    },
  };
}
