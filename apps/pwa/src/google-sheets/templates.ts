// SPDX-License-Identifier: AGPL-3.0-or-later
import { documentInputs, emptyLayout, openDocument, type LabelDocument } from '@makersbrain/label-editor';
import { tr } from '../locale.js';
import { loadPrinterSdk } from '../sdk.js';
import { validTemplate, type TemplateRef } from './handoff.js';
import { maxTemplateBytes, stockMatches } from './preview.js';

export async function readLayout(file: File) {
  if (file.size > maxTemplateBytes)
    throw new Error(tr('Choose a file up to 8 MiB.', 'Choisissez un fichier de 8 Mio au maximum.'));
  try {
    return emptyLayout((await openDocument(file, await loadPrinterSdk())).document);
  } catch {
    throw new Error(tr('Choose a valid v3 or v4 JSON label.', 'Choisissez une étiquette JSON v3 ou v4 valide.'));
  }
}

export function describeLayout(layout: LabelDocument, driveId?: string): TemplateRef {
  if (!stockMatches(layout))
    throw new Error(
      tr(
        'Choose a rectangular 30 × 20 mm label at 203 dpi.',
        'Choisissez une étiquette rectangulaire de 30 × 20 mm à 203 dpi.',
      ),
    );
  const template = {
    source: driveId ? 'drive' : 'library',
    id: driveId ?? layout.id,
    title: layout.title.trim().slice(0, 256) || tr('Untitled label', 'Étiquette sans titre'),
    fields: documentInputs(layout).fields,
  };
  if (!validTemplate(template))
    throw new Error(
      tr(
        'Invalid template ID or fields. Use up to 64 fields of 128 characters each.',
        'Identifiant ou champs invalides. Utilisez au plus 64 champs de 128 caractères chacun.',
      ),
    );
  return template;
}

export function mappedLayout(layout: LabelDocument, ref: TemplateRef) {
  const { fields } = describeLayout(layout, ref.source === 'drive' ? ref.id : undefined);
  if (fields.length !== ref.fields.length || fields.some((name) => !ref.fields.includes(name)))
    throw new Error(
      tr(
        'Template fields changed. Choose the template again in Configure columns.',
        'Les champs ont changé. Sélectionnez de nouveau le modèle dans Configurer les colonnes.',
      ),
    );
  const clean = emptyLayout(layout);
  // Exclude unused computed columns so unrelated dependencies never need sheet access.
  if (clean.template) clean.template.derived = documentInputs(layout).derived;
  return clean;
}
