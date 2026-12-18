// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const directory = join(homedir(), '.config', 'makersbrain', 'label-editor-pilot');
const projects = 'https://script.googleapis.com/v1/projects';
const scopes = ['drive.file', 'script.projects'].map((scope) => 'https://www.googleapis.com/auth/' + scope).join(',');
const usage = `npm run sheets:pilot -- --login /path/to/desktop-client.json
npm run sheets:pilot -- [--origin https://labels.example.org] [--apply | --check]

Default is an offline dry run. Supply the verified editor origin on first use.
--apply creates or updates the dedicated private pilot. --check only reads Google metadata and code.`;

function gcloud(login) {
  const config = join(directory, 'gcloud');
  const env = { ...process.env, CLOUDSDK_CONFIG: config };
  delete env.GOOGLE_APPLICATION_CREDENTIALS;
  const args = ['auth', 'application-default'];
  if (login) {
    mkdirSync(config, { recursive: true, mode: 0o700 });
    execFileSync('gcloud', [...args, 'login', '--client-id-file', login, '--scopes', scopes], {
      env,
      stdio: 'inherit',
    });
    return;
  }
  env.GOOGLE_APPLICATION_CREDENTIALS = join(config, 'application_default_credentials.json');
  if (!existsSync(env.GOOGLE_APPLICATION_CREDENTIALS)) throw new Error('Sign in to the pilot first with --login.');
  return execFileSync('gcloud', [...args, 'print-access-token', '--scopes', scopes], { env, encoding: 'utf8' }).trim();
}

function spreadsheet() {
  const rows = [
    ['Name', 'Internal Reference', 'Sales Price', 'Quantity On Hand', "Qté d'étiquettes"],
    ...[5, 5, 1, 1, 2, 2, 2, 1, 1].map((count, i) => [
      'Tasse ' + (i + 1),
      String(i + 7).padStart(4, '0'),
      30.5,
      count,
      i === 0 ? 0 : count,
    ]),
  ];
  const rowData = rows.map((row) => ({
    values: row.map((value) => ({
      userEnteredValue: typeof value === 'string' ? { stringValue: value } : { numberValue: value },
    })),
  }));
  return {
    properties: { title: 'MakersBrain label preview pilot' },
    sheets: [
      { properties: { title: 'Synthetic inventory', gridProperties: { frozenRowCount: 1 } }, data: [{ rowData }] },
    ],
  };
}

function bundle(origin) {
  if (
    typeof origin !== 'string' ||
    !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(origin) ||
    new URL(origin).origin !== origin
  )
    throw new Error('Supply --origin with an exact HTTPS origin without a path or trailing slash.');
  const read = (file) => readFileSync(new URL('../integrations/google-sheets/' + file, import.meta.url), 'utf8');
  const code = read('Code.gs');
  const marker = "const pilotEditorOrigin = '';";
  if (code.split(marker).length !== 2) throw new Error('Cannot locate the pilot origin in Code.gs.');
  return [
    { name: 'Code', type: 'SERVER_JS', source: code.replace(marker, `const pilotEditorOrigin = '${origin}';`) },
    { name: 'Dialog', type: 'HTML', source: read('Dialog.html') },
    { name: 'appsscript', type: 'JSON', source: read('appsscript.json') },
  ];
}

// Ignore server metadata, file order, manifest key order and line-ending normalization.
function digest(files) {
  const ordered = files
    .map(({ name, type, source }) => [
      name,
      type,
      type === 'JSON' ? JSON.parse(source) : source.replaceAll('\r\n', '\n').trimEnd(),
    ])
    .sort(([a], [b]) => a.localeCompare(b, 'en'));
  const text = JSON.stringify(ordered, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
  return createHash('sha256').update(text).digest('hex');
}

function googleId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Missing or invalid Google ID.');
  return value;
}

