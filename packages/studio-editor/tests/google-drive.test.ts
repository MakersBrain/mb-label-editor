// SPDX-License-Identifier: AGPL-3.0-or-later
/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from 'vitest';
import { driveConfig, runtimeDriveConfig } from '../../../apps/pwa/src/integrations/google-drive/config.js';
import * as google from '../../../apps/pwa/src/integrations/google-drive/google.js';
import { createDrive, DriveExpired } from '../../../apps/pwa/src/integrations/google-drive/index.js';

const env = {
  VITE_GOOGLE_CLIENT_ID: '123456789012-demo.apps.googleusercontent.com',
  VITE_GOOGLE_PICKER_API_KEY: 'AIza' + 'x'.repeat(35),
  VITE_GOOGLE_CLOUD_PROJECT_NUMBER: '123456789012',
};
const file = { id: 'label', version: '9007199254740993', name: 'example.json', capabilities: { canEdit: true } };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('optional Drive browser configuration', () => {
  it('binds promoted images to the exact runtime Studio origin and fails closed on malformed fields', () => {
    const staging = 'https://studio.staging.makersbrain.net';
    const prod = 'https://studio.makersbrain.app';
    const fields = [
      staging,
      env.VITE_GOOGLE_CLIENT_ID,
      env.VITE_GOOGLE_PICKER_API_KEY,
      env.VITE_GOOGLE_CLOUD_PROJECT_NUMBER,
    ].join(' ');
    expect(runtimeDriveConfig(fields, staging)).toEqual(driveConfig(env));
    expect(runtimeDriveConfig(fields, prod)).toBeUndefined();
    expect(runtimeDriveConfig(fields.replace(staging, prod), prod)).toEqual(driveConfig(env));
    expect(runtimeDriveConfig(fields + ' extra', staging)).toBeUndefined();
    expect(runtimeDriveConfig(staging, staging)).toBeUndefined();
    expect(runtimeDriveConfig(fields.replace('123456789012-demo', '90-demo'), staging)).toBeNull();
  });

  it('disables Drive independently and rejects partial, malformed and mismatched builds', () => {
    expect(driveConfig({ VITE_GOOGLE_SHEETS_ORIGINS: 'https://test.invalid' })).toBeUndefined();
    expect(driveConfig(env)?.appId).toBe('123456789012');
    for (const key of Object.keys(env)) {
      expect(driveConfig({ ...env, [key]: '' })).toBeNull();
      expect(driveConfig({ ...env, [key]: 'bad' })).toBeNull();
    }
    expect(driveConfig({ ...env, VITE_GOOGLE_CLOUD_PROJECT_NUMBER: '123456789013' })).toBeNull();
  });
});

async function service(expires = Date.now() + 3600000) {
  vi.spyOn(google, 'authorize').mockResolvedValue({ token: 'synthetic', until: expires });
  const drive = createDrive(driveConfig(env)!);
  await drive.connect();
  return drive;
}
describe('Drive writes', () => {
  it('serializes explicit saves and rejects a competing write before preflight', async () => {
    const drive = await service();
    const request = vi.fn(async () => Response.json(file));
    vi.stubGlobal('fetch', request);
    const pending = drive.update(file, new Blob());
    await expect(drive.update(file, new Blob())).rejects.toThrow(/en cours/);
    await expect(pending).resolves.toMatchObject(file);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('does not send a write after disconnecting during preflight', async () => {
    const drive = await service();
    const request = vi.fn(async () => Response.json(file));
    vi.stubGlobal('fetch', request);
    const pending = drive.update(file, new Blob());
    drive.disconnect();
    await expect(pending).rejects.toThrow();
    expect(request).toHaveBeenCalledOnce();
  });
  it('checks expiry before contacting Drive and never retries a lost create response', async () => {
    const request = vi.fn().mockRejectedValue(new Error('synthetic'));
    vi.stubGlobal('fetch', request);
    const expired = await service(Date.now() - 10);
    await expect(expired.open(file)).rejects.toBeInstanceOf(DriveExpired);
    expect(request).not.toHaveBeenCalled();
    const drive = await service();
    await expect(drive.create('folder', 'new.json', new Blob())).rejects.toThrow(/non confirmée/);
    expect(request).toHaveBeenCalledOnce();
  });
});
