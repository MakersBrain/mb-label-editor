// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { pilot } from './google-sheets-pilot.mjs';

const origin = 'https://labels.example.test';
const apply = ['--apply', '--origin', origin];

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mb-pilot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls = [];
  const messages = [];
  const remote = {
    file: {
      id: 'sheet',
      ownedByMe: true,
      shared: false,
      trashed: false,
      mimeType: 'application/vnd.google-apps.spreadsheet',
    },
    project: { scriptId: 'script', parentId: 'sheet' },
    files: [{ name: 'appsscript', type: 'JSON', source: '{}' }],
  };
  const request = async (url, options) => {
    assert.equal(options.headers.authorization, 'Bearer synthetic-token');
    assert.equal(options.redirect, 'error');
    const body = options.body && JSON.parse(options.body);
    const { method } = options;
    const route = method + ' ' + url.split('?')[0];
    calls.push({ method, route, body });
    if (remote.fail?.(route)) throw new Error('Dropped response');
    switch (route) {
      case 'POST https://sheets.googleapis.com/v4/spreadsheets':
        return Response.json({ spreadsheetId: 'sheet' });
      case 'GET https://www.googleapis.com/drive/v3/files/sheet':
        return Response.json(remote.file);
      case 'POST https://script.googleapis.com/v1/projects':
        assert.equal(body.parentId, 'sheet');
        if (remote.forbidden) return new Response('private body', { status: 403 });
        return Response.json(remote.project);
      case 'GET https://script.googleapis.com/v1/projects/script':
        return Response.json(remote.project);
      case 'GET https://script.googleapis.com/v1/projects/script/content':
        return Response.json({ files: remote.files });
      case 'PUT https://script.googleapis.com/v1/projects/script/content':
        remote.files = body.files.map((file) => ({ ...file, updateTime: 'ignored' })).reverse();
        if (remote.loseUploadReply) throw new Error('Lost upload reply');
        if (remote.corruptUpload) remote.files.pop();
        return Response.json({ files: remote.files });
      default:
        assert.fail(route);
    }
  };
  return {
    dir,
    remote,
    calls,
    messages,
    run: (args) => pilot(args, { dir, auth: () => 'synthetic-token', request, log: (msg) => messages.push(msg) }),
  };
}

test('default dry run validates the pinned destination offline and leaves no state', async (t) => {
  const { dir, run, calls, messages } = fixture(t);
  await run(['--origin', origin]);
  assert.match(messages.at(-1), /Dry run/);
  for (const invalid of ['http://labels.example.test', origin + '/', origin + '?token=private', origin + "';evil()"]) {
    await assert.rejects(run(['--apply', '--origin', invalid]), /exact HTTPS/);
  }
  await assert.rejects(run([...apply, '--check']), /--apply/);
  assert.deepEqual(calls, []);
  assert.deepEqual(readdirSync(dir), []);
});

test('creates only synthetic data and a bound script, verifies upload and never reseeds the sheet', async (t) => {
  const { dir, run, calls, remote, messages } = fixture(t);
  await run(apply);
  assert.deepEqual(
    calls.map((call) => call.method),
    ['POST', 'GET', 'POST', 'GET', 'GET', 'PUT', 'GET'],
  );
  const [header, ...rows] = calls[0].body.sheets[0].data[0].rowData.map((row) =>
    row.values.map(({ userEnteredValue: value }) => value.numberValue ?? value.stringValue),
  );
  assert.deepEqual(header, ['Name', 'Internal Reference', 'Sales Price', 'Quantity On Hand', "Qté d'étiquettes"]);
  assert.equal(rows[0][1], '0007');
  assert.deepEqual(
    rows.map((row) => row[3]),
    [5, 5, 1, 1, 2, 2, 2, 1, 1],
  );
  assert.deepEqual(
    remote.files.map((file) => [file.name, file.type]),
    [
      ['appsscript', 'JSON'],
      ['Dialog', 'HTML'],
      ['Code', 'SERVER_JS'],
    ],
  );
  assert.equal(runInNewContext(remote.files[2].source + '\npilotEditorOrigin'), origin);
  assert.equal(JSON.parse(remote.files[0].source).oauthScopes.length, 2);
  const state = readFileSync(join(dir, 'pilot.json'), 'utf8');
  assert.doesNotMatch(state + messages.join(' ') + JSON.stringify(remote.files), /synthetic-token|Tasse 1/);
  assert.deepEqual(Object.keys(JSON.parse(state)).sort(), ['digest', 'origin', 'scriptId', 'sheetId']);
  calls.length = 0;
  await run(['--check']);
  await run(['--apply']);
  assert.ok(calls.every(({ method }) => method === 'GET'));
  assert.equal(readFileSync(join(dir, 'pilot.json'), 'utf8'), state);
});

test('refuses another origin, shared workbooks, mismatched parents and remote edits before any update', async (t) => {
  const { run, remote, calls } = fixture(t);
  await run(apply);
  calls.length = 0;
  await assert.rejects(run(['--origin', 'https://another.example.test', '--apply']), /pinned/);
  remote.file.shared = true;
  await assert.rejects(run(apply), /private spreadsheet/);
  remote.file.shared = false;
  remote.project.parentId = 'another-sheet';
  await assert.rejects(run(apply), /binding/);
  remote.project.parentId = 'sheet';
  remote.files.push({ type: 'SERVER_JS', name: 'Other', source: 'private work' });
  await assert.rejects(run(['--check']), /differs/);
  await assert.rejects(run(apply), /Remote script changed/);
  assert.ok(calls.every(({ method }) => method === 'GET'));
});

test('distinguishes rejection from uncertain creation and never automatically repeats a lost POST', async (t) => {
  const { run, remote, calls } = fixture(t);
  remote.forbidden = true;
  await assert.rejects(run(apply), /HTTP 403/);
  remote.forbidden = false;
  remote.fail = (route) => route.startsWith('POST');
  await assert.rejects(run(apply), /Unconfirmed script/);
  assert.equal(calls.filter(({ route }) => route.includes('sheets.googleapis.com')).length, 1);
  calls.length = 0;
  await assert.rejects(run(apply), /Unconfirmed script/);
  assert.deepEqual(calls, []);
});

test('reconciles an accepted upload with a lost reply using readback only', async (t) => {
  const { run, remote, calls } = fixture(t);
  remote.loseUploadReply = true;
  await assert.rejects(run(apply), /Lost upload reply/);
  calls.length = 0;
  await run(apply);
  assert.ok(calls.every(({ method }) => method === 'GET'));
});

test('requires a matching readback before recording success', async (t) => {
  const { run, remote, dir } = fixture(t);
  remote.corruptUpload = true;
  await assert.rejects(run(apply), /does not match/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'pilot.json'), 'utf8')).digest, undefined);
});
