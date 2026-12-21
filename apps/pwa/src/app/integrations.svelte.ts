// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What an integration may add to the app and use from it. Google Drive, the local agent and cloud printing each export
 * a `register(app)` that `App.svelte` calls once while it initialises; `App.svelte` then renders what they added and
 * knows nothing else about them.
 *
 * An integration adds:
 * - print routes, which the route select offers in the order they registered, with their recovery of interrupted
 *   jobs;
 * - parts, components that `App.svelte` renders in a slot (a menu, its dialogs, a section of Storage and sync);
 * - props for a page the app shows (Studio Home, the Data page, the printer panel);
 * - the launch the routes open with, and how the save state reads.
 *
 * The integrations use runes, so call `createIntegrationHost` and every `register` while a component initialises: their
 * effects then belong to that component and end with it.
 */
import type { Component, ComponentProps } from 'svelte';
import type {
  DataView,
  DirectPrintPanel,
  EditorPreferences,
  EditorStore,
  PersistedJob,
  PrinterDefinition,
  PrintProgress,
  PrintRoute,
} from '@makersbrain/studio-editor';
import type StudioHome from '../home/StudioHome.svelte';
import type { StudioApp } from './create-app.svelte.js';
import type { RoutesConfig, StudioRoutes } from './routes.svelte.js';

/** Where `App.svelte` renders the parts integrations add, each slot in the order they registered. */
export type IntegrationSlot =
  /** The File menu, after Export JSON, while the original label is open. */
  | 'file-menu'
  /** The File menu, after Theme. */
  | 'file-settings'
  /** The Print menu, before Recover print jobs. */
  | 'print-menu'
  /** The app's dialogs. */
  | 'dialogs'
  /** The My Drive section of Storage and sync. */
  | 'storage';

/** A component and its props, which `App.svelte` renders in a slot. Give a value that changes as a getter. */
export interface IntegrationPart {
  component: Component<Record<string, unknown>>;
  props: Record<string, unknown>;
}

/** While a route only queues single labels, as for a cloud printer that is offline, what the app says. */
export interface QueueNotices {
  /** The status line while the label is queued. */
  status: string;
  /** Shown over batch printing, which the route cannot take. */
  batch: string;
  /** Shown over La Poste sheets, which the route cannot take. */
  laposte: string;
}

/** A print route the route select offers. Give a value that changes as a getter. */
export interface PrintTarget {
  /**
   * The route's id: the value of its option and the `route` of the jobs it records. A target whose id follows its
   * connection, like direct browser printing, gives '' until it connects; no lookup finds it by that.
   */
  readonly id: string;
  /** The option's text. */
  readonly label: string;
  /** The route; the select offers it only while it is defined. */
  readonly route: PrintRoute | undefined;
  /** Whether the current label can print on `printer` through this route. */
  ready(printer: PrinterDefinition): boolean;
  /** Defined while the route only queues single labels. */
  readonly queued?: QueueNotices;
  /** Resumes or retries a job of this route that Recover print jobs found interrupted. */
  recover?(job: PersistedJob): Promise<void>;
}

/** Props an integration adds to a page the app shows. */
export interface IntegrationProps {
  home: Partial<ComponentProps<typeof StudioHome>>;
  data: Partial<ComponentProps<typeof DataView>>;
  printPanel: Partial<ComponentProps<typeof DirectPrintPanel>>;
}

/** The file the page was launched with and the session that opens it; the routes show its dialog first. */
export type IntegrationLaunch = Pick<RoutesConfig, 'drive' | 'launch'>;

/** What `App.svelte` gives the integrations. Every function is called without `this`. */
export interface IntegrationHostConfig {
  /** The services `createApp` built. */
  studio: StudioApp;
  /** The routes. `App.svelte` creates them after the integrations registered, so read them only later. */
  routes(): StudioRoutes;
  /** The store the pages edit. */
  editor(): EditorStore;
  /** The status line in the footer. */
  status(message: string): void;
  /** The selected printer model. */
  printer(): PrinterDefinition | undefined;
  /** Chooses a printer model without announcing it, as a connected printer does. */
  usePrinter(id: string): void;
  /** The print progress shown in the footer. */
  progress(value: PrintProgress | undefined): void;
  /** The open dialog, '' when none is, and how to close it. */
  dialog: { get(): string; set(name: string): void; close(): void };
  /** Why the current label cannot be saved or exported for the selected printer, '' when it can. */
  outputError(): string;
  /** Stores the route chosen last as the default route, with the other preferences. */
  rememberRoute(id: string): void;
  /** The preferences the app stores, and how to restore a portable copy of them. */
  preferences: { read(): EditorPreferences; restore(preferences: EditorPreferences): Promise<void> };
}

