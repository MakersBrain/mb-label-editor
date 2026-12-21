// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { OutputProfile, StudioDocument } from '../src/model/generated.js';
import type { DirectRouteKind, OutputBinding, OutputRoute } from '../src/output/output-binding.js';
import { DirectPrintRoute } from '../src/output/print/direct.js';
import type { PrinterSdk } from '../src/engine/sdk-types.js';

/**
 * The binding's route ids are today's route ids (E1-08). `OutputRoute` derives them from the route classes, so these
 * type assertions, which `npm run check` compiles, fail when a route id changes or a direct transport is added.
 */
describe('output binding', () => {
  it('takes the route ids the print routes have today', () => {
    expectTypeOf<DirectRouteKind>().toEqualTypeOf<'bluetooth' | 'usb' | 'serial'>();
    expectTypeOf<OutputRoute>().toEqualTypeOf<
      'web-bluetooth' | 'web-usb' | 'web-serial' | 'local-api' | 'cloud-api' | 'browser-print' | 'download'
    >();
    const kinds: DirectRouteKind[] = ['bluetooth', 'usb', 'serial'];
    const ids = kinds.map((kind) => new DirectPrintRoute({} as PrinterSdk, async () => ({}) as never, kind).id);
    expect(ids).toEqual(['web-bluetooth', 'web-usb', 'web-serial']);
  });

  it('names the document and the profile', () => {
    expectTypeOf<OutputBinding['documentId']>().toEqualTypeOf<StudioDocument['id']>();
    expectTypeOf<OutputBinding['profileId']>().toEqualTypeOf<OutputProfile['id']>();
    expectTypeOf<OutputBinding>().toEqualTypeOf<{
      documentId: string;
      profileId: string;
      route: OutputRoute;
      printerId?: string;
    }>();
  });
});
