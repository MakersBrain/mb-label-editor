// SPDX-License-Identifier: AGPL-3.0-or-later
import { language, tr } from '../../locale.js';
import type { DriveConfig } from './config.js';

export const fileScope = 'https://www.googleapis.com/auth/drive.file';
export const installScope = 'https://www.googleapis.com/auth/drive.install';
export const settingsScope = 'https://www.googleapis.com/auth/drive.appdata';
export const folderType = 'application/vnd.google-apps.folder';
export const spreadsheetType = 'application/vnd.google-apps.spreadsheet';
export type Selection = 'label' | 'logo' | 'folder' | 'data' | 'spreadsheet';

interface Grant {
  error?: string;
  access_token: string;
  expires_in: number;
  scope: string;
}
interface Identity {
  initTokenClient(options: {
    client_id: string;
    scope: string;
    include_granted_scopes: false;
    login_hint?: string;
    callback: (response: Grant) => void;
    error_callback: () => void;
  }): { requestAccessToken(): void };
}
interface DocsView {
  setIncludeFolders(value: boolean): DocsView;
  setSelectFolderEnabled(value: boolean): DocsView;
  setMimeTypes(types: string): DocsView;
}
interface PickerBuilder {
  enableFeature(feature: string): PickerBuilder;
  setAppId(value: string): PickerBuilder;
  setDeveloperKey(value: string): PickerBuilder;
  setOAuthToken(value: string): PickerBuilder;
  setLocale(value: string): PickerBuilder;
  addView(view: DocsView): PickerBuilder;
  setCallback(callback: (data: { action: string; docs?: { id: string }[] }) => void): PickerBuilder;
  build(): { setVisible(value: boolean): void; dispose(): void };
}
interface Picker {
  Feature: { MULTISELECT_ENABLED: string };
  DocsView: new () => DocsView;
  PickerBuilder: new () => PickerBuilder;
  Action: { CANCEL: string; PICKED: string; ERROR?: string };
}

const browser = globalThis as typeof globalThis & {
  google?: { accounts?: { oauth2: Identity }; picker?: Picker };
  gapi?: {
    load(name: string, options: { callback(): void; onerror(): void; timeout: number; ontimeout(): void }): void;
  };
};

export class DriveError extends Error {}
const loadError = () =>
  new DriveError(
    tr(
      'Could not load Google. Check your connection and try again.',
      'Chargement de Google impossible. Vérifiez la connexion et réessayez.',
    ),
  );
function loadScript(src: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      reject(loadError());
    };
    const timer = setTimeout(fail, 15000);
    script.src = src;
    script.async = true;
    script.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    script.onerror = fail;
    document.head.append(script);
  });
}

export async function authorize(config: DriveConfig, signal: AbortSignal, scope = fileScope, loginHint?: string) {
  if (!browser.google?.accounts?.oauth2) await loadScript('https://accounts.google.com/gsi/client');
  signal.throwIfAborted();
  const identity = browser.google?.accounts?.oauth2;
  if (!identity) throw loadError();
  return new Promise<{ token: string; until: number }>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    identity
      .initTokenClient({
        client_id: config.clientId,
        scope,
        include_granted_scopes: false,
        ...(loginHint && { login_hint: loginHint }),
        callback(response) {
          const seconds = Number(response.expires_in);
          if (
            response.error ||
            !response.access_token ||
            response.scope?.trim() !== scope ||
            !Number.isFinite(seconds) ||
            seconds <= 0
          ) {
            reject(
              new DriveError(
                tr(
                  'Drive access was denied. You can continue locally.',
                  'Accès à Drive refusé. Vous pouvez continuer en local.',
                ),
              ),
            );
          } else {
            resolve({ token: response.access_token, until: Date.now() + seconds * 1000 });
          }
        },
        error_callback: () =>
          reject(
            new DriveError(
              tr(
                'Sign-in cancelled or pop-up blocked. Allow pop-ups and try again.',
                'Connexion annulée ou fenêtre bloquée. Autorisez les fenêtres puis réessayez.',
              ),
            ),
          ),
      })
      .requestAccessToken();
  });
}

export async function select(
  config: DriveConfig,
  token: string,
  kind: Selection,
  signal: AbortSignal,
): Promise<string | null> {
  return (await selectFiles(config, token, kind, signal))[0] ?? null;
}

export async function selectFiles(config: DriveConfig, token: string, kind: Selection | 'assets', signal: AbortSignal) {
  if (!browser.gapi) await loadScript('https://apis.google.com/js/api.js');
  const gapi = browser.gapi;
  if (!gapi) throw loadError();
  if (!browser.google?.picker) {
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(loadError());
      gapi.load('picker', { callback: resolve, onerror: fail, timeout: 15000, ontimeout: fail });
    });
  }
  signal.throwIfAborted();
  const picker = browser.google?.picker;
  if (!picker) throw loadError();
  const mimeTypes = {
    assets:
      'image/png,image/jpeg,image/svg+xml,application/json,application/octet-stream,font/woff,font/woff2,font/ttf,font/otf,font/collection,application/font-sfnt',
    logo: 'image/png,image/svg+xml',
    label: 'application/json,text/plain,application/octet-stream',
    folder: folderType,
    spreadsheet: spreadsheetType,
    data: [
      spreadsheetType,
      'text/csv',
      'application/csv',
      'text/tab-separated-values',
      'application/json',
      'application/jsonl',
      'application/x-ndjson',
      'text/plain',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.sqlite3',
      'application/x-sqlite3',
      'application/x-sqlite',
      'application/vnd.apache.parquet',
      'application/x-parquet',
      'application/x-duckdb',
      'application/octet-stream',
    ].join(','),
  };
  return new Promise<string[]>((resolve, reject) => {
    const previous = document.activeElement;
    const view = new picker.DocsView()
      .setIncludeFolders(true)
      .setSelectFolderEnabled(kind === 'folder')
      .setMimeTypes(mimeTypes[kind]);
    const builder = new picker.PickerBuilder()
      .setAppId(config.appId)
      .setDeveloperKey(config.key)
      .setOAuthToken(token)
      .setLocale(language)
      .addView(view)
      .setCallback(({ action, docs }) => {
        if (action === picker.Action.CANCEL) resolve([]);
        else if (action === picker.Action.PICKED && docs?.length && docs.every((doc) => doc.id))
          resolve(docs.map((doc) => doc.id));
        else if (action === picker.Action.ERROR || action === picker.Action.PICKED) reject(loadError());
        else return;
        close();
      });
    if (kind === 'assets') builder.enableFeature(picker.Feature.MULTISELECT_ENABLED);
    const dialog = builder.build();
    function close() {
      signal.removeEventListener('abort', cancel);
      dialog.dispose();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    }
    function cancel() {
      close();
      reject(signal.reason);
    }
    signal.addEventListener('abort', cancel, { once: true });
    dialog.setVisible(true);
  });
}
