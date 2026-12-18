// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const projects = 'https://script.googleapis.com/v1/projects';

export function gcloud(directory, scopes, login) {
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
  if (!existsSync(env.GOOGLE_APPLICATION_CREDENTIALS)) throw new Error('Sign in first with --login.');
  return execFileSync('gcloud', [...args, 'print-access-token', '--scopes', scopes], { env, encoding: 'utf8' }).trim();
}

// Ignore server metadata, file order, manifest key order and line-ending normalization.
export function digest(files) {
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

export function googleId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Missing or invalid Google ID.');
  return value;
}

export function googleApi(request, token, writable) {
  if (!token) throw new Error('Missing Google access token.');
  return async (label, url, method = 'GET', body) => {
    if (method !== 'GET' && !writable) throw new Error('Google writes are disabled.');
    const response = await request(url, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const error = new Error(`${label} failed (HTTP ${response.status}). Check the account, API access and scopes.`);
      error.rejected = [400, 401, 403, 404, 429].includes(response.status);
      throw error;
    }
    return response.json();
  };
}
