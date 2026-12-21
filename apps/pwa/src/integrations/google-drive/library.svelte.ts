// SPDX-License-Identifier: AGPL-3.0-or-later
import { assetKey, sha256 } from '@makersbrain/studio-editor';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { libraryText as tr } from '../../locale.js';
import type { GoogleDriveService } from './index.js';
import { DriveError } from './google.js';
import { invalid, type Storage, type Account, type StorageFile } from './storage.js';
import { driveCache } from './cache.js';
import {
  discover,
  destination,
  directories,
  checkFolder,
  setupLibrary,
  requireConfirmation,
  recheck,
  sharing,
  verifyLibrary,
  type Library,
  type Category,
  type Setup,
} from './folders.js';
import { kindOf, byteLimit, validateAsset, type Asset } from './assets.js';

export type LibraryFile = StorageFile & { kind: Category };
export type PersonalLibrary = ReturnType<typeof personalLibrary>;
export function personalLibrary(service: GoogleDriveService, api: Storage) {
  let user = $state.raw<Account>();
  let current = $state.raw<Library>();
  let found = $state.raw<Awaited<ReturnType<typeof discover>>>();
  let items = $state.raw<LibraryFile[]>([]);
  let favorites = $state.raw<string[]>([]);
  let partial = $state(false);
  let session = $state.raw(new AbortController());
  let cacheGeneration = 0;
  const scope = () => api.project + ':' + user!.permissionId;
  const cache = () => driveCache(scope(), current!.id);
  const favoriteKey = () => 'mb-drive-favorites:' + scope() + ':' + current!.id;
  const pendingKey = (account: Account, id: string) =>
    'mb-drive-restore:' + api.project + ':' + account.permissionId + ':' + id;
  function restoreFavorites(account: Account, id: string, files: string[]) {
    const key = pendingKey(account, id);
    if (user?.permissionId !== account.permissionId || current?.id !== id || partial) {
      localStorage.setItem(key, JSON.stringify(files));
      return undefined;
    }
    const available = new SvelteSet(items.map((item) => item.id));
    const valid = files.filter((file) => available.has(file));
    setFavorites([...favorites, ...valid]);
    localStorage.removeItem(key);
    return files.length - valid.length;
  }
  function setFavorites(ids: string[]) {
    const next = [...new SvelteSet(ids)];
    localStorage.setItem(favoriteKey(), JSON.stringify(next));
    favorites = next;
  }
  function reset() {
    session.abort();
    session = new AbortController();
    if (user && current)
      void cache()
        .clear()
        .catch(() => {});
    user = undefined;
    found = undefined;
    current = undefined;
    items = [];
    favorites = [];
    partial = false;
  }
  function combined(cancel?: AbortSignal) {
    return cancel ? AbortSignal.any([cancel, session.signal]) : session.signal;
  }
  async function checkAccount(signal: AbortSignal) {
    const account = await api.account(signal);
    signal.throwIfAborted();
    if (user && user.permissionId !== account.permissionId) {
      reset();
      throw invalid();
    }
    return account;
  }
  const pick = async (signal: AbortSignal) => {
    const result = await service.pickFile('folder', signal);
    return result ? checkFolder(await api.inspect(result.id, signal)) : null;
  };
  async function pickFolder(root: boolean, signal: AbortSignal) {
    return root ? checkFolder(await api.inspect('root', combined(signal))) : pick(combined(signal));
  }
  async function refresh(cancel: AbortSignal) {
    const signal = combined(cancel);
    const lib = current!;
    partial = true;
    const updated = new SvelteMap<string, LibraryFile>();
    await verifyLibrary(api, lib, signal);
    const locations: [Category | 'assets', StorageFile][] = [['assets', lib.assets]];
    for (const role of Object.keys(directories) as Category[]) {
      const folder = lib.folders[role];
      if (folder) locations.push([role, await recheck(api, folder, signal)]);
    }
    const add = (page: StorageFile[], role: Category | 'assets', folder: StorageFile) => {
      signal.throwIfAborted();
      for (const file of page) {
        const type = kindOf(file);
        if (!type || !file.parents?.includes(folder.id) || file.capabilities?.canDownload === false) continue;
        const kind =
          (type === 'labels' || type === 'templates') && (role === 'labels' || role === 'templates')
            ? role
            : ['photos', 'icons', 'logos'].includes(type) && ['photos', 'icons', 'logos'].includes(role)
              ? (role as Category)
              : type;
        updated.set(file.id, { ...file, kind });
      }
    };
    for (const [role, folder] of locations) {
      const page = await api.children(folder.id, signal, (files) => {
        add(files, role, folder);
        items = [...new SvelteMap([...items, ...updated.values()].map((item) => [item.id, item])).values()];
      });
      // Rejected page tokens cause a full restart. Only retain the final complete result.
      for (const file of updated.values()) if (file.parents?.includes(folder.id)) updated.delete(file.id);
      add(page, role, folder);
    }
    signal.throwIfAborted();
    items = [...updated.values()];
    partial = false;
  }
  async function activate(library: Library, cancel: AbortSignal) {
    const signal = combined(cancel);
    await verifyLibrary(api, library, signal);
    signal.throwIfAborted();
    session.abort();
    session = new AbortController();
    if (current?.id !== library.id) items = [];
    current = library;
    favorites = [];
    try {
      localStorage.setItem('mb-drive-choice:' + scope(), library.id);
      const ids = JSON.parse(localStorage.getItem(favoriteKey()) ?? '[]');
      if (Array.isArray(ids)) favorites = ids.filter((id) => typeof id === 'string');
    } catch {
      /* local preferences are optional */
    }
    await refresh(cancel);
    try {
      const pending = JSON.parse(localStorage.getItem(pendingKey(user!, library.id)) ?? 'null');
      if (Array.isArray(pending)) restoreFavorites(user!, library.id, pending);
    } catch {
      /* an unavailable browser store must not prevent use of the library */
    }
  }
  async function locate(cancel: AbortSignal, auto = true) {
    const signal = combined(cancel);
    const account = await checkAccount(signal);
    const result = await discover(api, signal);
    signal.throwIfAborted();
    user = account;
    found = result;
    let remembered: string | null = null;
    try {
      remembered = localStorage.getItem('mb-drive-choice:' + scope());
    } catch {
      /* choose manually */
    }
    const library =
      result.libraries.find((lib) => lib.id === remembered) ??
      (result.libraries.length === 1 && !result.problems.length && !remembered ? result.libraries[0] : undefined);
    if (auto && library) await activate(library, cancel);
  }
  async function setup(plan: Setup, cancel: AbortSignal, rememberRoot: (setup: Setup) => void) {
    const signal = combined(cancel);
    await checkAccount(signal);
    const next = await setupLibrary(api, user!, plan, signal, rememberRoot);
    signal.throwIfAborted();
    found = {
      libraries: [...(found?.libraries ?? []), next],
      unfinished: found?.unfinished.filter((item) => item.id !== next.id) ?? [],
      problems: found?.problems ?? [],
    };
    await activate(next, cancel);
  }
  async function read(file: StorageFile, cancel: AbortSignal, oneOff = false) {
    const signal = combined(cancel);
    const libraryCache = cache();
    const limit = byteLimit(file);
    if (Number(file.size) > limit || file.capabilities?.canDownload === false) throw invalid();
    const cached = oneOff ? undefined : await libraryCache.read(file).catch(() => undefined);
    signal.throwIfAborted();
    if (
      cached &&
      (file.size === undefined || cached.size === Number(file.size)) &&
      cached.size <= limit &&
      (!file.sha256Checksum || (await sha256(await cached.arrayBuffer())) === file.sha256Checksum)
    ) {
      if (navigator.onLine && (await api.inspect(file.id, signal)).version !== file.version) throw invalid();
      signal.throwIfAborted();
      return cached;
    }
    if (!navigator.onLine) throw new DriveError(tr('No offline copy available.', 'Copie hors connexion indisponible.'));
    const data = await service.open(file, limit, signal);
    if (file.size !== undefined && data.size !== Number(file.size)) throw invalid();
    if (file.sha256Checksum && (await sha256(await data.arrayBuffer())) !== file.sha256Checksum) throw invalid();
    signal.throwIfAborted();
    return data;
  }
  async function asset(file: StorageFile, cancel: AbortSignal, oneOff = false) {
    const signal = combined(cancel);
    const generation = cacheGeneration;
    const data = await read(file, signal, oneOff);
    const validated = await validateAsset(data, file);
    signal.throwIfAborted();
    if (!oneOff && generation === cacheGeneration)
      await cache()
        .write(file, data, signal)
        .catch(() => {});
    signal.throwIfAborted();
    const kind = items.find((item) => item.id === file.id)?.kind;
    const origin = user ? { origin: { key: assetKey('drive', user.permissionId, file.id), source: 'drive' } } : {};
    return kind ? { ...validated, ...origin, kind } : { ...validated, ...origin };
  }
  async function folderFor(role: Category | 'assets', signal: AbortSignal) {
    if (!current || !user || partial || !navigator.onLine) throw invalid();
    await checkAccount(signal);
    const lib = current;
    const folder = await destination(api, user, lib, role, () => pick(signal), signal);
    signal.throwIfAborted();
    current = { ...lib };
    return folder;
  }
  async function upload(value: Asset, subfolder: boolean, cancel: AbortSignal) {
    const signal = combined(cancel);
    const { file, kind, font } = value;
    const folder = await folderFor(subfolder ? kind : 'assets', signal);
    const existing = await api.children(folder.id, signal);
    const matches = existing.filter((item) => item.sha256Checksum === value.digest);
    if (
      matches.length &&
      !confirm(
        tr(
          'Identical content exists. Save another copy? Cancel to use the existing file.',
          'Contenu identique trouvé. Ajouter une copie ? Annulez pour utiliser le fichier existant.',
        ),
      )
    )
      return matches[0];
    const sameName = existing.some((item) => item.name === file.name);
    const name = sameName
      ? prompt(tr('Choose a different file name.', 'Choisissez un autre nom.'), 'Copy - ' + file.name)?.trim()
      : file.name;
    if (!name || existing.some((item) => item.name === name) || !kindOf({ name, mimeType: file.type })) throw invalid();
    requireConfirmation(
      tr('Upload ', 'Envoyer ') + name + ' (' + file.size + ' B) → ' + folder.name + '? ' + sharing(folder),
    );
    await recheck(api, folder, signal);
    const properties: Record<string, string> = { mbKind: kind };
    if (font) {
      if (
        !font.family.trim() ||
        new TextEncoder().encode(font.family).length > 110 ||
        !Number.isInteger(font.weight) ||
        font.weight < 1 ||
        font.weight > 1000
      )
        throw invalid();
      Object.assign(properties, { mbFamily: font.family, mbWeight: String(font.weight), mbStyle: font.style });
    }
    return api.create(user!, folder.id, name, properties, file, signal);
  }
  async function saveLabel(role: 'labels' | 'templates', name: string, data: Blob, cancel?: AbortSignal) {
    const signal = combined(cancel);
    const folder = await folderFor(role, signal);
    requireConfirmation(tr('Save ', 'Enregistrer ') + name + ' → ' + folder.name + '? ' + sharing(folder));
    await recheck(api, folder, signal);
    const saved = await api.create(user!, folder.id, name, { mbKind: role }, data, signal);
    signal.throwIfAborted();
    items = [...items, { ...saved, kind: role }];
    return saved;
  }
  return {
    get current() {
      return current;
    },
    get account() {
      return user;
    },
    get found() {
      return found;
    },
    get items() {
      return items;
    },
    get partial() {
      return partial;
    },
    get favorites() {
      return favorites;
    },
    get signal() {
      return session.signal;
    },
    reset,
    setup,
    locate,
    activate,
    pickFolder,
    refresh,
    asset,
    read,
    upload,
    saveLabel,
    setFavorites,
    restoreFavorites,
    pickAssets: (cancel: AbortSignal) => api.pickAssets(combined(cancel)),
    /** Whether this version of a file has an offline copy in this library's cache. */
    cached: (file: StorageFile) =>
      current
        ? cache()
            .has(file)
            .catch(() => false)
        : Promise.resolve(false),
    clearCache: () => {
      cacheGeneration++;
      return cache().clear();
    },
  };
}
