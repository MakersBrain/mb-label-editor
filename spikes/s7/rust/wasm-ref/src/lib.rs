// SPDX-License-Identifier: AGPL-3.0-or-later
//! The Studio module plus mb-studio-sdk's reference package reader
//! (`tests/package_support/reader.rs`, unchanged), to size what the oracle
//! costs inside the module: it parses every byte itself and uses flate2,
//! crc32fast, sha2 and the v6 validation the module already links.
#![allow(dead_code)]
extern crate mb_studio_wasm;

use wasm_bindgen::prelude::*;

/// What the reader imports from the test fixtures.
mod fixtures {
    use sha2::{Digest, Sha256};
    pub const MIMETYPE: &[u8] = b"application/vnd.makersbrain.studio+zip";
    pub fn sha256_hex(bytes: &[u8]) -> String {
        Sha256::digest(bytes)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect()
    }
}

#[path = "../../../../../../mb-studio-sdk/crates/mb-studio-render/tests/package_support/reader.rs"]
mod reader;

/// Reads a whole package as the contract says (every resource) and returns
/// `{"accepted":true,"resources":n,"notices":[...]}` or the refusal's wire
/// error.
#[wasm_bindgen(js_name = s7RefRead)]
pub fn read(bytes: &[u8]) -> String {
    match reader::read_package(bytes) {
        Ok(package) => serde_json::json!({
            "accepted": true,
            "resources": package.resources.len(),
            "notices": package.notices.iter().map(reader::Report::wire).collect::<Vec<_>>(),
        })
        .to_string(),
        Err(report) => report.wire().to_string(),
    }
}
