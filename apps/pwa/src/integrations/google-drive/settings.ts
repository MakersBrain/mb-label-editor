// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  sheetLayoutPreset,
  presetToDefinition,
  sha256,
  type EditorPreferences,
  type SheetPreferencesV1,
} from '@makersbrain/studio-editor';
import { libraryText as tr } from '../../locale.js';
import { DriveError } from './google.js';
import type { GoogleDriveService } from './index.js';
import type { DriveSession } from './session.svelte.js';
import type { Account, StorageFile } from './storage.js';

const limit = 256 * 1024;
type Portable = Pick<EditorPreferences, 'theme' | 'gridSize' | 'showGrid' | 'showRulers' | 'snapping' | 'sheet'>;
export type Favorites = { libraryId: string; files: string[] };
export type Snapshot = { version: 1; createdAt: string; preferences: Portable; favorites?: Favorites };
export type Verified = { file: StorageFile; hash: string; older: StorageFile[] };
const invalid = () =>
  new DriveError(
    tr(
      'Invalid, oversized or unverified settings backup.',
      'Sauvegarde des paramètres invalide, trop volumineuse ou non vérifiée.',
    ),
  );
const mismatch = () =>
  new DriveError(
    tr(
      'Select the same Google account for settings and labels.',
      'Choisissez le même compte Google pour les paramètres et les étiquettes.',
    ),
  );
function cleanSheet(sheet: SheetPreferencesV1): SheetPreferencesV1 {
  const { version, layoutId, fillOrder, lastCustomGrid } = sheet;
  if (
    version !== 1 ||
    !['column-major', 'row-major'].includes(fillOrder) ||
    (layoutId !== 'custom' && !sheetLayoutPreset(layoutId))
  )
    throw invalid();
  const result: SheetPreferencesV1 = { version, layoutId, fillOrder };
  if (lastCustomGrid) {
    const { rows, columns, labelWidthMm, labelHeightMm, marginLeftMm, marginTopMm, gapXMm, gapYMm, fillOrder } =
      lastCustomGrid;
    const grid = { rows, columns, labelWidthMm, labelHeightMm, marginLeftMm, marginTopMm, gapXMm, gapYMm, fillOrder };
    const fits = (paper: 'a4' | 'letter', orientation: 'landscape' | 'portrait') => {
      try {
        presetToDefinition({ id: 'custom', name: 'Custom', paper, orientation, grid });
        return true;
      } catch {
        return false;
      }
    };
    if (
      !fits('a4', 'portrait') &&
      !fits('a4', 'landscape') &&
      !fits('letter', 'portrait') &&
      !fits('letter', 'landscape')
    )
      throw invalid();
    result.lastCustomGrid = grid;
  } else if (layoutId === 'custom') throw invalid();
  return result;
}
function portable(input: Portable): Portable {
  const { gridSize, showGrid, showRulers, snapping, theme, sheet } = input;
  if (
    !Number.isFinite(gridSize) ||
    gridSize < 0.1 ||
    gridSize > 1000 ||
    ![showGrid, showRulers, snapping].every((flag) => typeof flag === 'boolean') ||
    !['system', 'dark', 'light'].includes(theme)
  )
    throw invalid();
  return {
    gridSize,
    showGrid,
    showRulers,
    snapping,
    theme,
    ...(sheet !== undefined ? { sheet: cleanSheet(sheet) } : {}),
  };
}
export function parseSettings(text: string): Snapshot {
  try {
    if (new Blob([text]).size > limit) throw invalid();
    const raw = JSON.parse(text);
    if (
      raw.version !== 1 ||
      typeof raw.createdAt !== 'string' ||
      new Date(raw.createdAt).toISOString() !== raw.createdAt
    )
      throw invalid();
    const result: Snapshot = { version: 1, createdAt: raw.createdAt, preferences: portable(raw.preferences) };
    if (raw.favorites !== undefined) {
      const { libraryId, files } = raw.favorites;
      const valid = (id: unknown) => typeof id === 'string' && /^[\w-]{1,256}$/.test(id);
      if (!valid(libraryId) || !Array.isArray(files) || !files.every(valid)) throw invalid();
      result.favorites = { libraryId, files: [...new Set<string>(files)] };
    }
    return result;
  } catch {
    throw invalid();
  }
}
export function serializeSettings(input: EditorPreferences, favorites?: Favorites) {
  const data = parseSettings(
    JSON.stringify({ version: 1, createdAt: new Date().toISOString(), preferences: portable(input), favorites }),
  );
  return new Blob([JSON.stringify(data)], { type: 'application/json' });
}

/** Each dialog owns a separate app-data grant. No write can trigger a sign-in. */
export function settingsStore(service: GoogleDriveService, drive: DriveSession, signal: AbortSignal) {
  const api = service.storage!;
  let user: Account | undefined;
  async function check() {
    const current = await api.account(signal);
    const active = await drive.identity(signal);
    signal.throwIfAborted();
    if (
      (active && active.permissionId !== current.permissionId) ||
      (user && current.permissionId !== user.permissionId)
    )
      throw mismatch();
    return current;
  }
  async function connect() {
    user = undefined;
    await service.connect(signal);
    user = await check();
    return user;
  }
  async function list() {
    await check();
    const files = await api.list("appProperties has { key='mbKind' and value='settings' }", signal);
    return files
      .filter((file) => file.mimeType === 'application/json' && file.appProperties?.mbKind === 'settings')
      .sort((a, b) => (b.modifiedTime ?? '').localeCompare(a.modifiedTime ?? ''));
  }
  async function read(file: StorageFile, hash?: string) {
    await check();
    const data = await service.open(file, limit, signal);
    const digest = await sha256(await data.arrayBuffer());
    if (
      Number(file.size) !== data.size ||
      (file.sha256Checksum && file.sha256Checksum !== digest) ||
      (hash && hash !== digest)
    )
      throw invalid();
    const parsed = parseSettings(await data.text());
    await check();
    return parsed;
  }
  async function backup(input: EditorPreferences): Promise<Verified> {
    if (!user) throw mismatch();
    const library = drive.library;
    const favorites =
      library?.current && library.account?.permissionId === user.permissionId
        ? { libraryId: library.current.id, files: library.favorites }
        : undefined;
    const data = serializeSettings(input, favorites);
    const hash = await sha256(await data.arrayBuffer());
    const before = await list();
    const file = await api.create(
      user,
      'appDataFolder',
      'MakersBrain-' + Date.now() + '.json',
      { mbKind: 'settings' },
      data,
      signal,
    );
    if (Number(file.size) !== data.size) throw invalid();
    await read(file, hash);
    const after = await list();
    const unchanged = after.filter(
      (item) => item.id !== file.id && before.some((old) => old.id === item.id && old.version === item.version),
    );
    return { file, hash, older: unchanged.slice(9) };
  }
  async function remove(verified: Verified, selected: string[]) {
    const files = await list();
    for (const id of new Set(selected)) {
      const match = verified.older.find((file) => file.id === id);
      if (!match || id === verified.file.id || !files.some((file) => file.id === id && file.version === match.version))
        throw invalid();
      await read(verified.file, verified.hash);
      await api.removeSnapshot(match, signal);
    }
  }
  return { connect, list, read, backup, remove, check };
}
