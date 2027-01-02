//! wasm-bindgen binding for the omnizip engine: codecs, archive formats, and
//! recursive archive extraction.

pub mod extraction;
pub mod formats;
pub mod streaming;

use omnizip::archive_core::security::SecurityPolicy;
use omnizip::archive_core::{
    ArchiveEntry, ArchiveReader, ArchiveWriter, EntryKind, NewEntry, WriteOptions,
};
use omnizip::codecs::{Codec, CompressionLevel};
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;

/// The pure-Rust engine version bundled by this WebAssembly module.
#[wasm_bindgen(js_name = engineVersion)]
pub fn engine_version() -> String {
    omnizip::version().to_string()
}

fn codec_names() -> Vec<&'static str> {
    let mut names = vec![
        "bzip2",
        "deflate",
        "deflate64",
        "gzip",
        "lz4",
        "lz4hc",
        "lzfse",
        "lzma",
        "lzma-alone",
        "libdeflate",
        "lzip",
        "snappy",
        "xz",
        "zlib",
        "zstd",
    ];
    #[cfg(feature = "brotli")]
    names.push("brotli");
    #[cfg(feature = "flac")]
    names.push("flac");
    #[cfg(feature = "fsst")]
    names.push("fsst");
    #[cfg(feature = "glza")]
    names.push("glza");
    #[cfg(feature = "ppmd")]
    {
        names.push("ppmd7");
        names.push("ppmd8");
    }
    #[cfg(feature = "ricepp")]
    names.push("ricepp");
    #[cfg(feature = "blosc")]
    names.push("blosc");
    #[cfg(feature = "zpaq")]
    names.push("zpaq");
    names.sort_unstable();
    names
}

fn js_err(err: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&err.to_string())
}

pub(crate) fn default_level(name: &str) -> u8 {
    match name {
        "zstd" => 3,
        "zpaq" => 3,
        _ => 6,
    }
}

fn compress_inner(data: &[u8], codec: &str, level: Option<u8>) -> Result<Vec<u8>, String> {
    let name = codec.to_ascii_lowercase();
    let lvl = level.unwrap_or_else(|| default_level(&name));
    let cl = CompressionLevel::new(lvl);
    let map = |e: omnizip::codecs::OmnizipError| e.to_string();
    match name.as_str() {
        "zstd" => omnizip::zstd::ZstdCodec.compress(data, cl).map_err(map),
        #[cfg(feature = "brotli")]
        "brotli" => omnizip::brotli::BrotliCodec.compress(data, cl).map_err(map),
        "bzip2" => omnizip::bzip2::Bzip2Codec.compress(data, cl).map_err(map),
        "lzma" | "xz" => omnizip::lzma::LzmaCodec.compress(data, cl).map_err(map),
        "lzma-alone" => {
            let dict_size = [
                1 << 16,
                1 << 20,
                1 << 21,
                1 << 22,
                1 << 22,
                1 << 23,
                1 << 23,
                1 << 24,
                1 << 25,
                1 << 26,
            ][usize::from(lvl.min(9))];
            let opts = omnizip::lzma::LzmaOptions {
                dict_size,
                use_optimal_parser: lvl >= 6,
                ..Default::default()
            };
            omnizip::lzma::lzma_alone_compress_with_options(data, &opts).map_err(|e| e.to_string())
        }
        "lzip" => omnizip::lzma::lzip_compress(data).map_err(|e| e.to_string()),
        "deflate" => omnizip::libdeflate::compress_raw(data, lvl).map_err(map),
        "zlib" | "libdeflate" => omnizip::libdeflate::LibdeflateCodec::new()
            .compress(data, cl)
            .map_err(map),
        "deflate64" => omnizip::deflate64::Deflate64Codec
            .compress(data, cl)
            .map_err(map),
        "gzip" => {
            let opts = omnizip::archive_core::formats::gzip::GzipOptions {
                level: lvl.min(9),
                ..Default::default()
            };
            omnizip::archive_core::formats::gzip::compress(data, &opts).map_err(|e| e.to_string())
        }
        "lz4" => omnizip::lz4::Lz4FastCodec.compress(data, cl).map_err(map),
        "lz4hc" | "lz4-hc" => omnizip::lz4::Lz4HcCodec.compress(data, cl).map_err(map),
        "lzfse" => omnizip::lzfse::LzfseCodec.compress(data, cl).map_err(map),
        "snappy" => omnizip::snappy::SnappyCodec.compress(data, cl).map_err(map),
        #[cfg(feature = "ppmd")]
        "ppmd7" => omnizip::ppmd::ppmd7::Ppmd7Codec::new()
            .compress(data, cl)
            .map_err(map),
        "ppmd8" => omnizip::ppmd::ppmd8::Ppmd8Codec::new()
            .compress(data, cl)
            .map_err(map),
        #[cfg(feature = "zpaq")]
        "zpaq" => omnizip::zpaq::ZpaqCodec.compress(data, cl).map_err(map),
        #[cfg(feature = "glza")]
        "glza" => omnizip::glza::GlzaCodec.compress(data, cl).map_err(map),
        #[cfg(feature = "fsst")]
        "fsst" => omnizip::fsst::FsstCodec.compress(data, cl).map_err(map),
        #[cfg(feature = "ricepp")]
        "ricepp" => omnizip::ricepp::RiceppCodec::new()
            .compress(data, cl)
            .map_err(map),
        #[cfg(feature = "blosc")]
        "blosc" => omnizip::blosc::BloscCodec::new()
            .compress(data, cl)
            .map_err(map),
        #[cfg(feature = "flac")]
        "flac" => omnizip::flac::FlacCodec::new()
            .compress(data, cl)
            .map_err(map),
        other => Err(format!(
            "unknown codec '{other}' (available: {})",
            codec_names().join(", ")
        )),
    }
}

