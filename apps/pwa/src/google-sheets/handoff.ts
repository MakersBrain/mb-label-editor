// SPDX-License-Identifier: AGPL-3.0-or-later
export type Cell = number | string | null;
export interface InventoryRow {
  row: number;
  name: string;
  sku: string;
  salesPrice: Cell;
  quantityOnHand: Cell;
  labelQuantity?: Cell;
}
export interface Snapshot {
  version: 1;
  type: 'inventory.preview' | 'inventory.print' | 'inventory.requested';
  requestId: string;
  tab: string;
  scope: 'selection' | 'sheet';
  rows: InventoryRow[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
const text = (value: unknown): value is string => typeof value === 'string' && value.length <= 1024;
const cell = (value: unknown) => value === null || text(value) || Number.isFinite(value);

export function validSnapshot(data: unknown, requestId: string): data is Snapshot {
  if (
    !isObject(data) ||
    Object.keys(data).length !== 6 ||
    !(
      data.type === 'inventory.preview' ||
      (data.tab === 'INVENTAIRE' &&
        ((data.type === 'inventory.print' && data.scope === 'selection') ||
          (data.type === 'inventory.requested' && data.scope === 'sheet')))
    ) ||
    data.version !== 1 ||
    data.requestId !== requestId ||
    !text(data.tab) ||
    !data.tab.trim() ||
    (data.scope !== 'selection' && data.scope !== 'sheet') ||
    !Array.isArray(data.rows) ||
    !data.rows.length ||
    data.rows.length > 100 ||
    Object.keys(data.rows).length !== data.rows.length
  )
    return false;
  let previous = 1;
  const alternate = Object.hasOwn(data.rows[0] ?? {}, 'labelQuantity');
  if (data.type !== 'inventory.preview' && !alternate) return false;
  for (const row of data.rows) {
    if (
      !isObject(row) ||
      Object.keys(row).length !== (alternate ? 6 : 5) ||
      typeof row.row !== 'number' ||
      !Number.isSafeInteger(row.row) ||
      row.row <= previous ||
      !text(row.name) ||
      !text(row.sku) ||
      !cell(row.salesPrice) ||
      !cell(row.quantityOnHand) ||
      (alternate && !cell(row.labelQuantity))
    )
      return false;
    previous = row.row;
  }
  // Measure only after checking every field and bounding the shape, including against cyclic messages.
  return new TextEncoder().encode(JSON.stringify(data)).length <= 256 * 1024;
}

const timeout = 45_000;
const retry = 'Relancez l’aperçu depuis Sheets ou utilisez l’import CSV.';

export function receiveSnapshot(
  approvedOrigins: string,
  imported: (snapshot: Snapshot) => void,
  failed: (message: string) => void,
) {
  const opener: Window | null = window.opener;
  const origins = approvedOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(origin));
  if (!origins.length) {
    failed('Aucune origine Sheets approuvée. Utilisez l’import CSV.');
    return;
  }
  if (!opener || opener === window || window.top !== window) {
    failed('Ouvrez cet aperçu depuis la boîte de dialogue Sheets. ' + retry);
    return;
  }

  let session: { origin: string; requestId: string; expiresAt: number } | undefined;
  const deadline = Date.now() + timeout;
  const timer = window.setTimeout(expire, timeout);
  function stop() {
    window.clearTimeout(timer);
    window.removeEventListener('message', receive);
  }
  function expire() {
    stop();
    failed('La connexion à Sheets a expiré. ' + retry);
  }
  function receive(event: MessageEvent<unknown>) {
    if (event.source !== opener || !origins.includes(event.origin)) return;
    const data = event.data;
    if (!isObject(data) || data.version !== 1 || typeof data.requestId !== 'string') return;
    const { requestId } = data;
    const now = Date.now();
    if (now >= (session?.expiresAt ?? deadline)) return expire();
    if (session && (event.origin !== session.origin || requestId !== session.requestId)) return;
    const reply = (type: string) => opener?.postMessage({ version: 1, type, requestId }, event.origin);
    if (data.type === 'inventory.hello') {
      if (
        Object.keys(data).length !== 4 ||
        !/^[a-f0-9]{32}$/.test(requestId) ||
        typeof data.expiresAt !== 'number' ||
        !Number.isSafeInteger(data.expiresAt) ||
        data.expiresAt <= now ||
        data.expiresAt > now + timeout
      )
        return;
      session ??= { origin: event.origin, requestId, expiresAt: Math.min(deadline, data.expiresAt) };
      reply('inventory.ready');
      return;
    }
    if (!session || !['inventory.preview', 'inventory.print', 'inventory.requested'].includes(String(data.type)))
      return;
    stop();
    if (!validSnapshot(data, session.requestId)) {
      reply('inventory.rejected');
      failed('Données de stock invalides ou trop volumineuses. ' + retry);
      return;
    }
    reply('inventory.received');
    imported(data);
  }
  window.addEventListener('message', receive);
  return stop;
}
