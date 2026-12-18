// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DocumentMaterializer, LabelDocument, PrinterSdk, RasterPreview } from '@makersbrain/label-editor';
import type { Review } from './inventory.js';

export interface Preview {
  row: number;
  copies: number;
  document: LabelDocument;
  raster: RasterPreview;
}

export const maxTemplateBytes = 8 * 1024 * 1024;
export function stockMatches({ media }: LabelDocument) {
  return media.shape === 'rectangle' && media.width === 30 && media.height === 20 && media.dpi === 203;
}

export async function preparePreviews(
  template: LabelDocument,
  review: Review,
  sdk: Pick<
    PrinterSdk & DocumentMaterializer,
    'printerDefinitions' | 'materializeRecord' | 'validate' | 'render' | 'plan'
  >,
  signal: AbortSignal,
  model = 'm110',
) {
  if (review.error) throw new Error(review.error);
  if (!stockMatches(template)) throw new Error('Choisissez un modèle rectangulaire de 30 × 20 mm à 203 dpi.');
  // Keep the entire set within the SDK wire budget, even though we send one row at a time to WASM.
  const size = new TextEncoder().encode(JSON.stringify(template)).length;
  if (size > maxTemplateBytes || size * review.printable.length > 16 * 1024 * 1024)
    throw new Error('Modèle trop volumineux. Réduisez les images ou sélectionnez moins de lignes.');
  const printer = (await sdk.printerDefinitions()).find((item) => item.id === model);
  if (!printer) throw new Error('Ce modèle est indisponible dans cette version.');
  const previews: Record<number, Preview> = {};
  for (const { row, copies, record } of review.printable) {
    signal.throwIfAborted();
    try {
      const document = await sdk.materializeRecord(template, record);
      if (!(await sdk.validate(document)).valid) throw new Error();
      signal.throwIfAborted();
      const raster = await sdk.render(document, { exactThermal: true });
      signal.throwIfAborted();
      // Offline preflight only. No transport, connection or job journal is involved.
      await sdk.plan(document, printer, { copies });
      previews[row] = { row, copies, document, raster };
    } catch {
      signal.throwIfAborted();
      throw new Error(
        `Aperçu ${model.toUpperCase()} impossible pour la ligne ${row}. Vérifiez le modèle et les champs.`,
      );
    }
  }
  return previews;
}
