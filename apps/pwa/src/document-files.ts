// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  openDocument,
  saveDocument,
  uuid,
  type CanonicalDocumentValidator,
  type LabelDocument,
} from '@makersbrain/label-editor';

export type DocumentFileHandle = NonNullable<Awaited<ReturnType<typeof saveDocument>>>;
/** Give reusable layouts a fresh identity and leave all input records behind. */
export function emptyLayout(document: LabelDocument): LabelDocument {
  const template = document.template;
  return { ...document, id: uuid(), ...(template && { template: { ...template, records: [], currentRecord: 0 } }) };
}

export interface DocumentFileService {
  open(file?: File): Promise<{ document: LabelDocument; handle?: DocumentFileHandle }>;
  save(document: LabelDocument, existing?: DocumentFileHandle): Promise<DocumentFileHandle | undefined>;
}

export function createDocumentFileService(validator: () => Promise<CanonicalDocumentValidator>): DocumentFileService {
  return {
    open: async (file) => openDocument(file, await validator()),
    save: (document, existing) => saveDocument(document, undefined, existing),
  };
}
