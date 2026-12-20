// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DataReadOptions, DataTable } from '@makersbrain/studio-editor';

export interface FileRequest {
  file: File;
  options: DataReadOptions;
  table?: string;
}

export function fileWorker(read: (request: FileRequest) => Promise<string[] | DataTable>) {
  self.onmessage = async (event: MessageEvent<FileRequest>) => {
    try {
      self.postMessage({ result: await read(event.data) });
    } catch (error) {
      self.postMessage({ error: error instanceof Error ? error.message : 'Unable to read this file.' });
    }
  };
}
