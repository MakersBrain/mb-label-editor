// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Reads a package the way the reference reader's tests do (every resource the document names, then the notices) and
 * compares the outcome with the row of the contract's VALID or INVALID table.
 */
import { PackageError, PackageReader, type OpenOptions } from './package-reader.ts';
import { BlobSource } from './source.ts';

export interface Row {
  file: string;
  code?: string;
  item?: number | null;
  notices?: { code: string; item: number | null }[];
}

export async function readWhole(
  blob: Blob,
  options: OpenOptions,
  validate: (bytes: Uint8Array) => boolean | Promise<boolean>,
) {
  try {
    const reader = await PackageReader.open(new BlobSource(blob), options);
    await reader.checkMimetype();
    const { document } = await reader.readDocument(validate);
    for (let item = 0; item < document.resources.length; item++) await reader.readResource(item);
    const notices = await reader.notices(new Set(document.resources.map((r) => r.sha256)));
    return { accepted: true, notices: notices.map((n) => ({ code: n.code, item: n.details?.item ?? null })) };
  } catch (error) {
    if (error instanceof PackageError) return { accepted: false, code: error.code, item: error.details?.item ?? null };
    return { accepted: false, code: 'exception', item: null, message: String(error) };
  }
}

export async function checkRow(
  row: Row,
  blob: Blob,
  options: OpenOptions,
  validate: (bytes: Uint8Array) => boolean | Promise<boolean>,
) {
  const got = await readWhole(blob, options, validate);
  const pass = row.code
    ? !got.accepted && got.code === row.code && got.item === row.item
    : got.accepted && JSON.stringify(got.notices) === JSON.stringify(row.notices);
  return {
    file: row.file,
    pass,
    expected: row.code ? { code: row.code, item: row.item } : { notices: row.notices },
    got,
  };
}
