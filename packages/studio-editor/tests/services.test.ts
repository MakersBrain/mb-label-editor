// SPDX-License-Identifier: AGPL-3.0-or-later
import { flushSync } from 'svelte';
import { describe, expect, it } from 'vitest';
import { resolveServices, type PrinterDefinition, type StudioServices } from '../src/index.js';
import { RunesPrinting, resolvedPrinterId } from './helpers/services.svelte.js';

const printer = (id: string) => ({ id }) as PrinterDefinition;

describe('resolveServices', () => {
  it('returns every group, empty, when neither props nor context give a service', () => {
    expect(resolveServices({})).toEqual({ printing: {}, assets: {}, host: {} });
    expect(resolveServices({}, {})).toEqual({ printing: {}, assets: {}, host: {} });
  });

  it('uses the context alone', () => {
    const onPrinter = () => {};
    const context: StudioServices = {
      printing: { printers: [printer('a')], printerId: 'a', onPrinter },
      assets: { revision: 3 },
      host: { persistData: false },
    };
    expect(resolveServices({}, context)).toEqual({
      printing: { printers: [printer('a')], printerId: 'a', onPrinter },
      assets: { revision: 3 },
      host: { persistData: false },
    });
  });

  it('uses the props alone', () => {
    const onChooseData = () => {};
    expect(resolveServices({ printing: { printerId: 'b' }, host: { onChooseData } })).toEqual({
      printing: { printerId: 'b' },
      assets: {},
      host: { onChooseData },
    });
  });

  it('lets a prop override the same service in the context and keeps the others', () => {
    const fromContext = () => {};
    const fromProps = () => {};
    const resolved = resolveServices(
      { printing: { printerId: 'props', onPrinter: fromProps }, host: { persistData: false } },
      {
        printing: { printers: [printer('context')], printerId: 'context', onPrinter: fromContext },
        host: { persistData: true },
        assets: { revision: 2 },
      },
    );
    expect(resolved.printing).toEqual({ printers: [printer('context')], printerId: 'props', onPrinter: fromProps });
    expect(resolved.host).toEqual({ persistData: false });
    expect(resolved.assets).toEqual({ revision: 2 });
  });

  it('keeps the context value when a prop is undefined', () => {
    expect(resolveServices({ printing: { printerId: undefined } }, { printing: { printerId: 'a' } }).printing).toEqual({
      printerId: 'a',
    });
  });

  it('reads getters in the context each time it resolves', () => {
    let revision = 1;
    const context: StudioServices = {
      assets: {
        get revision() {
          return revision;
        },
      },
    };
    expect(resolveServices({}, context).assets.revision).toBe(1);
    revision = 2;
    expect(resolveServices({}, context).assets.revision).toBe(2);
  });

  it('reads the accessors of a class instance in the context', () => {
    class Printing {
      #printerId = 'a';
      get printerId() {
        return this.#printerId;
      }
      select(id: string) {
        this.#printerId = id;
      }
    }
    const printing = new Printing();
    expect(resolveServices({}, { printing }).printing).toEqual({ printerId: 'a', select: Printing.prototype.select });
    printing.select('b');
    expect(resolveServices({}, { printing }).printing.printerId).toBe('b');
    expect(resolveServices({ printing: { printerId: 'props' } }, { printing }).printing.printerId).toBe('props');
  });

  it('follows the $state fields of a runes class where the call is tracked', () => {
    const printing = new RunesPrinting();
    const fromContext = resolvedPrinterId({}, { printing });
    const fromProps = resolvedPrinterId({ printing: { printerId: 'props' } }, { printing });
    expect(resolveServices({}, { printing }).printing.printers).toBe(printing.printers);
    expect(fromContext.current).toBe('first');
    printing.printerId = 'second';
    flushSync();
    expect(fromContext.current).toBe('second');
    expect(fromProps.current).toBe('props');
  });
});
