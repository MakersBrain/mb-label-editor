// SPDX-License-Identifier: AGPL-3.0-or-later
import { tr } from '../../locale.js';
export type Cell = number | string | null;
export interface InventoryRow {
  row: number;
  name: string;
  sku: string;
  salesPrice: Cell;
  quantityOnHand: Cell;
  labelQuantity?: Cell;
}
export interface InventorySnapshot {
  version: 1;
  type: `${'inventory' | 'labels'}.${'preview' | 'print' | 'requested'}`;
  requestId: string;
  tab: string;
  scope: 'selection' | 'sheet';
  rows: InventoryRow[];
}

export interface TemplateRef {
  source: 'library' | 'drive';
  id: string;
  title: string;
  fields: string[];
}
export interface MappedRow {
  row: number;
  values: string[];
  labelQuantity: Cell;
}
export interface MappedSnapshot {
  version: 2;
  type: 'labels.preview' | 'labels.print' | 'labels.requested';
  requestId: string;
  tab: string;
  scope: 'selection' | 'sheet';
  template: TemplateRef;
  rows: MappedRow[];
}
export type Snapshot = InventorySnapshot | MappedSnapshot;

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
const text = (value: unknown): value is string => typeof value === 'string' && value.length <= 1024;
const cell = (value: unknown) => value === null || text(value) || Number.isFinite(value);

// Reject sparse arrays and extra properties before walking any nested data.
function list(value: unknown, limit: number): value is unknown[] {
  if (!Array.isArray(value) || value.length > limit || Object.keys(value).length !== value.length) return false;
  for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i)) return false;
  return true;
}
export function validTemplate(value: unknown): value is TemplateRef {
  return (
    isObject(value) &&
    Object.keys(value).length === 4 &&
    (value.source === 'drive' || value.source === 'library') &&
    text(value.id) &&
    /^[\w-]{1,256}$/.test(value.id) &&
    text(value.title) &&
    !!value.title.trim() &&
    value.title.length <= 256 &&
    list(value.fields, 64) &&
    new Set(value.fields).size === value.fields.length &&
    value.fields.every(
      (field) =>
        text(field) &&
        field.trim() === field &&
        /^[^@{}|][^{}|]{0,127}$/.test(field) &&
        !['__proto__', 'constructor', 'prototype'].includes(field),
    )
  );
}

export function validSnapshot(data: unknown, requestId: string, addon = false): data is Snapshot {
  const prefix = addon ? 'labels.' : 'inventory.';
  if (
    !isObject(data) ||
    Object.keys(data).length !== (data.version === 2 ? 7 : 6) ||
    !(
      data.type === prefix + 'preview' ||
      ((addon || data.tab === 'INVENTAIRE') &&
        ((data.type === prefix + 'print' && data.scope === 'selection') ||
          (data.type === prefix + 'requested' && data.scope === 'sheet')))
    ) ||
    (data.version !== 1 && !(addon && data.version === 2 && validTemplate(data.template))) ||
    data.requestId !== requestId ||
    !text(data.tab) ||
    !data.tab.trim() ||
    (data.scope !== 'selection' && data.scope !== 'sheet') ||
    !list(data.rows, 100) ||
    !data.rows.length
  )
    return false;
  let previous = 1;
  const template = data.version === 2 ? (data.template as TemplateRef) : undefined;
  const alternate = Object.hasOwn(data.rows[0] ?? {}, 'labelQuantity');
  if (data.type !== 'inventory.preview' && !alternate) return false;
  for (const row of data.rows) {
    if (!isObject(row) || typeof row.row !== 'number' || !Number.isSafeInteger(row.row) || row.row <= previous)
      return false;
    previous = row.row;
    if (template) {
      if (
        Object.keys(row).length !== 3 ||
        !cell(row.labelQuantity) ||
        !list(row.values, template.fields.length) ||
        row.values.length !== template.fields.length ||
        !row.values.every(text)
      )
        return false;
    } else if (
      Object.keys(row).length !== (alternate ? 6 : 5) ||
      !text(row.name) ||
      !text(row.sku) ||
      !cell(row.salesPrice) ||
      !cell(row.quantityOnHand) ||
      (addon && row.quantityOnHand !== null) ||
      (alternate && !cell(row.labelQuantity))
    )
      return false;
  }
  // Measure only after checking every field and bounding the shape, including against cyclic messages.
  return new TextEncoder().encode(JSON.stringify(data)).length <= 256 * 1024;
}

const approved = (list: string) =>
  list
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(origin));
const timeout = 45_000;
const retry = tr(
  'Restart the preview from Sheets or import a CSV file.',
  'Relancez l’aperçu depuis Sheets ou utilisez l’import CSV.',
);

