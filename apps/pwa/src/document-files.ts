// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  openDocument,
  saveDocument,
  type CanonicalDocumentValidator,
  type LabelDocument,
} from '@makersbrain/studio-editor';

export type DocumentFileHandle = NonNullable<Awaited<ReturnType<typeof saveDocument>>>;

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
