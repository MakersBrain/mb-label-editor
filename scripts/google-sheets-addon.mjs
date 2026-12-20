// SPDX-License-Identifier: AGPL-3.0-or-later
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { digest, gcloud, googleApi, googleId, projects } from './google-sheets-api.mjs';

const directory = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'makersbrain', 'label-editor-addon');
const output = fileURLToPath(new URL('../dist/sheets-addon/', import.meta.url));
const scope = 'https://www.googleapis.com/auth/script.projects';
const origins = {
  dev: 'https://studio.dev1.makersbrain.net',
  staging: 'https://studio.staging.makersbrain.net',
  prod: 'https://studio.makersbrain.app',
};
const usage = `npm run sheets:addon -- --env dev|staging|prod [--build | --login CLIENT.json | --create | --apply | --check | --version]
Default is an offline plan. --build writes a reproducible Apps Script API bundle under dist/sheets-addon.
--create provisions one standalone project. --apply updates verified code. --check compares HEAD.
--version snapshots matching HEAD for Marketplace configuration. It does not publish the listing.
For an external runner supply --script-id ID and, for updates, --previous SHA256.`;

export function addonBundle(env) {
  if (!Object.hasOwn(origins, env)) throw new Error(usage);
  const read = (file) => readFileSync(new URL('../integrations/google-sheets/' + file, import.meta.url), 'utf8');
  const menu = read('addon/Addon.gs');
  const marker = "const pilotEditorOrigin = '';";
  const shared = read('Code.gs');
  const start = 'function showPreview_(';
  if (menu.split(marker).length !== 2 || shared.split(start).length !== 2)
    throw new Error('Missing or ambiguous editor origin or shared capture function.');
  const source =
    menu.replace(marker, `const pilotEditorOrigin = '${origins[env]}';`) + '\n' + shared.slice(shared.indexOf(start));
  return [
    { name: 'Code', type: 'SERVER_JS', source },
    { name: 'Columns', type: 'HTML', source: read('addon/Columns.html') },
    { name: 'Dialog', type: 'HTML', source: read('Dialog.html') },
    { name: 'Settings', type: 'HTML', source: read('addon/Settings.html') },
    { name: 'appsscript', type: 'JSON', source: read('appsscript.json') },
  ];
}

// Never use a URL from an external credential file.
export async function refreshOperatorToken(request, adc, scopes = '') {
  let credentials;
  try {
    credentials = JSON.parse(adc);
  } catch {
    throw new Error('Invalid add-on credentials JSON.');
  }
  if (
    credentials?.type !== 'authorized_user' ||
    !['client_id', 'client_secret', 'refresh_token'].every(
      (key) => typeof credentials[key] === 'string' && credentials[key],
    )
  )
    throw new Error('Expected dedicated authorized_user credentials for the add-on.');
  const { client_id, client_secret, refresh_token } = credentials;
  const response = await request('https://oauth2.googleapis.com/token', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    body: new URLSearchParams({
      client_id,
      client_secret,
      refresh_token,
      grant_type: 'refresh_token',
      ...(scopes ? { scope: scopes } : {}),
    }),
  });
  if (!response.ok) throw new Error(`Google OAuth refresh failed (HTTP ${response.status}).`);
  return (await response.json()).access_token;
}

async function releaseVersion(api, url, target, readHash) {
  const description = 'MakersBrain Labels sha256 ' + target;
  let page;
  let version;
  do {
    const result = await api(
      'List versions',
      url + '/versions' + (page ? '?pageToken=' + encodeURIComponent(page) : ''),
    );
    version = (result.versions || []).find((v) => v.description === description);
    page = result.nextPageToken;
  } while (!version && page);
  // A retry after a lost creation response can find the immutable snapshot by its description.
  version ??= await api('Create version', url + '/versions', 'POST', { description });
  const number = version.versionNumber;
  if (!Number.isSafeInteger(number) || number < 1 || (await readHash('?versionNumber=' + number)) !== target)
    throw new Error('Version contents differ from the build. Do not promote it.');
  return number;
}