fn decompress_inner(data: &[u8], codec: &str, expected: Option<usize>) -> Result<Vec<u8>, String> {
    let name = codec.to_ascii_lowercase();
    let out = match name.as_str() {
        "zstd" => omnizip::zstd::decompress(data, u32::MAX).map_err(|e| e.to_string())?,
        #[cfg(feature = "brotli")]
        "brotli" => omnizip::brotli::decoder::decode(data).map_err(|e| e.to_string())?,
        "bzip2" => {
            // Multi-member aware: the streaming bzip2 encoder emits one
            // independent .bz2 member per chunk, and bzip2 -d semantics
            // decode concatenated members in order.
            if data.is_empty() {
                return Err("not a bzip2 stream (bad header)".to_string());
            }
            use omnizip::codecs::StreamingDecoder as _;
            let mut dec = omnizip::bzip2::Bzip2StreamingDecoder::new();
            let mut out = dec.write(data).map_err(|e| e.to_string())?;
            out.extend_from_slice(&dec.finish().map_err(|e| e.to_string())?);
            out
        }
        "lzma" | "xz" => omnizip::lzma::xz_decompress(data).map_err(|e| e.to_string())?,
        "lzma-alone" => omnizip::lzma::lzma_alone_decompress(data).map_err(|e| e.to_string())?,
        "lzip" => omnizip::lzma::lzip_decompress(data).map_err(|e| e.to_string())?,
        "deflate" => {
            omnizip::libdeflate::decompress_raw_unknown_len(data).map_err(|e| e.to_string())?
        }
        "zlib" | "libdeflate" => {
            omnizip::libdeflate::decompress_zlib_unknown_len(data).map_err(|e| e.to_string())?
        }
        "deflate64" => {
            let want = expected
                .and_then(|n| u32::try_from(n).ok())
                .unwrap_or(u32::MAX);
            omnizip::deflate64::Deflate64Codec
                .decompress(data, want)
                .map_err(|e| e.to_string())?
        }
        "gzip" => {
            omnizip::archive_core::formats::gzip::decompress(data).map_err(|e| e.to_string())?
        }
        "lzfse" => omnizip::lzfse::decompress(data).map_err(|e| e.to_string())?,
        "lz4" | "lz4hc" | "lz4-hc" => {
            let want = match expected {
                Some(n) => n,
                None if data.len() >= 4 => {
                    u32::from_le_bytes([data[0], data[1], data[2], data[3]]) as usize
                }
                None => return Err("lz4 stream too short to read length prefix".to_string()),
            };
            let want_u32 = u32::try_from(want).map_err(|_| "lz4 expected size exceeds u32")?;
            if name == "lz4" {
                omnizip::lz4::Lz4FastCodec
                    .decompress(data, want_u32)
                    .map_err(|e| e.to_string())?
            } else {
                omnizip::lz4::Lz4HcCodec
                    .decompress(data, want_u32)
                    .map_err(|e| e.to_string())?
            }
        }
        "snappy" => omnizip::snappy::codec::decode(data).map_err(|e| e.to_string())?,
        #[cfg(feature = "ppmd")]
        "ppmd7" | "ppmd8" => {
            // PPMd7's 14-byte container (7-Zip-compatible header) is
            // magic + order + arena size (u32 LE) + uncompressed size
            // (u32 LE): the size is at bytes 10..14. PPMd8's container
            // keeps the uncompressed size at bytes 6..10.
            if name == "ppmd7" {
                if data.len() < 14 {
                    return Err("ppmd7 container too short (need at least 14 bytes)".to_string());
                }
                let want = u32::from_le_bytes([data[10], data[11], data[12], data[13]]);
                omnizip::ppmd::ppmd7::Ppmd7Codec::new()
                    .decompress(data, want)
                    .map_err(|e| e.to_string())?
            } else {
                if data.len() < 10 {
                    return Err("ppmd8 container too short (need at least 10 bytes)".to_string());
                }
                let want = u32::from_le_bytes([data[6], data[7], data[8], data[9]]);
                omnizip::ppmd::ppmd8::Ppmd8Codec::new()
                    .decompress(data, want)
                    .map_err(|e| e.to_string())?
            }
        }
        #[cfg(feature = "zpaq")]
        "zpaq" => omnizip::zpaq::decompress(data).map_err(|e| e.to_string())?,
        #[cfg(feature = "glza")]
        "glza" => omnizip::glza::decompress(data).map_err(|e| e.to_string())?,
        #[cfg(feature = "fsst")]
        "fsst" => omnizip::fsst::decompress(data).map_err(|e| e.to_string())?,
        #[cfg(feature = "ricepp")]
        "ricepp" => omnizip::ricepp::decompress(data).map_err(|e| e.to_string())?,
        #[cfg(feature = "blosc")]
        "blosc" => omnizip::blosc::decompress(data).map_err(|e| e.to_string())?,
        #[cfg(feature = "flac")]
        "flac" => omnizip::flac::decompress(data).map_err(|e| e.to_string())?,
        other => {
            return Err(format!(
                "unknown codec '{other}' (available: {})",
                codec_names().join(", ")
            ))
        }
    };
    if let Some(want) = expected {
        if out.len() != want {
            return Err(format!(
                "decompressed size mismatch: expected {want}, got {}",
                out.len()
            ));
        }
    }
    Ok(out)
}