export async function pilot(args, { dir = directory, auth = gcloud, request = fetch, log = console.log } = {}) {
  const { values } = parseArgs({
    args,
    options: {
      origin: { type: 'string' },
      login: { type: 'string' },
      apply: { type: 'boolean' },
      check: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) return log(usage);
  if (
    (values.apply && values.check) ||
    (values.login !== undefined && (!values.login || Object.keys(values).length !== 1))
  )
    throw new Error(usage);
  if (values.login) return auth(values.login);

  const path = join(dir, 'pilot.json');
  const lock = join(dir, 'deploy.lock');
  if (values.apply) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    mkdirSync(lock);
  }
  try {
    const state = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { origin: values.origin };
    if (values.origin !== undefined && values.origin !== state.origin)
      throw new Error('This pilot is pinned to a different editor origin.');
    if ((state.scriptId && !state.sheetId) || (state.digest && !state.scriptId))
      throw new Error('Incomplete pilot state. Check ' + path);
    const files = bundle(state.origin);
    const target = digest(files);
    log(`Editor ${state.origin} · Code.gs, Dialog.html, appsscript.json`);
    if (state.pending)
      throw new Error(`Unconfirmed ${state.pending} creation. Inspect Google before retrying. See ${path}`);
    if (!values.apply && !values.check) {
      const action = state.scriptId
        ? 'Check and update only the pilot script'
        : state.sheetId
          ? 'Attach the pilot script to the saved spreadsheet'
          : 'Create a private spreadsheet with 9 synthetic rows and attach the pilot script';
      return log(`Dry run. ${action}. No Google calls.`);
    }
    if (values.check && !state.scriptId) throw new Error('No deployed pilot to check.');
    const token = auth();
    const api = async (label, url, method = 'GET', body) => {
      if (method !== 'GET' && !values.apply) throw new Error('Writes require --apply.');
      const response = await request(url, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const error = new Error(
          `${label} failed (HTTP ${response.status}). Check the pilot account, API access and scopes.`,
        );
        error.rejected = [400, 401, 403, 404, 429].includes(response.status);
        throw error;
      }
      return response.json();
    };
    function save() {
      writeFileSync(path + '.tmp', JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
      renameSync(path + '.tmp', path);
    }
    // Neither creation POST is idempotent. Persist intent first so a lost response cannot create duplicates.
    async function create(kind, url, body, key, responseKey) {
      state.pending = kind;
      save();
      try {
        const result = await api('Create ' + kind, url, 'POST', body);
        state[key] = googleId(result[responseKey]);
      } catch (error) {
        if (!error.rejected)
          throw new Error(`Unconfirmed ${kind} creation. Inspect Google before retrying. See ${path}`);
        delete state.pending;
        save();
        throw error;
      }
      delete state.pending;
      save();
    }
    if (!state.sheetId) {
      await create(
        'spreadsheet',
        'https://sheets.googleapis.com/v4/spreadsheets?fields=spreadsheetId',
        spreadsheet(),
        'sheetId',
        'spreadsheetId',
      );
    }
    const sheet = googleId(state.sheetId);
    const file = await api(
      'Verify workbook',
      `https://www.googleapis.com/drive/v3/files/${sheet}?fields=id,ownedByMe,shared,trashed,mimeType`,
    );
    if (
      file.id !== sheet ||
      file.ownedByMe !== true ||
      file.shared !== false ||
      file.trashed !== false ||
      file.mimeType !== 'application/vnd.google-apps.spreadsheet'
    )
      throw new Error('The saved pilot must be a private spreadsheet owned by this account.');

    if (!state.scriptId)
      await create('script', projects, { title: 'MakersBrain label preview', parentId: sheet }, 'scriptId', 'scriptId');
    const url = projects + '/' + googleId(state.scriptId);
    const project = await api('Verify script', url);
    if (project.parentId !== sheet || project.scriptId !== state.scriptId)
      throw new Error('Wrong pilot script binding.');
    const remote = (await api('Read script', url + '/content')).files;
    const actual = digest(remote);
    if (actual !== target) {
      if (values.check) throw new Error('The deployed script differs from the local pilot.');
      // updateContent replaces the entire project. Never overwrite another script or edits made in Sheets.
      const fresh =
        !state.digest && remote.length === 1 && remote[0].name === 'appsscript' && remote[0].type === 'JSON';
      if (!fresh && state.digest !== actual)
        throw new Error('Remote script changed. Review it in Apps Script before updating.');
      await api('Upload script', url + '/content', 'PUT', { files });
      if (digest((await api('Verify upload', url + '/content')).files) !== target)
        throw new Error('Uploaded script does not match the local pilot.');
    }
    if (values.apply && state.digest !== target) {
      state.digest = target;
      save();
    }
    log(`Verified pilot https://docs.google.com/spreadsheets/d/${sheet}/edit`);
    log(
      'Rechargez Sheets, choisissez MakersBrain > Aperçu de la feuille entière puis vérifiez l’origine avant tout partage.',
    );
  } finally {
    if (values.apply) rmdirSync(lock);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  pilot(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
