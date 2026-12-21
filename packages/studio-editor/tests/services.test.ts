// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { resolveServices, type PrinterDefinition, type StudioServices } from '../src/index.js';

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
});