/// Compress `data` with the named codec (default `"zstd"`).
#[wasm_bindgen]
pub fn compress(data: &[u8], codec: &str, level: Option<u8>) -> Result<Vec<u8>, JsValue> {
    compress_inner(data, codec, level).map_err(js_err)
}

/// Decompress `data` with the named codec (default `"zstd"`).
#[wasm_bindgen]
pub fn decompress(
    data: &[u8],
    codec: &str,
    expected_size: Option<usize>,
) -> Result<Vec<u8>, JsValue> {
    decompress_inner(data, codec, expected_size).map_err(js_err)
}

/// Detect a codec/archive/format name from magic bytes.
#[wasm_bindgen]
pub fn detect_format(data: &[u8]) -> Option<String> {
    use omnizip::archive_core::detect::{detect_format as detect_core, FormatKind};
    let known = match detect_core(data) {
        FormatKind::Tar => Some("tar"),
        FormatKind::Zip => Some("zip"),
        FormatKind::Gzip => Some("gzip"),
        FormatKind::Bzip2 => Some("bzip2"),
        FormatKind::Xz => Some("xz"),
        FormatKind::Zstd => Some("zstd"),
        FormatKind::Lz4 => Some("lz4"),
        FormatKind::SevenZip => Some("7z"),
        FormatKind::Rar4 => Some("rar4"),
        FormatKind::Rar5 => Some("rar5"),
        FormatKind::Cpio => Some("cpio"),
        FormatKind::Lzip => Some("lzip"),
        FormatKind::LzmaAlone => Some("lzma-alone"),
        FormatKind::Cab => Some("cab"),
        FormatKind::Chm => Some("chm"),
        FormatKind::Hlp => Some("hlp"),
        FormatKind::Kwaj => Some("kwaj"),
        FormatKind::Szdd => Some("szdd"),
        FormatKind::Lit => Some("lit"),
        FormatKind::Oab => Some("oab"),
        FormatKind::InstallShield => Some("install_shield"),
        FormatKind::Unknown => None,
        _ => None,
    };
    match known {
        Some(name) => Some(name.to_string()),
        None => omnizip::extraction::detect_bytes(data).map(str::to_string),
    }
}

