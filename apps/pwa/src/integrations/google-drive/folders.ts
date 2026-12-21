// SPDX-License-Identifier: AGPL-3.0-or-later
import { DriveError, folderType } from './google.js';
import { invalid, type Account, type Storage, type StorageFile } from './storage.js';
import { libraryText as tr } from '../../locale.js';

export const directories = {
  logos: 'Logos',
  photos: 'Photos',
  icons: 'Icons',
  fonts: 'Fonts',
  links: 'Links',
  labels: 'Labels',
  templates: 'Templates',
};
export type Category = keyof typeof directories;
export type Role = 'root' | 'assets' | Category;
export type Library = {
  id: string;
  assets: StorageFile;
  root?: StorageFile;
  folders: Partial<Record<Category, StorageFile>>;
};
export type Setup = {
  mode: 'create' | 'root' | 'assets';
  folder: StorageFile;
  id: string;
  child?: StorageFile;
};
export function checkFolder(folder: StorageFile) {
  if (
    folder.mimeType !== folderType ||
    folder.trashed ||
    folder.driveId ||
    !folder.ownedByMe ||
    !folder.capabilities?.canAddChildren ||
    !folder.capabilities.canEdit
  )
    throw new DriveError(
      tr(
        'Choose a writable folder you own in My Drive.',
        'Choisissez un dossier modifiable qui vous appartient dans Mon Drive.',
      ),
    );
  return folder;
}
export function parentOf(library: Library, role: Category) {
  return role === 'labels' || role === 'templates' ? library.root : library.assets;
}
export function belongs(file: StorageFile, parent: StorageFile) {
  return file.parents?.length === 1 && file.parents[0] === parent.id;
}
function properties(id: string, role: Role, standalone = false) {
  return { mbLibraryId: id, mbRole: role, ...(standalone ? { mbStandalone: 'true' } : {}) };
}
function available(folder: StorageFile) {
  checkFolder(folder);
  if (folder.appProperties?.mbRole || folder.appProperties?.mbLibraryId)
    throw new DriveError(
      tr(
        'This folder already belongs to a library. Open it or choose another folder.',
        'Ce dossier fait déjà partie d’une bibliothèque. Ouvrez-la ou choisissez un autre dossier.',
      ),
    );
}
export async function discover(api: Storage, signal: AbortSignal) {
  const roleFilter = ['assets', 'root', ...Object.keys(directories)]
    .map((role) => "appProperties has { key='mbRole' and value='" + role + "' }")
    .join(' or ');
  const marked = await api.list("mimeType = '" + folderType + "' and 'me' in owners and (" + roleFilter + ')', signal);
  const groups = new Map<string, StorageFile[]>();
  for (const folder of marked) {
    const id = folder.appProperties?.mbLibraryId;
    if (!id || !/^[\w-]{1,100}$/.test(id)) continue;
    groups.set(id, [...(groups.get(id) ?? []), folder]);
  }
  const libraries: Library[] = [];
  const unfinished: Setup[] = [];
  const problems: string[] = [];
  for (const [id, group] of groups) {
    try {
      const byRole = new Map(group.map((folder) => [folder.appProperties?.mbRole, checkFolder(folder)]));
      if (byRole.size !== group.length) throw invalid();
      const assets = byRole.get('assets');
      const root = byRole.get('root');
      if (root && !assets) {
        unfinished.push({ mode: 'root', folder: root, id });
        continue;
      }
      if (
        !assets ||
        (root
          ? !belongs(assets, root) || assets.appProperties?.mbStandalone === 'true'
          : assets.appProperties?.mbStandalone !== 'true')
      )
        throw invalid();
      const library: Library = { id, root, assets, folders: {} };
      for (const role of Object.keys(directories) as Category[]) {
        const child = byRole.get(role);
        if (!child) continue;
        const parent = parentOf(library, role);
        if (parent && !belongs(child, parent)) throw invalid();
        library.folders[role] = child;
      }
      libraries.push(library);
    } catch {
      problems.push(group.map((item) => item.name).join(', '));
    }
  }
  return { libraries, unfinished, problems };
}

