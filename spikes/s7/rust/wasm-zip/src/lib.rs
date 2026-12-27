// SPDX-License-Identifier: AGPL-3.0-or-later
//! The Studio module plus the `zip` crate (9.10, deflate through flate2, which
//! the module already links): open a package from its bytes, read an entry,
//! and rewrite the package with a new `document.json`, copying every other
//! entry raw (`raw_copy_file`, no inflate and no recompression).
extern crate mb_studio_wasm;

use std::cell::RefCell;
use std::io::{Cursor, Read, Write};

use wasm_bindgen::prelude::*;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

thread_local! {
    static ARCHIVE: RefCell<Option<ZipArchive<Cursor<Vec<u8>>>>> = const { RefCell::new(None) };
}

fn fail(error: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&error.to_string())
}

/// Opens a package from all of its bytes (the crate reads through `Read +
/// Seek`, so the bytes live in this module's memory). Returns the entries as
/// JSON: name, method, sizes, CRC-32 and data offset.
#[wasm_bindgen(js_name = s7ZipOpen)]
pub fn open(bytes: Vec<u8>) -> Result<String, JsValue> {
    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(fail)?;
    let mut entries = Vec::new();
    for index in 0..archive.len() {
        let file = archive.by_index_raw(index).map_err(fail)?;
        entries.push(format!(
            "{{\"name\":{:?},\"method\":{},\"compressed\":{},\"size\":{},\"crc\":{},\"dataStart\":{}}}",
            String::from_utf8_lossy(file.name_raw()),
            file.compression().to_u16(),
            file.compressed_size(),
            file.size(),
            file.crc32(),
            file.data_start().unwrap_or(0),
        ));
    }
    ARCHIVE.with(|slot| *slot.borrow_mut() = Some(archive));
    Ok(format!("[{}]", entries.join(",")))
}

/// Reads one entry, inflated and CRC-checked by the crate, never more than
/// its declared size plus one byte.
#[wasm_bindgen(js_name = s7ZipRead)]
pub fn read(name: &str) -> Result<Vec<u8>, JsValue> {
    ARCHIVE.with(|slot| {
        let mut slot = slot.borrow_mut();
        let archive = slot.as_mut().ok_or_else(|| fail("no archive"))?;
        let file = archive.by_name(name).map_err(fail)?;
        let declared = file.size();
        let mut out = Vec::with_capacity(declared as usize);
        file.take(declared + 1).read_to_end(&mut out).map_err(fail)?;
        if out.len() as u64 != declared {
            return Err(fail("size mismatch"));
        }
        Ok(out)
    })
}

/// Writes the package again: a new `document.json` deflated, every other
/// entry copied raw from the open archive, in the archive's order. Returns
/// the new package's bytes.
#[wasm_bindgen(js_name = s7ZipRewrite)]
pub fn rewrite(document: Vec<u8>) -> Result<Vec<u8>, JsValue> {
    ARCHIVE.with(|slot| {
        let mut slot = slot.borrow_mut();
        let archive = slot.as_mut().ok_or_else(|| fail("no archive"))?;
        let capacity = archive.decompressed_size().unwrap_or(0) as usize + 1024 * 1024;
        let mut writer = ZipWriter::new(Cursor::new(Vec::with_capacity(capacity)));
        for index in 0..archive.len() {
            let file = archive.by_index_raw(index).map_err(fail)?;
            if file.name_raw() == b"document.json" {
                drop(file);
                let options =
                    SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
                writer.start_file("document.json", options).map_err(fail)?;
                writer.write_all(&document).map_err(fail)?;
            } else {
                writer.raw_copy_file(file).map_err(fail)?;
            }
        }
        Ok(writer.finish().map_err(fail)?.into_inner())
    })
}

#[wasm_bindgen(js_name = s7ZipClose)]
pub fn close() {
    ARCHIVE.with(|slot| *slot.borrow_mut() = None);
}
