// SPDX-License-Identifier: AGPL-3.0-or-later
import { resolveServices, type PrinterDefinition, type StudioServices } from '../../src/index.js';

/** A printing group kept in a class with `$state` fields, which Svelte compiles to prototype accessors. */
export class RunesPrinting {
  printerId = $state('first');
  printers = $state.raw<PrinterDefinition[]>([]);
}

/** The printer id `resolveServices` gives, followed the way `LabelEditor` follows it: in a `$derived`. */
export function resolvedPrinterId(props: StudioServices, context: StudioServices) {
  const printerId = $derived(resolveServices(props, context).printing.printerId);
  return {
    get current() {
      return printerId;
    },
  };
}
