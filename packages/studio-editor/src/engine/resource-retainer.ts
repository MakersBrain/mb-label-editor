// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What the editor tells the engine to keep (story E2-47, the E2-42 record's D3): the hashes of every resource and
 * embedded font that its open documents and running jobs use, sent to `Engine.retainResources`, so that a closed
 * document's images are freed and the stores stay under their ceiling.
 *
 * - **When a document is closed or replaced** (one opened, created or imported, a working copy started or ended), the
 *   list goes at once, before any call for the next document: the store frees the old document's bytes before the new
 *   one's are put, and WebAssembly memory, which never shrinks, reuses them. Each open document has a session
 *   (`EditorStore.documentSession`), and the retainer sends the list in the same turn as it sees one change: where the
 *   app reports the change (`changed`), and before any call through the SDK it wraps (`wrap`), whichever comes first.
 *   The engine runs calls in the order they are posted, so calls posted before the list still find their resources.
 * - **Edits inside an open document** (an image or font replaced or deleted) send it at most once a second.
 * - **Running jobs** hold their documents (`holdResources`) until they end, so a list sent meanwhile keeps what their
 *   next calls name. A job that holds nothing still gives the same output: a call that names a dropped hash puts its
 *   bytes again.
 *
 * A list that fails (the worker stopped, say) is sent again on the next change. Only hashes of 64 lower-case hex
 * digits are listed: the engine refuses a list with another, and stores nothing under one.
 */

/** A document the editor has open: its session changes when another document replaces it. */
export interface OpenDocument {
  readonly session: unknown;
  readonly document: unknown;
}

/** What `createResourceRetainer` takes. */
export interface ResourceRetainerOptions {
  /**
   * Sends the list to the engine: `Engine.retainResources`, in both hosts. Posts in the turn it is called, so that it
   * runs before any call made after it. `undefined` where there is no engine yet: nothing is sent, and the next change
   * tries again.
   */
  retain(keep: string[]): Promise<void> | undefined;
  /** The most often an edit inside an open document sends the list, in milliseconds. Default: 1,000. */
  interval?: number;
}

export interface ResourceRetainer {
  /** Adds an open document, read through `source` each time; the returned function closes it. */
  open(source: () => OpenDocument | undefined): () => void;
  /** An open document changed: the list goes at once if a session changed, else within `interval`. */
  changed(): void;
  /** Holds the resources of a running job's documents until the returned function is called. */
  hold(documents: unknown): () => void;
  /**
   * `sdk` with every method but `retainResources` sending the list first where a session changed, and with what
   * `holdResources` finds. The methods must not read `this`.
   */
  wrap<T extends object>(sdk: T): T;
  /** Stops the timer. */
  dispose(): void;
}

const SHA256 = /^[0-9a-f]{64}$/;
const HOLDER: unique symbol = Symbol.for('makersbrain.studio.resource-holder');
type Holder = { [HOLDER]?: (documents: unknown) => () => void };

/**
 * The SHA-256 of every resource and embedded font in `value`: each `sha256` of 64 lower-case hex digits in its plain
 * objects and arrays, added to `into`. Bytes and other objects are not read.
 */
export function documentHashes(value: unknown, into = new Set<string>()): Set<string> {
  const visit = (item: unknown) => {
    if (typeof item !== 'object' || item === null || ArrayBuffer.isView(item)) return;
    if (Array.isArray(item)) {
      for (const entry of item) visit(entry);
      return;
    }
    const prototype = Object.getPrototypeOf(item) as unknown;
    if (prototype !== Object.prototype && prototype !== null) return;
    for (const [key, entry] of Object.entries(item)) {
      if (key === 'sha256' && typeof entry === 'string' && SHA256.test(entry)) into.add(entry);
      else visit(entry);
    }
  };
  visit(value);
  return into;
}

/**
 * Holds the resources of `documents` for a running job, where `target` is an SDK the retainer wrapped; elsewhere does
 * nothing. Call the returned function when the job ends, however it ends.
 */
export function holdResources(target: unknown, documents: unknown): () => void {
  const hold = (target as Holder | undefined)?.[HOLDER];
  return typeof hold === 'function' ? hold(documents) : () => {};
}

export function createResourceRetainer(options: ResourceRetainerOptions): ResourceRetainer {
  const { retain, interval = 1_000 } = options;
  const sources = new Set<() => OpenDocument | undefined>();
  const held = new Map<number, Set<string>>();
  let holds = 0;
  /**
   * The sessions and the list last sent; `undefined` after a list failed or found no engine. A new engine holds
   * nothing, as if it had been sent an empty list with no document open.
   */
  let sent: { sessions: Map<() => OpenDocument | undefined, unknown>; keep: Set<string> } | undefined = {
    sessions: new Map(),
    keep: new Set(),
  };
  let timer: ReturnType<typeof setTimeout> | undefined;

  const sessions = () => new Map([...sources].map((source) => [source, source()?.session]));
  const sessionsChanged = () => {
    if (!sent) return true;
    const now = sessions();
    if (now.size !== sent.sessions.size) return true;
    for (const [source, session] of now)
      if (!sent.sessions.has(source) || sent.sessions.get(source) !== session) return true;
    return false;
  };
  const keepList = () => {
    const keep = new Set<string>();
    for (const source of sources) documentHashes(source()?.document, keep);
    for (const hashes of held.values()) for (const hash of hashes) keep.add(hash);
    return keep;
  };
  const same = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((hash) => b.has(hash));
  const send = (force: boolean) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const keep = keepList();
    if (!force && sent && same(sent.keep, keep)) return;
    const pending = retain([...keep].sort());
    if (!pending) {
      sent = undefined;
      return;
    }
    const record = { sessions: sessions(), keep };
    sent = record;
    pending.catch(() => {
      // Sent again on the next change.
      if (sent === record) sent = undefined;
    });
  };
  const changed = () => {
    if (sessionsChanged()) send(true);
    else timer ??= setTimeout(() => send(false), interval);
  };
  const hold = (documents: unknown) => {
    const id = ++holds;
    held.set(id, documentHashes(documents));
    return () => {
      if (held.delete(id)) changed();
    };
  };
  return {
    open(source) {
      sources.add(source);
      changed();
      return () => {
        if (sources.delete(source)) changed();
      };
    },
    changed,
    hold,
    wrap<T extends object>(sdk: T): T {
      const wrapped: Record<string | symbol, unknown> = {};
      for (const [name, member] of Object.entries(sdk)) {
        wrapped[name] =
          typeof member === 'function' && name !== 'retainResources'
            ? (...args: unknown[]) => {
                // Before the call is posted: the engine frees the old document's bytes before it runs.
                if (sessionsChanged()) send(true);
                return (member as (...input: unknown[]) => unknown)(...args);
              }
            : member;
      }
      wrapped[HOLDER] = hold;
      return wrapped as T;
    },
    dispose() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}