/// Names of codecs accepted by `compress` / `decompress`.
#[wasm_bindgen]
pub fn list_codecs() -> Vec<String> {
    codec_names().into_iter().map(str::to_string).collect()
}

/// Names of archive formats accepted by `createArchive`.
#[wasm_bindgen]
pub fn list_formats() -> Vec<String> {
    let mut v = vec![
        "zip".to_string(),
        "tar".to_string(),
        "7z".to_string(),
        "cpio".to_string(),
        "xar".to_string(),
        "iso".to_string(),
        "rpm".to_string(),
        "ole".to_string(),
        "tar.gz".to_string(),
        "tar.bz2".to_string(),
        "tar.xz".to_string(),
    ];
    v.sort();
    v
}

fn open_archive_reader(
    data: &[u8],
    password: Option<&str>,
) -> Result<Box<dyn ArchiveReader>, String> {
    use omnizip::archive_core::detect::{detect_format as detect_core, FormatKind};
    match detect_core(data) {
        FormatKind::Zip => Ok(Box::new(
            omnizip::zip::ZipReader::from_bytes(data).map_err(|e| e.to_string())?,
        )),
        FormatKind::Tar => Ok(Box::new(
            omnizip::tar::TarReader::from_bytes(data).map_err(|e| e.to_string())?,
        )),
        FormatKind::Cpio => Ok(Box::new(
            omnizip::cpio::CpioReader::from_bytes(data).map_err(|e| e.to_string())?,
        )),
        FormatKind::SevenZip => Ok(Box::new(
            omnizip::sevenzip::reader::SevenZipReader::from_bytes_with_password(data, password)
                .map_err(|e| e.to_string())?,
        )),
        FormatKind::Rar5 => match password {
            Some(p) => omnizip::rar::rar5::Rar5Reader::from_bytes_with_password(data, p)
                .map(|r| Box::new(r) as Box<dyn ArchiveReader>)
                .map_err(|e| e.to_string()),
            None => omnizip::rar::rar5::Rar5Reader::from_bytes(data)
                .map(|r| Box::new(r) as Box<dyn ArchiveReader>)
                .map_err(|e| e.to_string()),
        },
        FormatKind::Rar4 => match password {
            Some(p) => omnizip::rar::rar3::Rar4Reader::from_bytes_with_password(data, p)
                .map(|r| Box::new(r) as Box<dyn ArchiveReader>)
                .map_err(|e| e.to_string()),
            None => omnizip::rar::rar3::Rar4Reader::from_bytes(data)
                .map(|r| Box::new(r) as Box<dyn ArchiveReader>)
                .map_err(|e| e.to_string()),
        },
        FormatKind::Gzip => {
            let inner = decompress_inner(data, "gzip", None)?;
            open_archive_reader(&inner, password)
        }
        FormatKind::Bzip2 => {
            let inner = decompress_inner(data, "bzip2", None)?;
            open_archive_reader(&inner, password)
        }
        FormatKind::Xz => {
            let inner = decompress_inner(data, "xz", None)?;
            open_archive_reader(&inner, password)
        }
        FormatKind::Zstd => {
            let inner = decompress_inner(data, "zstd", None)?;
            open_archive_reader(&inner, password)
        }
        FormatKind::Lz4 => {
            let inner = decompress_inner(data, "lz4", None)?;
            open_archive_reader(&inner, password)
        }
        FormatKind::LzmaAlone | FormatKind::Lzip => {
            let codec = if matches!(detect_core(data), FormatKind::Lzip) {
                "lzip"
            } else {
                "lzma-alone"
            };
            let inner = decompress_inner(data, codec, None)?;
            open_archive_reader(&inner, password)
        }
        _ => {
            if let Some(reader) = [
                omnizip::iso::reader::IsoReader::from_bytes(data)
                    .ok()
                    .map(|r| Box::new(r) as Box<dyn ArchiveReader>),
                omnizip::rpm::reader::RpmReader::from_bytes(data)
                    .ok()
                    .map(|r| Box::new(r) as Box<dyn ArchiveReader>),
                omnizip::xar::reader::XarReader::from_bytes(data)
                    .ok()
                    .map(|r| Box::new(r) as Box<dyn ArchiveReader>),
                omnizip::ole::reader::OleReader::from_bytes(data)
                    .ok()
                    .map(|r| Box::new(r) as Box<dyn ArchiveReader>),
            ]
            .into_iter()
            .flatten()
            .next()
            {
                return Ok(reader);
            }
            Err("unsupported or unrecognized archive format".to_string())
        }
    }
}