export function receiveSnapshot(
  approvedOrigins: string,
  addonOrigins: string,
  imported: (snapshot: Snapshot) => void,
  failed: (message: string) => void,
) {
  const opener: Window | null = window.opener;
  const inventory = approved(approvedOrigins);
  const labels = approved(addonOrigins);
  if (!inventory.length && !labels.length) {
    failed(
      tr('No Sheets origin is approved. Import a CSV file.', 'Aucune origine Sheets approuvée. Utilisez l’import CSV.'),
    );
    return;
  }
  if (!opener || opener === window || window.top !== window) {
    failed(
      tr('Open this preview from the Sheets dialog. ', 'Ouvrez cet aperçu depuis la boîte de dialogue Sheets. ') +
        retry,
    );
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
    failed(tr('The Sheets connection timed out. ', 'La connexion à Sheets a expiré. ') + retry);
  }
  function receive(event: MessageEvent<unknown>) {
    if (event.source !== opener || !(inventory.includes(event.origin) || labels.includes(event.origin))) return;
    const data = event.data;
    if (!isObject(data) || typeof data.requestId !== 'string') return;
    const { requestId } = data;
    const now = Date.now();
    if (now >= (session?.expiresAt ?? deadline)) return expire();
    if (session && (event.origin !== session.origin || requestId !== session.requestId)) return;
    const reply = (type: string) => opener?.postMessage({ version: 1, type, requestId }, event.origin);
    if (data.type === 'inventory.hello') {
      if (
        data.version !== 1 ||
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
    if (!session || typeof data.type !== 'string') return;
    const addon = data.type.startsWith('labels.');
    stop();
    if (!(addon ? labels : inventory).includes(event.origin) || !validSnapshot(data, session.requestId, addon)) {
      reply('inventory.rejected');
      failed(
        tr('Inventory data is invalid or too large. ', 'Données de stock invalides ou trop volumineuses. ') + retry,
      );
      return;
    }
    reply('inventory.received');
    imported(data);
  }
  window.addEventListener('message', receive);
  return stop;
}

// The picker accepts no snapshot and sends no document, credentials or sample records.
export function connectPicker(
  origins: string,
  ready: (send: (template: TemplateRef) => void) => void,
  closed: (message: string) => void,
) {
  const opener: Window | null = window.opener;
  const allowed = approved(origins);
  let session: { origin: string; requestId: string } | undefined;
  let sent = false;
  let deadline = Date.now() + timeout;
  let timer = window.setTimeout(expire, timeout);
  function stop() {
    window.clearTimeout(timer);
    window.removeEventListener('message', receive);
    session = undefined;
  }
  function expire() {
    stop();
    closed(tr('Open Choose template again in Google Sheets.', 'Rouvrez Choisir un modèle dans Google Sheets.'));
  }
  function send(template: TemplateRef) {
    if (!session || !opener || opener.closed || Date.now() >= deadline) return expire();
    sent = true;
    opener.postMessage(
      { version: 1, type: 'labels.picker.selected', requestId: session.requestId, template },
      session.origin,
    );
    window.clearTimeout(timer);
    timer = window.setTimeout(expire, 5000);
  }
  function receive(event: MessageEvent<unknown>) {
    if (!opener || event.source !== opener || !allowed.includes(event.origin) || Date.now() >= deadline) return;
    const data = event.data;
    if (!isObject(data) || data.version !== 1 || typeof data.requestId !== 'string') return;
    const { requestId } = data;
    if (session && (session.origin !== event.origin || session.requestId !== requestId)) return;
    if (sent && data.type === 'labels.picker.received') {
      stop();
      closed(tr('Return to Sheets to save the mapping.', 'Revenez dans Sheets pour enregistrer les colonnes.'));
      window.close();
      return;
    }
    if (
      session ||
      data.type !== 'labels.picker.hello' ||
      Object.keys(data).length !== 4 ||
      !/^[a-f0-9]{32}$/.test(requestId) ||
      typeof data.expiresAt !== 'number' ||
      !Number.isSafeInteger(data.expiresAt) ||
      data.expiresAt <= Date.now() ||
      data.expiresAt > Date.now() + timeout
    )
      return;
    session = { origin: event.origin, requestId };
    window.clearTimeout(timer);
    deadline = data.expiresAt + 600000;
    timer = window.setTimeout(expire, deadline - Date.now());
    opener.postMessage({ version: 1, type: 'labels.picker.ready', requestId }, event.origin);
    ready(send);
  }
  if (!opener || opener === window || window.top !== window || !allowed.length) {
    expire();
    return;
  }
  window.addEventListener('message', receive);
  return stop;
}
