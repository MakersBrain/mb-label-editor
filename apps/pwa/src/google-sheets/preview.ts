// SPDX-License-Identifier: AGPL-3.0-or-later
import { tr } from '../locale.js';
import type {
  resolveRecord,
  DocumentMaterializer,
  LabelDocument,
  PrinterSdk,
  RasterPreview,
} from '@makersbrain/label-editor';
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
  review: Pick<Review, 'error' | 'printable'>,
  sdk: Pick<PrinterSdk & DocumentMaterializer, 'printerDefinitions' | 'materializeRecord' | 'validate' | 'plan'> & {
    renderForPrint(document: LabelDocument): Promise<Pick<Preview, 'document' | 'raster'>>;
  },
  signal: AbortSignal,
  model = 'm110',
  {
    resolve,
    prepareText,
    onPreview,
  }: {
    resolve?: typeof resolveRecord;
    prepareText?: (rows: LabelDocument[], template: LabelDocument) => Promise<LabelDocument[]>;
    onPreview?: (preview: Preview, completed: number) => void;
  } = {},
) {
  if (review.error) throw new Error(review.error);
  if (!stockMatches(template))
    throw new Error(
      tr(
        'Choose a rectangular 30 × 20 mm template at 203 dpi.',
        'Choisissez un modèle rectangulaire de 30 × 20 mm à 203 dpi.',
      ),
    );
  // Keep the entire set within the SDK wire budget, even though we send one row at a time to WASM.
  const size = new TextEncoder().encode(JSON.stringify(template)).length;
  if (size > maxTemplateBytes || size * review.printable.length > 16 * 1024 * 1024)
    throw new Error(
      tr(
        'Template too large. Reduce the image sizes or select fewer rows.',
        'Modèle trop volumineux. Réduisez les images ou sélectionnez moins de lignes.',
      ),
    );
  const printer = (await sdk.printerDefinitions()).find((item) => item.id === model);
  if (!printer)
    throw new Error(
      tr('This printer model is unavailable in this version.', 'Ce modèle est indisponible dans cette version.'),
    );
  const previews: Record<number, Preview> = {};
  const now = new Date();
  function rowError(row: number) {
    signal.throwIfAborted();
    return new Error(
      tr(
        `Cannot preview row ${row} on the ${model.toUpperCase()}. Check the template and fields.`,
        `Aperçu ${model.toUpperCase()} impossible pour la ligne ${row}. Vérifiez le modèle et les champs.`,
      ),
    );
  }
  const rows = [];
  for (const { row, record } of review.printable) {
    signal.throwIfAborted();
    try {
      const resolved = resolve
        ? resolve(template.template, record, { now, locale: globalThis.navigator?.language })
        : record;
      rows.push(await sdk.materializeRecord(template, resolved));
    } catch {
      throw rowError(row);
    }
  }
  signal.throwIfAborted();
  const documents = prepareText ? await prepareText(rows, template) : rows;
  for (const [index, { row, copies }] of review.printable.entries()) {
    signal.throwIfAborted();
    try {
      const source = documents[index];
      if (!(await sdk.validate(source)).valid) throw new Error();
      signal.throwIfAborted();
      const { document, raster } = await sdk.renderForPrint(source);
      signal.throwIfAborted();
      // Offline preflight only. No transport, connection or job journal is involved.
      await sdk.plan(document, printer, { copies });
      signal.throwIfAborted();
      previews[row] = { row, copies, document, raster };
      onPreview?.(previews[row], index + 1);
    } catch {
      throw rowError(row);
    }
  }
  return previews;
}