/// One archive entry's metadata.
#[wasm_bindgen(getter_with_clone)]
pub struct ArchiveEntryInfo {
    pub name: String,
    pub size: Option<u64>,
    pub compressed_size: Option<u64>,
    pub crc32: Option<u32>,
    pub mtime: Option<u64>,
    pub mode: Option<u32>,
    pub method: Option<u16>,
    pub kind: String,
    pub link_target: Option<String>,
}

/// One extracted in-memory archive file.
#[wasm_bindgen(getter_with_clone)]
pub struct ArchiveFile {
    pub path: String,
    content: Vec<u8>,
}

#[wasm_bindgen]
impl ArchiveFile {
    #[wasm_bindgen(getter)]
    pub fn content(&self) -> Vec<u8> {
        self.content.clone()
    }
}

fn entry_info(entry: &ArchiveEntry) -> ArchiveEntryInfo {
    let (kind, link_target) = match &entry.kind {
        EntryKind::Regular => ("file".to_string(), None),
        EntryKind::Directory => ("directory".to_string(), None),
        EntryKind::Symlink(t) => ("symlink".to_string(), Some(t.clone())),
        EntryKind::HardLink(t) => ("hardlink".to_string(), Some(t.clone())),
        EntryKind::Other(v) => (format!("other:{v}"), None),
    };
    ArchiveEntryInfo {
        name: entry.name.clone(),
        size: entry.size,
        compressed_size: entry.compressed_size,
        crc32: entry.crc32,
        mtime: entry.mtime,
        mode: entry.mode,
        method: entry.method,
        kind,
        link_target,
    }
}

/// An opened omnizip archive.
#[wasm_bindgen]
pub struct Archive {
    reader: Box<dyn ArchiveReader>,
    entries: Vec<ArchiveEntry>,
}

#[wasm_bindgen]
impl Archive {
    /// Open an archive from bytes. Optional password for 7z/RAR.
    #[wasm_bindgen(constructor)]
    pub fn new(data: &[u8], password: Option<String>) -> Result<Archive, JsValue> {
        let mut reader = open_archive_reader(data, password.as_deref()).map_err(js_err)?;
        let entries = reader.entries().map_err(js_err)?;
        Ok(Archive { reader, entries })
    }

    /// Entry metadata in archive order.
    pub fn entries(&self) -> Vec<ArchiveEntryInfo> {
        self.entries.iter().map(entry_info).collect()
    }

    /// Entry names in archive order.
    pub fn names(&self) -> Vec<String> {
        self.entries.iter().map(|e| e.name.clone()).collect()
    }

    /// Read one entry by index.
    pub fn read(&mut self, index: usize) -> Result<Vec<u8>, JsValue> {
        self.reader.read_entry(index).map_err(js_err)
    }

    /// Read one entry by name.
    pub fn read_by_name(&mut self, name: &str) -> Result<Vec<u8>, JsValue> {
        let index = self
            .entries
            .iter()
            .position(|e| e.name == name)
            .ok_or_else(|| js_err(format!("entry '{name}' not found")))?;
        self.reader.read_entry(index).map_err(js_err)
    }

    /// Extract all regular files into `{path, content}` records.
    pub fn extract(&mut self) -> Result<Vec<ArchiveFile>, JsValue> {
        let entries = self.entries.clone();
        let mut out = Vec::new();
        for (index, entry) in entries.iter().enumerate() {
            if matches!(entry.kind, EntryKind::Regular) {
                let content = self.reader.read_entry(index).map_err(js_err)?;
                out.push(ArchiveFile {
                    path: entry.name.clone(),
                    content,
                });
            }
        }
        Ok(out)
    }

    /// Extract all entries under an in-memory path prefix, honoring the
    /// archive-core security policy (rejects traversal/absolute paths).
    pub fn extract_safe(&mut self) -> Result<Vec<ArchiveFile>, JsValue> {
        let policy = SecurityPolicy::default();
        let entries = self.entries.clone();
        let mut out = Vec::new();
        for (index, entry) in entries.iter().enumerate() {
            let Some(safe) = policy.sanitize_entry(&entry.name).map_err(js_err)? else {
                continue;
            };
            if matches!(entry.kind, EntryKind::Regular) {
                let content = self.reader.read_entry(index).map_err(js_err)?;
                out.push(ArchiveFile {
                    path: safe,
                    content,
                });
            }
        }
        Ok(out)
    }
}

