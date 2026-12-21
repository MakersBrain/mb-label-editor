// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Cloud printing: a session with a print service that holds published printers. The service URL, the tenant and the
 * chosen printer are remembered in this browser; the print-only token stays in memory and is forgotten on reload.
 * `register` adds its print route, the Connect cloud printing and Cloud printers dialogs, their Print menu items and
 * its recovery of interrupted jobs.
 */
import {
  CloudPrintClient,
  CloudPrintRoute,
  JobJournal,
  type CloudPrinter,
  type PersistedJob,
} from '@makersbrain/studio-editor';
import type { IntegrationHost } from '../../app/integrations.svelte.js';
import CloudPrintDialogs, { connectDialog, printersDialog } from './CloudPrintDialogs.svelte';
import CloudPrintMenu from './CloudPrintMenu.svelte';

/** The id of the cloud route, also on the jobs it records. */
export const cloudRouteId = 'cloud-api';
export const urlKey = 'mb-cloud-print-url';
export const tenantKey = 'mb-cloud-print-tenant';
export const printerKey = 'mb-cloud-print-printer';

const queued = {
  status: 'Queueing cloud print…',
  batch:
    'Cloud batch printing requires the selected printer to be online. Queue only one current label while it is offline.',
  laposte:
    'Cloud La Poste printing requires the selected printer to be online. Queue only one current label while it is offline.',
};

/** The session's settings, client, route and printer. Call it while a component initialises. */
export function createCloudPrint(app: IntegrationHost, storage: Storage = localStorage) {
  let url = $state.raw(storage.getItem(urlKey) ?? '');
  let tenant = $state.raw(storage.getItem(tenantKey) ?? '');
  let token = $state('');
  let printerId = $state.raw(storage.getItem(printerKey) ?? '');
  let printer = $state.raw<CloudPrinter | undefined>();
  let client = $state.raw<CloudPrintClient | undefined>();
  let route = $state.raw<CloudPrintRoute | undefined>();

  async function connect() {
    try {
      const baseUrl = url.trim().replace(/\/+$/, '');
      const tenantId = tenant.trim();
      if (!token.trim()) throw new Error('Enter the print-only cloud token for this session.');
      const next = new CloudPrintClient({ baseUrl, tenantId, getAccessToken: () => token });
      await next.listPrinters();
      await next.negotiateCapabilities().catch(() => ({ nativeBatch: false, continuousOptions: false }));
      url = baseUrl;
      tenant = tenantId;
      client = next;
      route = new CloudPrintRoute({
        client: next,
        printer: () => printer,
        journal: new JobJournal(app.studio.database),
      });
      storage.setItem(urlKey, baseUrl);
      storage.setItem(tenantKey, tenantId);
      app.selectRoute(route);
      app.dialog = printersDialog;
      app.status('Cloud print session connected. The token will be forgotten when this page closes.');
    } catch (error) {
      app.status(message(error));
    }
  }
  function end() {
    token = '';
    client = undefined;
    route = undefined;
    printer = undefined;
    app.releaseRoute(cloudRouteId);
    app.status('Cloud print token cleared from this session.');
  }
  function acceptPrinter(value: CloudPrinter | undefined) {
    printer = value;
    printerId = value?.id ?? '';
    if (value) {
      storage.setItem(printerKey, value.id);
      app.usePrinter(value.model);
      if (route) app.selectRoute(route, false);
      app.status(
        `Selected cloud printer ${value.displayName}${value.online ? '' : ' (offline; current labels will queue)'}.`,
      );
    } else storage.removeItem(printerKey);
  }
  async function recover(job: PersistedJob) {
    if (!route) {
      app.dialog = connectDialog;
      app.status('Reconnect the cloud session to resume this job.');
      return;
    }
    const result = await route.recover(job);
    app.status(`Cloud recovery: ${result.outcome}${result.error ? `: ${result.error}` : ''}.`);
  }

  return {
    /** The service URL; the connect dialog binds it. */
    get url() {
      return url;
    },
    set url(value: string) {
      url = value;
    },
    /** The tenant ID; the connect dialog binds it. */
    get tenant() {
      return tenant;
    },
    set tenant(value: string) {
      tenant = value;
    },
    /** The print-only token, kept in memory only; the connect dialog binds it. */
    get token() {
      return token;
    },
    set token(value: string) {
      token = value;
    },
    /** The id of the chosen printer, restored on reload. */
    get printerId() {
      return printerId;
    },
    /** The chosen printer, once the session listed it. */
    get printer() {
      return printer;
    },
    get client() {
      return client;
    },
    /** The route while a session is connected. */
    get route() {
      return route;
    },
    /** Opens the printers once a session is connected, otherwise the connect dialog. */
    openDialog() {
      app.dialog = route ? printersDialog : connectDialog;
    },
    connect,
    /** Forgets the token and the session; another route takes over. */
    end,
    acceptPrinter,
    recover,
  };
}

export type CloudPrint = ReturnType<typeof createCloudPrint>;

export function register(app: IntegrationHost, storage?: Storage) {
  const cloud = createCloudPrint(app, storage);
  app.addPrintTarget({
    id: cloudRouteId,
    label: 'Cloud',
    get route() {
      return cloud.route;
    },
    ready: (printer) => !!cloud.printer?.enabled && cloud.printer.model === printer.id,
    get queued() {
      return cloud.printer?.online ? undefined : queued;
    },
    recover: cloud.recover,
  });
  app.addPart('print-menu', CloudPrintMenu, { cloud });
  app.addPart('dialogs', CloudPrintDialogs, { app, cloud });
  return cloud;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
