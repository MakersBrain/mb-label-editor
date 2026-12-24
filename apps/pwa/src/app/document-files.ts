// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  openDocument,
  saveDocument,
  type CanonicalDocumentValidator,
  type LabelDocument,
} from '@makersbrain/studio-editor';

export type DocumentFileHandle = NonNullable<Awaited<ReturnType<typeof saveDocument>>>;

export interface DocumentFileService {
  /** Reads `file`, or a picked one; `beforeCheck` runs once a file is chosen, before it is checked. */
  open(file?: File, beforeCheck?: () => void): Promise<{ document: LabelDocument; handle?: DocumentFileHandle }>;
  save(document: LabelDocument, existing?: DocumentFileHandle): Promise<DocumentFileHandle | undefined>;
}

export function createDocumentFileService(validator: () => Promise<CanonicalDocumentValidator>): DocumentFileService {
  return {
    open: async (file, beforeCheck) => openDocument(file, await validator(), beforeCheck),
    save: (document, existing) => saveDocument(document, undefined, existing),
  };
}