fn build_archive(entries: &[(String, Vec<u8>)], format: &str) -> Result<Vec<u8>, String> {
    let opts = WriteOptions::deterministic();
    let map = |e: omnizip::archive_core::ArchiveError| e.to_string();
    match format.to_ascii_lowercase().as_str() {
        "zip" => {
            let mut w = omnizip::zip::ZipWriter::new();
            for (name, data) in entries {
                w.add_file(&NewEntry::file(name.as_str(), &opts), data, &opts)
                    .map_err(map)?;
            }
            w.finish_bytes().map_err(map)
        }
        "tar" => {
            let mut w = omnizip::tar::TarWriter::new();
            for (name, data) in entries {
                w.add_file(&NewEntry::file(name.as_str(), &opts), data, &opts)
                    .map_err(map)?;
            }
            w.finish_bytes().map_err(map)
        }
        "cpio" => {
            let mut w = omnizip::cpio::CpioWriter::new();
            for (name, data) in entries {
                w.add_file(&NewEntry::file(name.as_str(), &opts), data, &opts)
                    .map_err(map)?;
            }
            w.finish_bytes().map_err(map)
        }
        "xar" => {
            let mut w = omnizip::xar::writer::XarWriter::new();
            for (name, data) in entries {
                w.add_file(&NewEntry::file(name.as_str(), &opts), data, &opts)
                    .map_err(map)?;
            }
            w.finish_bytes(&opts).map_err(map)
        }
        "7z" | "sevenzip" => {
            let mut w = omnizip::sevenzip::writer::SevenZipWriter::new(
                omnizip::sevenzip::writer::SevenZipMethod::Lzma2,
            );
            for (name, data) in entries {
                w.add_file(&NewEntry::file(name.as_str(), &opts), data, &opts)
                    .map_err(map)?;
            }
            w.finish_bytes(&opts).map_err(map)
        }
        "iso" => {
            let mut w = omnizip::iso::writer::IsoWriter::new("OMNIZIP");
            for (name, data) in entries {
                w.add_file(&NewEntry::file(name.as_str(), &opts), data, &opts)
                    .map_err(map)?;
            }
            w.finish_bytes(&opts).map_err(map)
        }
        "rpm" => {
            let mut w = omnizip::rpm::writer::RpmWriter::new("omnizip", "1.0", "1");
            for (name, data) in entries {
                w.add_file(&NewEntry::file(name.as_str(), &opts), data, &opts)
                    .map_err(map)?;
            }
            w.finish_bytes(&opts).map_err(map)
        }
        "ole" => {
            let mut w = omnizip::ole::writer::OleWriter::new();
            for (name, data) in entries {
                w.add_file(&NewEntry::file(name.as_str(), &opts), data, &opts)
                    .map_err(map)?;
            }
            w.finish_bytes().map_err(map)
        }
        "tar.gz" | "tgz" => {
            let tar = build_archive(entries, "tar")?;
            omnizip::archive_core::formats::gzip::compress(
                &tar,
                &omnizip::archive_core::formats::gzip::GzipOptions::default(),
            )
            .map_err(|e| e.to_string())
        }
        "tar.bz2" | "tbz2" => {
            let tar = build_archive(entries, "tar")?;
            omnizip::bzip2::Bzip2Codec
                .compress(&tar, CompressionLevel::default())
                .map_err(|e| e.to_string())
        }
        "tar.xz" | "txz" => {
            let tar = build_archive(entries, "tar")?;
            omnizip::lzma::xz_compress(&tar).map_err(|e| e.to_string())
        }
        other => Err(format!(
            "unsupported archive creation format '{other}' (supported: zip, tar, 7z, cpio, xar, iso, rpm, ole, tar.gz, tar.bz2, tar.xz)"
        )),
    }
}

/// Create archive bytes from a JS object mapping entry names to Uint8Array values.
#[wasm_bindgen]
pub fn create_archive(entries: JsValue, format: &str) -> Result<Vec<u8>, JsValue> {
    let keys = js_sys::Reflect::own_keys(&entries)?;
    let mut items: Vec<(String, Vec<u8>)> = Vec::new();
    for i in 0..keys.length() {
        let key = keys.get(i);
        let Some(name) = key.as_string() else {
            return Err(js_err("entry names must be strings"));
        };
        let value = js_sys::Reflect::get(&entries, &key)?;
        let array = value
            .dyn_into::<js_sys::Uint8Array>()
            .map_err(|_| js_err(format!("entry '{name}' must be a Uint8Array")))?;
        items.push((name, array.to_vec()));
    }
    build_archive(&items, format).map_err(js_err)
}
