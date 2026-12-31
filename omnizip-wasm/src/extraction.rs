//! wasm-bindgen binding: single-level and recursive archive extraction for JS/TS.
//!
//! ```js
//! import init, { extraction } from "omnizip";
//! await init();
//! const files = extraction.extract(bytes, "hello.zip"); // [[path, Uint8Array], ...]
//! ```

use omnizip::extraction::walker::{extract_once, extract_recursive as extract_recursive_files};
use wasm_bindgen::prelude::*;

/// The archive format of `data` (e.g. `"zip"`), or `undefined`.
#[wasm_bindgen(js_name = extraction_detect)]
pub fn detect_archive(data: &[u8]) -> Option<&'static str> {
    omnizip::extraction::detect_bytes(data)
}

/// One extracted file: the `/`-separated path and its decoded bytes.
#[wasm_bindgen(getter_with_clone)]
pub struct WasmExtracted {
    pub path: String,
    content: Vec<u8>,
}

#[wasm_bindgen]
impl WasmExtracted {
    /// The decoded content.
    #[wasm_bindgen(getter)]
    pub fn content(&self) -> Vec<u8> {
        self.content.clone()
    }
}

/// Extract `data` (whose file name is `source_name`) once; nested
/// archive entries stay raw leaf files.
#[wasm_bindgen(js_name = extraction_extract)]
pub fn extract(data: &[u8], source_name: &str) -> Result<Vec<WasmExtracted>, JsValue> {
    let mut out = Vec::new();
    extract_once(data, source_name, 0, &mut out).map_err(|e| JsValue::from_str(&e.to_string()))?;
    Ok(out
        .into_iter()
        .map(|f| WasmExtracted {
            path: f.path,
            content: f.content,
        })
        .collect())
}

/// Extract `data` recursively: nested archives are expanded in place,
/// with their contents placed under a path named after the archive.
#[wasm_bindgen(js_name = extraction_extract_recursive)]
pub fn extract_recursive(data: &[u8], source_name: &str) -> Result<Vec<WasmExtracted>, JsValue> {
    let out = extract_recursive_files(data, source_name)
        .map_err(|e| JsValue::from_str(&e.to_string()))?;
    Ok(out
        .into_iter()
        .map(|f| WasmExtracted {
            path: f.path,
            content: f.content,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    const HELLO: &[u8] = include_bytes!("../../fixtures/hello.zip");

    #[test]
    fn detects_and_extracts_once() {
        assert_eq!(detect_archive(HELLO), Some("zip"));
        let files = extract(HELLO, "hello.zip").expect("extract");
        let pairs: Vec<(String, Vec<u8>)> = files
            .into_iter()
            .map(|f| (f.path.clone(), f.content()))
            .collect();
        assert_eq!(
            pairs,
            vec![
                ("hello.txt".to_string(), b"hello\n".to_vec()),
                ("dir/nested.txt".to_string(), b"nested\n".to_vec()),
            ]
        );
    }

    #[test]
    fn extracts_recursively_at_parity() {
        let once = extract(HELLO, "hello.zip").expect("extract");
        let recursive = extract_recursive(HELLO, "hello.zip").expect("recursive");
        let once_pairs: Vec<(String, Vec<u8>)> =
            once.iter().map(|f| (f.path.clone(), f.content())).collect();
        let recursive_pairs: Vec<(String, Vec<u8>)> = recursive
            .iter()
            .map(|f| (f.path.clone(), f.content()))
            .collect();
        assert_eq!(recursive_pairs, once_pairs);
    }
}
