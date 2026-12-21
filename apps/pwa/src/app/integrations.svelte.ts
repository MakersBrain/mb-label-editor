// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What an integration may add to the app and use from it. The local agent and cloud printing each export a
 * `register(app)` that `App.svelte` calls once while it initialises; `App.svelte` then renders what they added and
 * knows nothing else about them.
 *
 * An integration adds:
 * - print routes, which the route select offers in the order they registered, with their recovery of interrupted
 *   jobs;
 * - parts, components that `App.svelte` renders in a slot (a menu, the app's dialogs);
 * - props for a page the app shows (the printer panel).
 *
 * The integrations use runes, so call `createIntegrationHost` and every `register` while a component initialises: their
 * effects then belong to that component and end with it.
 */
import type { Component, ComponentProps } from 'svelte';
import type {
  DirectPrintPanel,
  EditorStore,
  PersistedJob,
  PrinterDefinition,
  PrintProgress,
  PrintRoute,
} from '@makersbrain/studio-editor';
import type { StudioApp } from './create-app.svelte.js';

/** Where `App.svelte` renders the parts integrations add, each slot in the order they registered. */
export type IntegrationSlot =
  /** The File menu, after Theme. */
  | 'file-settings'
  /** The Print menu, before Recover print jobs. */
  | 'print-menu'
  /** The app's dialogs. */
  | 'dialogs';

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
  /** The route's id: the value of its option and the `route` of the jobs it records. */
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
  printPanel: Partial<ComponentProps<typeof DirectPrintPanel>>;
}

/** What `App.svelte` gives the integrations. Every function is called without `this`. */
export interface IntegrationHostConfig {
  /** The services `createApp` built. */
  studio: StudioApp;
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
  /** Stores the route chosen last as the default route, with the other preferences. */
  rememberRoute(id: string): void;
}

export function createIntegrationHost(config: IntegrationHostConfig) {
  const targets: PrintTarget[] = [];
  /** Registration happens once, while the app initialises, so the lists need no reactivity. */
  const parts: Partial<Record<IntegrationSlot, IntegrationPart[]>> = {};
  const props: IntegrationProps = { printPanel: {} };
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

    /** Adds a print route. The route select offers them in this order. */
    addPrintTarget(target: PrintTarget) {
      targets.push(target);
    },
    /** The print routes, in the order they registered. */
    get printTargets(): readonly PrintTarget[] {
      return targets;
    },
    /** The print route with this id, offered or not. */
    printTarget: (id: string) => targets.find((target) => target.id === id),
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
  };
}

/** What an integration's `register` receives. */
export type IntegrationHost = ReturnType<typeof createIntegrationHost>;