/** Any change between preview and confirmation requires a fresh preview. */
export async function recheck(api: Storage, folder: StorageFile, signal: AbortSignal) {
  const current = checkFolder(await api.inspect(folder.id, signal));
  if (
    current.version !== folder.version ||
    current.shared !== folder.shared ||
    current.parents?.[0] !== folder.parents?.[0] ||
    current.name !== folder.name ||
    current.appProperties?.mbLibraryId !== folder.appProperties?.mbLibraryId ||
    current.appProperties?.mbRole !== folder.appProperties?.mbRole
  )
    throw invalid();
  return current;
}
export async function setupLibrary(
  api: Storage,
  account: Account,
  plan: Setup,
  signal: AbortSignal,
  rememberRoot: (setup: Setup) => void,
): Promise<Library> {
  const { mode, id, child } = plan;
  const folder = await recheck(api, plan.folder, signal);
  if (mode !== 'create' && folder.id === (await api.inspect('root', signal)).id) throw invalid();
  const resume = mode === 'root' && folder.appProperties?.mbLibraryId === id && folder.appProperties.mbRole === 'root';
  if (!resume) available(folder);
  if (mode === 'assets') {
    const assets = await api.mark(folder, properties(id, 'assets', true), signal);
    return { id, assets: checkFolder(assets), folders: {} };
  }
  if (child) {
    if (mode !== 'root' || !belongs(child, folder)) throw invalid();
    available(await recheck(api, child, signal));
  }
  const root = checkFolder(
    mode === 'create'
      ? await api.create(account, folder.id, 'MakersBrain', properties(id, 'root'), undefined, signal)
      : resume
        ? folder
        : await api.mark(folder, properties(id, 'root'), signal),
  );
  // If the second write fails, a retry must reuse the confirmed root ID.
  signal.throwIfAborted();
  rememberRoot({ mode: 'root', folder: root, id, child });
  if (mode === 'create' && root.shared && !folder.shared) throw invalid();
  const assets = checkFolder(
    child
      ? await api.mark(child, properties(id, 'assets'), signal)
      : await api.create(account, root.id, 'Assets', properties(id, 'assets'), undefined, signal),
  );
  if (!belongs(assets, root)) throw invalid();
  return { id, root, assets, folders: {} };
}
export function requireConfirmation(message: string) {
  if (!confirm(message)) throw new DOMException('Canceled', 'AbortError');
}
export function sharing(folder: StorageFile) {
  return folder.shared === false
    ? ''
    : tr('Files may inherit sharing permissions.', 'Les fichiers peuvent hériter des droits de partage.');
}
export async function verifyLibrary(api: Storage, lib: Library, signal: AbortSignal) {
  if (lib.root) await recheck(api, lib.root, signal);
  await recheck(api, lib.assets, signal);
}

export async function destination(
  api: Storage,
  account: Account,
  lib: Library,
  role: Category | 'assets',
  choose: () => Promise<StorageFile | null>,
  signal: AbortSignal,
) {
  await verifyLibrary(api, lib, signal);
  if (role === 'assets') return lib.assets;
  const existing = lib.folders[role];
  if (existing) return recheck(api, existing, signal);
  const parent = parentOf(lib, role);
  const title = directories[role];
  let child: StorageFile;
  if (
    parent &&
    confirm(
      tr(
        'Create ' +
          parent.name +
          '/' +
          title +
          '? A folder with this name may already exist. Cancel to select an existing subfolder. ',
        'Créer ' +
          parent.name +
          '/' +
          title +
          ' ? Un dossier de ce nom existe peut-être déjà. Annulez pour choisir un sous-dossier existant. ',
      ) + sharing(parent),
    )
  ) {
    await recheck(api, parent, signal);
    child = await api.create(account, parent.id, title, properties(lib.id, role), undefined, signal);
  } else {
    const picked = await choose();
    if (!picked) throw new DOMException('Canceled', 'AbortError');
    available(picked);
    if ((parent && !belongs(picked, parent)) || picked.id === (await api.inspect('root', signal)).id)
      throw new DriveError(
        tr('Choose a direct subfolder of the destination.', 'Choisissez un sous-dossier direct de la destination.'),
      );
    requireConfirmation(
      tr(
        'Remember ' + picked.name + ' as ' + title + ' for this library? ',
        'Mémoriser ' + picked.name + ' pour ' + title + ' ? ',
      ) + sharing(picked),
    );
    child = await api.mark(picked, properties(lib.id, role), signal);
  }
  signal.throwIfAborted();
  if (parent && !belongs(child, parent)) throw invalid();
  lib.folders[role] = checkFolder(child);
  return child;
}
