// SPDX-License-Identifier: AGPL-3.0-or-later
//! `s7-check <package.mbs>...`: reads each package with the reference reader
//! of mb-studio-sdk (`tests/package_support/reader.rs`, unchanged) and
//! applies its writer rules (P19). Prints one JSON line per package.
#![allow(dead_code)]

#[path = "../../../../../../mb-studio-sdk/crates/mb-studio-render/tests/package_support/mod.rs"]
mod package_support;

use package_support::reader::{check_writer_rules, read_package};

fn main() {
    let mut failed = false;
    for path in std::env::args().skip(1) {
        let bytes = std::fs::read(&path).expect("readable package");
        let started = std::time::Instant::now();
        let result = read_package(&bytes);
        let read_ms = started.elapsed().as_secs_f64() * 1000.0;
        let line = match result {
            Ok(package) => {
                let writer = check_writer_rules(&bytes);
                failed |= writer.is_err() || !package.notices.is_empty();
                serde_json::json!({
                    "package": path,
                    "bytes": bytes.len(),
                    "accepted": true,
                    "entries": package.entries.len(),
                    "resources": package.resources.len(),
                    "notices": package.notices.iter().map(|n| n.wire()).collect::<Vec<_>>(),
                    "writerRules": writer.err().unwrap_or_else(|| "pass".into()),
                    "readMs": read_ms,
                })
            }
            Err(report) => {
                failed = true;
                serde_json::json!({ "package": path, "accepted": false, "refusal": report.wire() })
            }
        };
        println!("{line}");
    }
    std::process::exit(i32::from(failed));
}
