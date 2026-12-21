// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  printerKey,
  register,
  tenantKey,
  urlKey,
} from '../../../apps/pwa/src/integrations/cloud-print/cloud-print.svelte.js';
import CloudPrintDialogs from '../../../apps/pwa/src/integrations/cloud-print/CloudPrintDialogs.svelte';
import CloudPrintMenu from '../../../apps/pwa/src/integrations/cloud-print/CloudPrintMenu.svelte';
import { CloudPrintRoute, type CloudPrinter, type PersistedJob } from '../src/index.js';
import { fakeRoute, hostFixture, memoryStorage, printers } from './helpers/integration-host.js';

const cloudPrinter = (online: boolean, enabled = true) =>
  ({
    id: '4b066d0c-1f58-4149-a802-018714a606dd',
    agentId: 'agent-1',
    displayName: 'Packing desk',
    model: 'm110',
    enabled,
    online,
    lastSeenAt: 1,
  }) as CloudPrinter;
const job = { id: 'cloud-job', route: 'cloud-api', resumable: true } as PersistedJob;

/** The print service answers the printer list; anything else is missing. */
function stubService(status = 200) {
  const requests: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      requests.push(url);
      if (url.endsWith('/printers') && status === 200)
        return new Response(JSON.stringify([cloudPrinter(true)]), {
          status,
          headers: { 'content-type': 'application/json' },
        });
      return new Response(JSON.stringify({ error: 'unauthorized', message: 'Bad token' }), {
        status: status === 200 ? 404 : status,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  return requests;
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
function fixture(entries: Record<string, string> = {}) {
  const storage = memoryStorage(entries);
  const value = hostFixture();
  cleanups.push(value.dispose);
  // The local service registers first in the app, so it prints until the cloud connects.
  const local = fakeRoute('local-api');
  value.host.addPrintTarget({ id: 'local-api', label: 'Local service', route: local, ready: () => true });
  const cloud = register(value.host, storage);
  return { ...value, storage, cloud, local };
}
async function connect(cloud: ReturnType<typeof fixture>['cloud']) {
  cloud.url = 'https://print.example.test//';
  cloud.tenant = ' tenant-1 ';
  cloud.token = 'session-token';
  await cloud.connect();
}

describe('cloud printing', () => {
  it('restores the URL, the tenant and the printer id, never a token or a session', () => {
    const { cloud, host } = fixture({ [urlKey]: 'https://print.example.test', [tenantKey]: 't', [printerKey]: 'p' });
    expect([cloud.url, cloud.tenant, cloud.printerId, cloud.token]).toEqual([
      'https://print.example.test',
      't',
      'p',
      '',
    ]);
    expect(cloud.route).toBeUndefined();
    expect(host.printTargets.filter((target) => target.route).map((target) => target.id)).toEqual(['local-api']);
  });

  it('asks for the token before it connects', async () => {
    const { cloud, state } = fixture();
    const requests = stubService();
    cloud.url = 'https://print.example.test';
    cloud.tenant = 'tenant-1';
    await cloud.connect();
    expect(state.status).toBe('Enter the print-only cloud token for this session.');
    expect(requests).toEqual([]);
    expect(cloud.route).toBeUndefined();
  });

  it('connects for the session: it lists the printers, remembers the service and prints through the cloud', async () => {
    const { cloud, host, storage, state, remembered } = fixture();
    const requests = stubService();
    await connect(cloud);
    expect(requests[0]).toBe('https://print.example.test/v1/tenants/tenant-1/printers');
    expect([cloud.url, cloud.tenant]).toEqual(['https://print.example.test', 'tenant-1']);
    expect(storage.getItem(urlKey)).toBe('https://print.example.test');
    expect(storage.getItem(tenantKey)).toBe('tenant-1');
    expect([...Array(storage.length).keys()].map((i) => storage.getItem(storage.key(i)!))).not.toContain(
      'session-token',
    );
    expect(cloud.client).toBeDefined();
    expect(cloud.route).toBeInstanceOf(CloudPrintRoute);
    expect(host.selectedRoute).toBe(cloud.route);
    expect(remembered).toEqual(['cloud-api']);
    expect(host.dialog).toBe('cloud');
    expect(state.status).toBe('Cloud print session connected. The token will be forgotten when this page closes.');
  });

  it('keeps no session when the service refuses', async () => {
    const { cloud, host, state, storage } = fixture();
    stubService(401);
    await connect(cloud);
    expect(state.status).toContain('Bad token');
    expect(cloud.route).toBeUndefined();
    expect(storage.getItem(urlKey)).toBeNull();
    expect(host.selectedRoute.id).toBe('local-api');
  });

  it('opens the printers once connected, the connect dialog before', async () => {
    const { cloud, host } = fixture();
    cloud.openDialog();
    expect(host.dialog).toBe('cloud-connect');
    stubService();
    await connect(cloud);
    host.dialog = '';
    cloud.openDialog();
    expect(host.dialog).toBe('cloud');
  });

  it('prints on the chosen printer without remembering the route again, and says when it will queue', async () => {
    const { cloud, host, storage, state, remembered, local } = fixture();
    cloud.acceptPrinter(cloudPrinter(true));
    // Without a session the printer is kept, and the route stays where it is.
    expect(host.selectedRoute).toBe(local);
    stubService();
    await connect(cloud);
    host.selectRoute(local, false);
    cloud.acceptPrinter(cloudPrinter(false));
    expect(cloud.printer?.online).toBe(false);
    expect(cloud.printerId).toBe(cloudPrinter(false).id);
    expect(storage.getItem(printerKey)).toBe(cloudPrinter(false).id);
    expect(state.printerId).toBe('m110');
    expect(host.selectedRoute).toBe(cloud.route);
    expect(remembered).toEqual(['cloud-api']);
    expect(state.status).toBe('Selected cloud printer Packing desk (offline; current labels will queue).');
    cloud.acceptPrinter(cloudPrinter(true));
    expect(state.status).toBe('Selected cloud printer Packing desk.');
    cloud.acceptPrinter(undefined);
    expect(cloud.printerId).toBe('');
    expect(storage.getItem(printerKey)).toBeNull();
  });

  it('is ready for the enabled printer of the model, and queues while that printer is offline', async () => {
    const { cloud, host } = fixture();
    const target = host.printTarget('cloud-api')!;
    expect(target.label).toBe('Cloud');
    expect(target.queued?.status).toBe('Queueing cloud print…');
    expect(target.queued?.batch).toContain('Cloud batch printing requires the selected printer to be online.');
    expect(target.queued?.laposte).toContain('Cloud La Poste printing requires the selected printer to be online.');
    stubService();
    await connect(cloud);
    expect(target.route).toBe(cloud.route);
    cloud.acceptPrinter(cloudPrinter(true));
    expect(target.queued).toBeUndefined();
    expect(target.ready(printers[0])).toBe(true);
    expect(target.ready(printers[1])).toBe(false);
    cloud.acceptPrinter(cloudPrinter(true, false));
    expect(target.ready(printers[0])).toBe(false);
    cloud.acceptPrinter(cloudPrinter(false));
    expect(target.ready(printers[0])).toBe(true);
    expect(target.queued).toBeDefined();
  });

  it('ending the session forgets the token and hands printing back only when the cloud printed', async () => {
    const { cloud, host, state, local } = fixture();
    stubService();
    await connect(cloud);
    cloud.acceptPrinter(cloudPrinter(true));
    cloud.end();
    expect([cloud.token, cloud.client, cloud.route, cloud.printer]).toEqual(['', undefined, undefined, undefined]);
    expect(host.selectedRoute).toBe(local);
    expect(state.status).toBe('Cloud print token cleared from this session.');
    await connect(cloud);
    const usb = fakeRoute('web-usb');
    host.selectRoute(usb);
    cloud.end();
    expect(host.selectedRoute).toBe(usb);
  });

  it('recovers a job through the session, and asks to reconnect without one', async () => {
    const { cloud, host, state } = fixture();
    await host.printTarget(job.route)!.recover!(job);
    expect(host.dialog).toBe('cloud-connect');
    expect(state.status).toBe('Reconnect the cloud session to resume this job.');
    stubService();
    await connect(cloud);
    const recover = vi
      .spyOn(cloud.route!, 'recover')
      .mockResolvedValue({ outcome: 'failed', bytesSent: 0, lastCompletedAction: -1, error: 'gone' });
    await host.printTarget(job.route)!.recover!(job);
    expect(recover).toHaveBeenCalledWith(job);
    expect(state.status).toBe('Cloud recovery: failed: gone.');
    recover.mockResolvedValue({ outcome: 'completed', bytesSent: 64, lastCompletedAction: 2 });
    await host.printTarget(job.route)!.recover!(job);
    expect(state.status).toBe('Cloud recovery: completed.');
  });

  it('adds its menu items and its two dialogs', () => {
    const { cloud, host } = fixture();
    expect(host.parts('print-menu')).toEqual([{ component: CloudPrintMenu, props: { cloud } }]);
    expect(host.parts('dialogs')).toEqual([{ component: CloudPrintDialogs, props: { app: host, cloud } }]);
  });
});
