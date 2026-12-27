// SPDX-License-Identifier: AGPL-3.0-or-later
//! The Studio module plus rc-zip 5.4 (sans-I/O state machines, deflate
//! through miniz_oxide), to size it and to try its I/O model: the state
//! machine asks for bytes at an offset and the caller supplies them, so the
//! reads can come from `Blob.slice` or HTTP ranges. Here the caller passes
//! the whole file and the driver copies what the machine asks for, which is
//! what an asynchronous host would do one request at a time.
extern crate mb_studio_wasm;

use rc_zip::fsm::{ArchiveFsm, EntryFsm, FsmResult};
use wasm_bindgen::prelude::*;

fn fail(error: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&error.to_string())
}

/// Finds the central directory and lists the entries, reporting how many
/// reads the machine asked for and how many bytes they took.
#[wasm_bindgen(js_name = s7RcOpen)]
pub fn open(bytes: &[u8]) -> Result<String, JsValue> {
    let mut fsm = ArchiveFsm::new(bytes.len() as u64);
    let (mut reads, mut read_bytes) = (0u32, 0usize);
    let archive = loop {
        if let Some(offset) = fsm.wants_read() {
            let start = offset as usize;
            let space = fsm.space();
            let count = space.len().min(bytes.len().saturating_sub(start));
            space[..count].copy_from_slice(&bytes[start..start + count]);
            fsm.fill(count);
            reads += 1;
            read_bytes += count;
        }
        match fsm.process().map_err(fail)? {
            FsmResult::Continue(next) => fsm = next,
            FsmResult::Done(archive) => break archive,
        }
    };
    let entries: Vec<String> = archive
        .entries()
        .map(|entry| {
            format!(
                "{{\"name\":{:?},\"offset\":{},\"compressed\":{},\"size\":{},\"crc\":{}}}",
                entry.name,
                entry.header_offset,
                entry.compressed_size,
                entry.uncompressed_size,
                entry.crc32
            )
        })
        .collect();
    Ok(format!(
        "{{\"reads\":{reads},\"readBytes\":{read_bytes},\"entries\":[{}]}}",
        entries.join(",")
    ))
}

/// Reads one entry by name through `EntryFsm`, which reads the local header,
/// inflates, and checks the size and CRC-32 against the central directory.
#[wasm_bindgen(js_name = s7RcRead)]
pub fn read(bytes: &[u8], name: &str) -> Result<Vec<u8>, JsValue> {
    let mut fsm = ArchiveFsm::new(bytes.len() as u64);
    let archive = loop {
        if let Some(offset) = fsm.wants_read() {
            let start = offset as usize;
            let space = fsm.space();
            let count = space.len().min(bytes.len().saturating_sub(start));
            space[..count].copy_from_slice(&bytes[start..start + count]);
            fsm.fill(count);
        }
        match fsm.process().map_err(fail)? {
            FsmResult::Continue(next) => fsm = next,
            FsmResult::Done(archive) => break archive,
        }
    };
    let entry = archive.by_name(name).ok_or_else(|| fail("no entry"))?.clone();
    let mut at = entry.header_offset as usize;
    let mut out = vec![0u8; entry.uncompressed_size as usize];
    let mut written = 0;
    let mut fsm = EntryFsm::new(Some(entry), None);
    loop {
        if fsm.wants_read() {
            let space = fsm.space();
            let count = space.len().min(bytes.len().saturating_sub(at));
            space[..count].copy_from_slice(&bytes[at..at + count]);
            fsm.fill(count);
            at += count;
        }
        match fsm.process(&mut out[written..]).map_err(fail)? {
            FsmResult::Continue((next, outcome)) => {
                written += outcome.bytes_written;
                fsm = next;
            }
            FsmResult::Done(_) => break,
        }
    }
    out.truncate(written);
    Ok(out)
}
