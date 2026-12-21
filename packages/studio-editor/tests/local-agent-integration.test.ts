// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  connectionKey,
  register,
  tokenKey,
} from '../../../apps/pwa/src/integrations/local-agent/local-agent.svelte.js';
import LocalServiceDialog from '../../../apps/pwa/src/integrations/local-agent/LocalServiceDialog.svelte';
import LocalServiceMenu from '../../../apps/pwa/src/integrations/local-agent/LocalServiceMenu.svelte';
import LocalTokenField from '../../../apps/pwa/src/integrations/local-agent/LocalTokenField.svelte';
import { LocalApiPrintRoute, type LocalApiConnection, type PersistedJob } from '../src/index.js';
import { fakeRoute, hostFixture, memoryStorage, printers } from './helpers/integration-host.js';

const connection = {
  id: 'desk',
  model: 'm200',
  status: 'ready',
  transport: { kind: 'tcp', address: 'printer.local:9100' },
} as LocalApiConnection;
const job = { id: 'local:1', route: 'local-api', resumable: true } as PersistedJob;

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.restoreAllMocks();
});
function fixture(entries: Record<string, string> = {}) {
  const storage = memoryStorage(entries);
  const value = hostFixture();
  cleanups.push(value.dispose);
  const agent = register(value.host, storage);
  return { ...value, storage, agent };
}

describe('the local agent', () => {
  it('restores the token and the id of the saved connection, but no connection until the service gives it', () => {
    const { agent } = fixture({ [tokenKey]: 'paired', [connectionKey]: 'desk' });
    expect(agent.token).toBe('paired');
    expect(agent.connectionId).toBe('desk');
    expect(agent.connection).toBeUndefined();
    expect(agent.route).toBeInstanceOf(LocalApiPrintRoute);
  });

  it('stores the token only when it changes, and says where', () => {
    const { agent, storage, state } = fixture();
    agent.token = 'typed';
    expect(storage.getItem(tokenKey)).toBeNull();
    agent.storeToken();
    expect(storage.getItem(tokenKey)).toBe('typed');
    expect(state.status).toBe('Local service token stored only in this browser.');
    agent.acceptToken('granted');
    expect(agent.token).toBe('granted');
    expect(storage.getItem(tokenKey)).toBe('granted');
  });

  it('prints through a connection it accepts: its printer, the local route, remembered as the default', () => {
    const { agent, host, storage, state, remembered } = fixture();
    agent.acceptConnection(connection);
    expect(agent.connection).toBe(connection);
    expect(agent.connectionId).toBe('desk');
    expect(storage.getItem(connectionKey)).toBe('desk');
    expect(state.printerId).toBe('m200');
    expect(host.selectedRoute).toBe(agent.route);
    expect(remembered).toEqual(['local-api']);
    expect(state.status).toBe('Selected desk via tcp.');
  });

  it('forgets a connection that is gone and keeps the printer and route', () => {
    const { agent, storage, state, remembered } = fixture({ [connectionKey]: 'desk' });
    agent.acceptConnection(connection);
    agent.acceptConnection(undefined);
    expect(agent.connectionId).toBe('');
    expect(storage.getItem(connectionKey)).toBeNull();
    expect(state.printerId).toBe('m200');
    expect(remembered).toEqual(['local-api']);
    expect(state.status).toBe('Select a persisted local printer connection.');
    agent.acceptConnection(connection, false);
    expect(state.status).toBe('Select a persisted local printer connection.');
  });

  it('offers its route first and is ready only for the connected printer model', () => {
    const { agent, host } = fixture();
    const target = host.printTarget('local-api')!;
    expect(host.printTargets).toEqual([target]);
    expect(target.label).toBe('Local service');
    expect(target.route).toBe(agent.route);
    expect(target.queued).toBeUndefined();
    expect(target.ready(printers[1])).toBe(false);
    agent.acceptConnection(connection);
    expect(target.ready(printers[1])).toBe(true);
    expect(target.ready(printers[0])).toBe(false);
  });

  it('recovers a job only through a connection, with progress in the footer', async () => {
    const { agent, host, state } = fixture();
    const recover = vi.spyOn(agent.route, 'recover').mockImplementation(async (_job, _signal, onProgress) => {
      onProgress?.({ action: 1, actions: 2, bytesSent: 8, totalBytes: 16, phase: 'sending' });
      return { outcome: 'failed', bytesSent: 8, lastCompletedAction: 0, error: 'Paper out' };
    });
    await host.printTarget(job.route)!.recover!(job);
    expect(recover).not.toHaveBeenCalled();
    expect(state.status).toBe('Reconnect the saved local printer before resuming this job.');
    agent.acceptConnection(connection);
    await host.printTarget(job.route)!.recover!(job);
    expect(recover).toHaveBeenCalledWith(job, undefined, expect.any(Function));
    expect(state.progress?.bytesSent).toBe(8);
    expect(state.status).toBe('Local recovery: failed: Paper out.');
    recover.mockResolvedValue({ outcome: 'completed', bytesSent: 16, lastCompletedAction: 1 });
    await host.printTarget(job.route)!.recover!(job);
    expect(state.status).toBe('Local recovery: completed.');
  });

  it('adds the token field, the menu item and the Local service dialog', () => {
    const { agent, host } = fixture();
    expect(host.parts('file-settings')).toEqual([{ component: LocalTokenField, props: { agent } }]);
    expect(host.parts('print-menu')).toEqual([{ component: LocalServiceMenu, props: { agent } }]);
    expect(host.parts('dialogs')).toEqual([{ component: LocalServiceDialog, props: { app: host, agent } }]);
    agent.openDialog();
    expect(host.dialog).toBe('service');
  });

  it('gives the printer panel its route, its connection and the way to configure or select it', () => {
    const { agent, host, state, remembered } = fixture();
    const panel = host.props.printPanel;
    expect(panel.localRoute).toBe(agent.route);
    expect(panel.localConnection).toBeUndefined();
    panel.onLocalConnection!(connection);
    expect(panel.localConnection).toBe(connection);
    expect(state.status).toBe('Selected desk via tcp.');
    panel.onConfigureLocal!();
    expect(host.dialog).toBe('service');
    host.selectRoute(fakeRoute('web-usb'), false);
    panel.onSelectLocal!();
    expect(host.selectedRoute).toBe(agent.route);
    expect(remembered).toEqual(['local-api', 'local-api']);
  });
});
