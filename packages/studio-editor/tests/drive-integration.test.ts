// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StudioApp } from '../../../apps/pwa/src/app/create-app.svelte.js';
import DriveDialogs from '../../../apps/pwa/src/integrations/google-drive/DriveDialogs.svelte';
import DriveFileMenu from '../../../apps/pwa/src/integrations/google-drive/DriveFileMenu.svelte';
import DriveStorage from '../../../apps/pwa/src/integrations/google-drive/DriveStorage.svelte';
import type { takeDriveLaunch } from '../../../apps/pwa/src/integrations/google-drive/launch.js';
import { register } from '../../../apps/pwa/src/integrations/google-drive/register.js';
import { hostFixture } from './helpers/integration-host.js';
import { reactiveValue } from './helpers/runes.svelte.js';

/** The parts of the Drive session that registration reads. */
function fakeDrive(open = true) {
  const state = reactiveValue({ connected: false, saveState: '' });
  const drive = {
    get connected() {
      return state.connected;
    },
    get saveState() {
      return state.saveState;
    },
    open: vi.fn(async () => (open ? true : undefined)),
    openData: vi.fn(),
    pickTemplate: vi.fn(),
  };
  return { state, drive: drive as unknown as NonNullable<StudioApp['drive']> };
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});
function fixture(drive?: NonNullable<StudioApp['drive']>, launch?: ReturnType<typeof takeDriveLaunch>) {
  const value = hostFixture({ drive });
  cleanups.push(value.dispose);
  register(value.host, () => launch);
  return value;
}

describe('Google Drive registration', () => {
  it('without Drive adds only the parts that say Drive is disabled, and the launch that says it', () => {
    const { host } = fixture(undefined, { id: 'label' });
    const parts = { app: host };
    expect(host.parts('file-menu')).toEqual([{ component: DriveFileMenu, props: parts }]);
    expect(host.parts('dialogs')).toEqual([{ component: DriveDialogs, props: parts }]);
    expect(host.parts('storage')).toEqual([{ component: DriveStorage, props: parts }]);
    expect(host.launch).toEqual({ drive: undefined, launch: { id: 'label' } });
    expect(host.props.home).toEqual({});
    expect(host.props.data).toEqual({});
    expect(host.saveState).toBe('Saved');
  });

  it('gives the routes the Drive session and the launch to open', () => {
    const { drive } = fakeDrive();
    const { host } = fixture(drive, 'invalid');
    expect(host.launch.drive).toBe(drive);
    expect(host.launch.launch).toBe('invalid');
  });

  it('opens from Drive on Home only while connected, and leaves Home once the file is open', async () => {
    const { drive, state } = fakeDrive();
    const { host, createRoutes } = fixture(drive);
    const routes = createRoutes();
    expect(host.props.home.onOpenDrive).toBeUndefined();
    state.connected = true;
    await host.props.home.onOpenDrive!();
    expect(drive.open).toHaveBeenCalledWith();
    expect(routes.leaveHome).toHaveBeenCalledTimes(1);
  });

  it('stays on Home when nothing opened', async () => {
    const { drive, state } = fakeDrive(false);
    const { host, createRoutes } = fixture(drive);
    const routes = createRoutes();
    state.connected = true;
    await host.props.home.onOpenDrive!();
    expect(routes.leaveHome).not.toHaveBeenCalled();
  });

  it('gives the Data page its Drive files and templates', () => {
    const { drive } = fakeDrive();
    const { host } = fixture(drive);
    expect(host.props.data).toEqual({ openDrive: drive.openData, pickTemplate: drive.pickTemplate });
  });

  it("shows Drive's save state, or the local one marked Local while connected", () => {
    const { drive, state } = fakeDrive();
    const { host, state: app } = fixture(drive);
    expect(host.saveState).toBe('Saved');
    state.connected = true;
    expect(host.saveState).toBe('Local · Saved');
    app.saveState = 'Unsaved changes';
    expect(host.saveState).toBe('Local · Unsaved changes');
    state.saveState = 'Drive à enregistrer';
    expect(host.saveState).toBe('Drive à enregistrer');
  });
});