export function createIntegrationHost(config: IntegrationHostConfig) {
  const targets: PrintTarget[] = [];
  /** Registration happens once, while the app initialises, so the lists need no reactivity. */
  const parts: Partial<Record<IntegrationSlot, IntegrationPart[]>> = {};
  const props: IntegrationProps = { home: {}, data: {}, printPanel: {} };
  const saveStates: Array<(saveState: string) => string> = [];
  let launch: IntegrationLaunch = { drive: undefined, launch: undefined };
  /** The route chosen last; until one is, the first route the select offers. */
  let selected = $state.raw<PrintRoute>();

  function selectedRoute(): PrintRoute {
    const route = selected ?? targets.find((target) => target.route)?.route;
    if (!route) throw new Error('No print route is registered.');
    return route;
  }

  return {
    /** The services `createApp` built. */
    studio: config.studio,
    get routes() {
      return config.routes();
    },
    get editor() {
      return config.editor();
    },
    status: (message: string) => config.status(message),
    get printer() {
      return config.printer();
    },
    usePrinter: (id: string) => config.usePrinter(id),
    progress: (value: PrintProgress | undefined) => config.progress(value),
    /** The open dialog; setting it opens another one. */
    get dialog() {
      return config.dialog.get();
    },
    set dialog(name: string) {
      config.dialog.set(name);
    },
    closeDialog: () => config.dialog.close(),
    get outputError() {
      return config.outputError();
    },
    preferences: config.preferences,

    /** Adds a print route. The route select offers them in this order. */
    addPrintTarget(target: PrintTarget) {
      targets.push(target);
    },
    /** The print routes, in the order they registered. */
    get printTargets(): readonly PrintTarget[] {
      return targets;
    },
    /**
     * The print route with this id, offered or not: cloud printing keeps its id without a session, so its jobs can
     * still ask to reconnect. An empty id matches nothing, as it is only the id of a route that has not connected.
     */
    printTarget: (id: string) => (id ? targets.find((target) => target.id === id) : undefined),
    /** The route that prints the current label. */
    get selectedRoute() {
      return selectedRoute();
    },
    /** Prints through `route`. Unless `remember` is false, it becomes the default route in the preferences. */
    selectRoute(route: PrintRoute, remember = true) {
      selected = route;
      if (remember) config.rememberRoute(route.id);
    },
    /** When the route with this id prints, the first route the select offers takes over, for example as it ends. */
    releaseRoute(id: string) {
      if (selectedRoute().id === id) selected = undefined;
    },

    /** Adds a component to a slot. */
    addPart<P extends Record<string, unknown>>(slot: IntegrationSlot, component: Component<P>, partProps: P) {
      (parts[slot] ??= []).push({ component: component as unknown as IntegrationPart['component'], props: partProps });
    },
    /** The parts of a slot, in the order they registered. */
    parts: (slot: IntegrationSlot): readonly IntegrationPart[] => parts[slot] ?? [],

    /** Adds props to a page. Getters stay getters, so a prop can change. */
    extend<K extends keyof IntegrationProps>(page: K, pageProps: IntegrationProps[K]) {
      Object.defineProperties(props[page], Object.getOwnPropertyDescriptors(pageProps));
    },
    /** The props integrations add to each page; spread them on the page's component. */
    props,

    /** Sets the launch the routes open with. */
    setLaunch(value: IntegrationLaunch) {
      launch = value;
    },
    /** The launch the routes open with; nothing unless an integration set one. */
    get launch() {
      return launch;
    },

    /** Changes how the save state reads; `describe` gets the document session's own. */
    describeSaveState(describe: (saveState: string) => string) {
      saveStates.push(describe);
    },
    /** The save state, as the integrations describe it. */
    get saveState() {
      return saveStates.reduce((value, describe) => describe(value), config.studio.session.saveState);
    },
  };
}

/** What an integration's `register` receives. */
export type IntegrationHost = ReturnType<typeof createIntegrationHost>;