export async function addon(
  args,
  {
    dir = directory,
    out = output,
    request = fetch,
    log = console.log,
    auth = gcloud,
    adc = process.env.SHEETS_ADDON_ADC,
  } = {},
) {
  const flag = { type: 'boolean' };
  const value = { type: 'string' };
  const { values: v } = parseArgs({
    args,
    options: {
      env: value,
      login: value,
      build: flag,
      create: flag,
      apply: flag,
      check: flag,
      version: flag,
      help: flag,
      'script-id': value,
      previous: value,
    },
  });
  if (v.help) return log(usage);
  const { env, 'script-id': external } = v;
  if (
    !Object.hasOwn(origins, env) ||
    [v.build, v.login, v.create, v.apply, v.check, v.version].filter((x) => x !== undefined).length > 1 ||
    (v.login !== undefined && !v.login) ||
    (external !== undefined && (!external || !(v.apply || v.check || v.version))) ||
    (v.previous !== undefined && !(external && v.apply && /^[a-f0-9]{64}$/.test(v.previous))) ||
    (external && v.apply && !v.previous)
  )
    throw new Error(usage);
  const local = join(dir, env);
  if (v.login) return auth(local, scope, v.login);

  const files = addonBundle(env);
  const target = digest(files);
  const title = env === 'prod' ? 'MakersBrain Labels' : `MakersBrain Labels (${env})`;
  log(`${title} · ${origins[env]} · SHA256 ${target}`);
  if (v.build) {
    mkdirSync(out, { recursive: true });
    const file = join(out, env + '.json');
    writeFileSync(file, JSON.stringify({ files }, null, 2) + '\n');
    return log('Wrote ' + file);
  }
  if (!(v.create || v.check || v.apply || v.version)) return log('Offline plan. No Google calls or local changes.');
  const path = join(local, 'project.json');
  const lock = join(local, 'deploy.lock');
  const locked = !external && !v.check;
  if (locked) {
    mkdirSync(local, { recursive: true, mode: 0o700 });
    mkdirSync(lock);
  }
  try {
    const state = external
      ? { scriptId: googleId(external), digest: v.previous }
      : existsSync(path)
        ? JSON.parse(readFileSync(path, 'utf8'))
        : {};
    function save() {
      writeFileSync(path + '.tmp', JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
      renameSync(path + '.tmp', path);
    }
    if (state.pending) throw new Error('Unconfirmed project creation. Inspect Apps Script and reconcile ' + path);
    if (v.create && Object.keys(state).length) throw new Error('Already provisioned. Use --apply.');
    if (!v.create && !state.scriptId) throw new Error('No add-on configured. Use --create first.');
    const token = external && adc !== undefined ? await refreshOperatorToken(request, adc) : await auth(local, scope);
    const api = googleApi(request, token, !v.check);
    if (v.create) {
      state.pending = true;
      save();
      try {
        const created = await api('Create standalone project', projects, 'POST', { title });
        state.scriptId = googleId(created.scriptId);
      } catch (error) {
        if (error.rejected) {
          delete state.pending;
          save();
        }
        throw error;
      }
      delete state.pending;
      save();
    }
    const url = projects + '/' + googleId(state.scriptId);
    const project = await api('Verify standalone project', url);
    if (project.parentId || project.scriptId !== state.scriptId || project.title !== title)
      throw new Error('Expected the dedicated standalone project for this environment.');
    async function readFiles(query = '') {
      const result = await api('Read script', url + '/content' + query);
      if (result.scriptId !== state.scriptId || !Array.isArray(result.files))
        throw new Error('Unexpected project content.');
      return result.files;
    }
    const readHash = async (query) => digest(await readFiles(query));
    const remote = await readFiles();
    const actual = digest(remote);
    if (actual !== target) {
      if (v.check || v.version) throw new Error('Remote HEAD differs from the build. Review before --apply.');
      const fresh =
        !external &&
        !state.digest &&
        remote.length === 1 &&
        remote[0].name === 'appsscript' &&
        remote[0].type === 'JSON';
      if (!fresh && state.digest !== actual)
        throw new Error('Remote script changed since the previous release. Refusing to overwrite.');
      await api('Upload add-on', url + '/content', 'PUT', { files });
      if ((await readHash()) !== target) throw new Error('Upload did not match the build.');
    }
    if (!external && (v.apply || v.create)) {
      state.digest = target;
      save();
      log('Verified https://script.google.com/home/projects/' + state.scriptId + '/edit');
    } else log('Verified HEAD.');
    if (v.version) {
      const number = await releaseVersion(api, url, target, readHash);
      log(`Verified Apps Script version ${number}. Marketplace publication is separate.`);
      return number;
    }
  } finally {
    if (locked) rmdirSync(lock);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  addon(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
