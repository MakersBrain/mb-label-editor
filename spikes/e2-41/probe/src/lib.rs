// SPDX-License-Identifier: AGPL-3.0-or-later
//! Parse-cost probe for the E2-41 review: what each step of `validate` costs in wasm.
use mb_studio_render::model::{Container, DocumentLimits, StudioDocument, parse_document_json, validate};

#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn dealloc(p: *mut u8, len: usize) {
    unsafe { drop(Vec::from_raw_parts(p, 0, len)) }
}
fn bytes<'a>(p: *const u8, len: usize) -> &'a [u8] {
    unsafe { std::slice::from_raw_parts(p, len) }
}
/// serde_json to a Value only.
#[unsafe(no_mangle)]
pub extern "C" fn value(p: *const u8, len: usize) -> u32 {
    serde_json::from_slice::<serde_json::Value>(bytes(p, len)).is_ok() as u32
}
/// The I-JSON read `validate` does first.
#[unsafe(no_mangle)]
pub extern "C" fn ijson(p: *const u8, len: usize) -> u32 {
    parse_document_json(bytes(p, len)).is_ok() as u32
}
/// Straight into the model types, no Value, no schema, no rules: the fastest whole-document read.
#[unsafe(no_mangle)]
pub extern "C" fn typed(p: *const u8, len: usize) -> u32 {
    serde_json::from_slice::<StudioDocument>(bytes(p, len)).is_ok() as u32
}
/// The full validate without writing the document back.
#[unsafe(no_mangle)]
pub extern "C" fn checked(p: *const u8, len: usize) -> u32 {
    validate(bytes(p, len), Container::Package, &DocumentLimits::default()).is_ok() as u32
}
/// The full validate and the write-back, as the module's export does.
#[unsafe(no_mangle)]
pub extern "C" fn full(p: *const u8, len: usize) -> u32 {
    match validate(bytes(p, len), Container::Package, &DocumentLimits::default()) {
        Ok(d) => serde_json::to_string(&d).map(|s| s.len() as u32).unwrap_or(0),
        Err(_) => 0,
    }
}
