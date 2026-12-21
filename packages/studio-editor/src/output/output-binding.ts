// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Output bindings: on this device, which route and which printer print one output profile of one document. Types only
 * (story E1-08 in docs/stories/e1-v6-schema.md, plan section 6). Nothing stores or reads a binding before E6a, and no
 * entry point exports these types until then.
 *
 * A v6 document's output profiles hold the intent only (decision D4): the kind of output, colour, resolution, marks,
 * sheet, media and at most a printer model. mb-printer-sdk's `schema/studio-output-profile.md` says who checks each
 * profile field. The route, the printer, its pairing and any token never enter the document: a binding keeps them on
 * the device, in the preferences, for one document and one of its profiles (E1 question 6). The same profile id in
 * another document, or the same document on another device, has a binding of its own. When a document has no binding
 * for a profile, Studio proposes the printer last used for a profile of the same kind and printer model, then asks
 * once ("On this device" in U4 of docs/mb-studio-redesign-handoff.md).
 *
 * Where today's settings go when E3 moves the editor to v6. Until then they stay as they are, and no preference
 * module changes in E1:
 * - `defaultPrinterId` and `defaultRoute` (`preferences.ts:15-16`) become the first binding of a thermal profile.
 *   `defaultRoute` is the binding's `route`. `defaultPrinterId` is a printer model id from mb-printer-core's catalogue,
 *   not a device (`apps/pwa/src/App.svelte:191` looks it up in `printerDefinitions()`), so it chooses which thermal
 *   profile gets that binding, the one with that `printer.model` or else one with no model; the binding's
 *   `printerId` is the device the route itself saved: the local agent's connection (`mb-local-api-connection`,
 *   `apps/pwa/src/integrations/local-agent/local-agent.svelte.ts:15`) or the cloud printer (`mb-cloud-print-printer`,
 *   `apps/pwa/src/integrations/cloud-print/cloud-print.svelte.ts:23`). The `web-*` routes pair in the browser and save
 *   none.
 * - `continuousPrint` (`preferences.ts:19`, per printer model) stays a job option: cut mode, extra feed and chaining
 *   are chosen for each job, not stored in the profile or the binding.
 * - `sheet` (`preferences.ts:18`, `SheetPreferencesV1`: layout, fill order, last custom grid) becomes the defaults Home
 *   offers for a new `label-sheet` profile (E7).
 * - The document's `media.dpi`, `media.printableBounds` and `media.continuousSettings` (`model/model.ts:39`, `:41`,
 *   `:52`) move to the profile, as its `dpi`, `media.printableBounds` and `media.continuous`.
 * - The round trim (`media.shape`, `model/model.ts:42`) and the bleed (`media.bleedMm`, `:44`) stay on the page, as
 *   `trim` and `bleed` (W1).
 */
import type { OutputProfile, StudioDocument } from '../model/generated.js';
import type { CloudPrintRoute } from './print/cloud.js';
import type { DirectPrintRoute } from './print/direct.js';
import type { LocalApiPrintRoute } from './print/local-api.js';

/** The transports of `DirectPrintRoute` (`print/direct.ts:44`): Web Bluetooth, WebUSB and Web Serial. */
export type DirectRouteKind = ConstructorParameters<typeof DirectPrintRoute>[2];

/**
 * The route a binding prints through, by today's route ids: `web-bluetooth`, `web-usb` and `web-serial`
 * (`DirectPrintRoute`, `print/direct.ts:48`), `local-api` (`LocalApiPrintRoute`, `print/local-api.ts:157`) and
 * `cloud-api` (`CloudPrintRoute`, `print/cloud.ts:90`, the `cloudRouteId` of
 * `apps/pwa/src/integrations/cloud-print/cloud-print.svelte.ts:20`). E6a adds `browser-print`, the system print
 * dialog with the vector PDF, and `download`, which saves the output as a file; no route has those ids yet.
 */
export type OutputRoute =
  `web-${DirectRouteKind}` | LocalApiPrintRoute['id'] | CloudPrintRoute['id'] | 'browser-print' | 'download';

/** On this device, how one output profile of one document prints. Kept in the preferences, never in the document. */
export interface OutputBinding {
  /** The document's `id`. With `profileId`, the key of the binding. */
  documentId: StudioDocument['id'];
  /** The `id` of one of that document's output profiles. */
  profileId: OutputProfile['id'];
  route: OutputRoute;
  /**
   * The printer on that route, as the route names it: the local agent's connection id or the cloud printer id. Absent
   * for a route that keeps no printer: the `web-*` routes pair in the browser, and `browser-print` and `download`
   * have none.
   */
  printerId?: string;
}
