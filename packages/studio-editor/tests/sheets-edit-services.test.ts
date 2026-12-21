// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { editLabelServices } from '../../../apps/pwa/src/integrations/google-sheets/edit-services.js';
import type { BrowserSdk } from '../../../apps/pwa/src/app/printer-sdk.js';
import { resolveServices } from '../src/index.js';
import { servicesFromProps } from '../src/ui/services-context.js';
import { derivedValue, reactiveValue } from './helpers/runes.svelte.js';

const sdk = { name: 'loaded SDK' } as unknown as BrowserSdk;
const other = { name: 'another SDK' } as unknown as BrowserSdk;

/** What `LabelEditor` resolves from its props and the context `EditLabels` sets. */
const resolve = (props: Parameters<typeof servicesFromProps>[0], loaded: BrowserSdk | undefined) =>
  resolveServices(
    servicesFromProps(props),
    editLabelServices(() => loaded),
  );

describe("the Sheets editor's services", () => {
  it('give the editor the SDK once it loads, as materializer too, and keep the rows out of browser storage', () => {
    expect(resolve({}, undefined)).toEqual({ printing: {}, assets: {}, host: { persistData: false } });
    expect(resolve({}, sdk)).toEqual({
      printing: { sdk, materializer: sdk },
      assets: {},
      host: { persistData: false },
    });
  });

  it('resolve to what the deprecated props EditLabels passed before resolve to', () => {
    // Before E0-15, EditLabels passed `sdk`, `materializer` and `persistData` as LabelEditor props.
    for (const loaded of [undefined, sdk])
      expect(resolve({}, loaded)).toEqual(
        resolveServices(servicesFromProps({ sdk: loaded, materializer: loaded, persistData: false })),
      );
  });

  it('let those deprecated props still win when a host passes them', () => {
    const resolved = resolve({ sdk: other, materializer: other, persistData: true }, sdk);
    expect(resolved.printing).toEqual({ sdk: other, materializer: other });
    expect(resolved.host).toEqual({ persistData: true });
    // An absent prop leaves the service to the context.
    expect(resolve({ materializer: other }, sdk).printing).toEqual({ sdk, materializer: other });
  });

  it('follow the SDK as it loads, where the editor tracks them', () => {
    // A deep state proxies the SDK it holds, so compare by value.
    const state = reactiveValue({ sdk: undefined as BrowserSdk | undefined });
    const services = editLabelServices(() => state.sdk);
    const resolved = derivedValue(() => resolveServices(servicesFromProps({}), services).printing.sdk);
    expect(resolved.current).toBeUndefined();
    state.sdk = sdk;
    expect(resolved.current).toEqual(sdk);
  });
});
