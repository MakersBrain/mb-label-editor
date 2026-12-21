// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The local agent: the mb-printer service on this computer. It pairs with a token, which stays in this browser, and
 * prints to the connection the service saved, which a reload restores by id. `register` adds its print route, the
 * Local service dialog, the token field in the File menu, its recovery of interrupted jobs and the local connection of
 * the printer panel.
 */
import { JobJournal, LocalApiPrintRoute, type LocalApiConnection, type PersistedJob } from '@makersbrain/studio-editor';
import type { IntegrationHost } from '../../app/integrations.svelte.js';
import LocalServiceDialog, { serviceDialog } from './LocalServiceDialog.svelte';
import LocalServiceMenu from './LocalServiceMenu.svelte';
import LocalTokenField from './LocalTokenField.svelte';

export const tokenKey = 'mb-local-api-token';
export const connectionKey = 'mb-local-api-connection';

/** The token, the saved connection and the route. Call it while a component initialises. */
export function createLocalAgent(app: IntegrationHost, storage: Storage = localStorage) {
  let token = $state.raw(storage.getItem(tokenKey) ?? '');
  let connectionId = $state.raw(storage.getItem(connectionKey) ?? '');
  let connection = $state.raw<LocalApiConnection | undefined>();
  const route = new LocalApiPrintRoute({
    token: () => token,
    connection: () => connection,
    journal: new JobJournal(app.studio.database),
  });

  function storeToken() {
    storage.setItem(tokenKey, token);
    app.status('Local service token stored only in this browser.');
  }
  /** Prints through the connection: its printer becomes the model, and the local route the route. */
  function acceptConnection(value: LocalApiConnection | undefined, announce = true) {
    connection = value;
    connectionId = value?.id ?? '';
    if (value) {
      storage.setItem(connectionKey, value.id);
      app.usePrinter(value.model);
      app.selectRoute(route);
    } else storage.removeItem(connectionKey);
    if (announce)
      app.status(
        value ? `Selected ${value.id} via ${value.transport.kind}.` : 'Select a persisted local printer connection.',
      );
  }
  async function recover(job: PersistedJob) {
    if (!connection) {
      app.status('Reconnect the saved local printer before resuming this job.');
      return;
    }
    const result = await route.recover(job, undefined, (value) => app.progress(value));
    app.status(`Local recovery: ${result.outcome}${result.error ? `: ${result.error}` : ''}.`);
  }

  return {
    route,
    /** The pairing token. The token field binds it and stores it on change. */
    get token() {
      return token;
    },
    set token(value: string) {
      token = value;
    },
    /** The connection the service saved, once it was listed or queried; undefined until then. */
    get connection() {
      return connection;
    },
    /** The id of the saved connection, restored on reload. */
    get connectionId() {
      return connectionId;
    },
    storeToken,
    /** Keeps a token the service paired with. */
    acceptToken(value: string) {
      token = value;
      storeToken();
    },
    acceptConnection,
    recover,
    openDialog() {
      app.dialog = serviceDialog;
    },
  };
}

export type LocalAgent = ReturnType<typeof createLocalAgent>;

export function register(app: IntegrationHost, storage?: Storage) {
  const agent = createLocalAgent(app, storage);
  app.addPrintTarget({
    id: agent.route.id,
    label: 'Local service',
    route: agent.route,
    ready: (printer) => agent.connection?.model === printer.id,
    recover: agent.recover,
  });
  app.addPart('file-settings', LocalTokenField, { agent });
  app.addPart('print-menu', LocalServiceMenu, { agent });
  app.addPart('dialogs', LocalServiceDialog, { app, agent });
  app.extend('printPanel', {
    localRoute: agent.route,
    get localConnection() {
      return agent.connection;
    },
    onLocalConnection: (value) => agent.acceptConnection(value),
    onConfigureLocal: agent.openDialog,
    onSelectLocal: () => app.selectRoute(agent.route),
  });
  return agent;
}
