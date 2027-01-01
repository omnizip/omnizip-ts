//! Incremental codec streaming state for the Web Streams adapters.
//!
//! Each state is a push/finish machine over the engine's genuinely
//! incremental encoders/decoders: [`StreamEncoder::push`] accepts plaintext
//! chunks and returns compressed bytes as complete blocks/frames/members are
//! produced, [`StreamDecoder::push`] accepts compressed chunks and returns the
//! plaintext that has become decodable. Neither buffers the whole input or the
//! whole output.
//!
//! Supported codecs (also reported by [`streaming_encoder_codecs`] /
//! [`streaming_decoder_codecs`]):
//!
//! | Codec   | Encoder state                                  | Decoder state                                  |
//! |---------|------------------------------------------------|------------------------------------------------|
//! | gzip    | `GzipStreamingEncoder` (one member, bounded)   | `GzipStreamingDecoder` (multi-member, 32 KiB)  |
//! | deflate | `DeflateStreamingEncoder` (raw RFC 1951)       | `RawDeflateStreamingDecoder` (raw RFC 1951)    |
//! | zstd    | `ChunkedStreamEncoder` (multi-frame)           | `ZstdBlockStreamingDecoder` (bounded window)   |
//! | bzip2   | `ChunkedStreamEncoder` (multi-member)          | `Bzip2StreamingDecoder` (multi-member)         |
//! | lzfse   | `LzfseStreamingEncoder` (1 MiB chunks)         | `LzfseStreamingDecoder` (bounded history)      |
//!
//! Codecs whose engine streaming API buffers the whole input or output
//! (`lzma`, `xz`, `lz4` encode, `bzip3` encode) or that have no incremental
//! decoder are deliberately absent; `npm/index.js` keeps those on the
//! documented buffered one-shot path.

use omnizip::archive_core::formats::gzip::{
    GzipOptions, GzipStreamingDecoder, GzipStreamingEncoder,
};
use omnizip::bzip2::{Bzip2Codec, Bzip2StreamingDecoder};
use omnizip::codecs::streaming::{ChunkedStreamEncoder, StreamingDecoder, StreamingEncoder};
use omnizip::codecs::CompressionLevel;
use omnizip::libdeflate::deflate_dynamic::DeflateStreamingEncoder;
use omnizip::libdeflate::streaming::RawDeflateStreamingDecoder;
use omnizip::lzfse::{LzfseStreamingDecoder, LzfseStreamingEncoder};
use omnizip::zstd::streaming::ZstdBlockStreamingDecoder;
use omnizip::zstd::ZstdCodec;
use wasm_bindgen::prelude::*;

/// Default plaintext chunk size for the chunked encoders (zstd frames and
/// bzip2 members): 256 KiB. Bounds per-push resident plaintext plus the
/// in-flight encoded chunk.
pub const DEFAULT_CHUNK_SIZE: usize = 256 * 1024;

const ENCODER_CODECS: [&str; 5] = ["bzip2", "deflate", "gzip", "lzfse", "zstd"];
const DECODER_CODECS: [&str; 5] = ["bzip2", "deflate", "gzip", "lzfse", "zstd"];

fn js_err(err: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&err.to_string())
}

enum EncoderState {
    Gzip(GzipStreamingEncoder),
    Deflate(DeflateStreamingEncoder),
    Chunked(ChunkedStreamEncoder),
    Lzfse(LzfseStreamingEncoder),
}

impl EncoderState {
    fn write(&mut self, input: &[u8]) -> Result<Vec<u8>, String> {
        match self {
            Self::Gzip(enc) => Ok(enc.write(input)),
            Self::Deflate(enc) => Ok(enc.write(input)),
            Self::Chunked(enc) => {
                StreamingEncoder::write(enc, input).map_err(|e| e.to_string())?;
                Ok(enc.take_output())
            }
            Self::Lzfse(enc) => {
                StreamingEncoder::write(enc, input).map_err(|e| e.to_string())?;
                Ok(enc.take_output())
            }
        }
    }

    fn finish(self) -> Result<Vec<u8>, String> {
        match self {
            Self::Gzip(enc) => enc.finish().map_err(|e| e.to_string()),
            Self::Deflate(enc) => enc.finish().map_err(|e| e.to_string()),
            Self::Chunked(enc) => StreamingEncoder::finish(enc).map_err(|e| e.to_string()),
            Self::Lzfse(enc) => StreamingEncoder::finish(enc).map_err(|e| e.to_string()),
        }
    }
}

enum DecoderState {
    Gzip(GzipStreamingDecoder),
    Deflate(RawDeflateStreamingDecoder),
    Zstd(ZstdBlockStreamingDecoder),
    Bzip2(Bzip2StreamingDecoder),
    Lzfse(LzfseStreamingDecoder),
}

impl DecoderState {
    fn write(&mut self, input: &[u8]) -> Result<Vec<u8>, String> {
        match self {
            Self::Gzip(dec) => dec.write(input).map_err(|e| e.to_string()),
            Self::Deflate(dec) => dec.write(input).map_err(|e| e.to_string()),
            Self::Zstd(dec) => dec.write(input).map_err(|e| e.to_string()),
            Self::Bzip2(dec) => dec.write(input).map_err(|e| e.to_string()),
            Self::Lzfse(dec) => dec.write(input).map_err(|e| e.to_string()),
        }
    }

    fn finish(self) -> Result<Vec<u8>, String> {
        match self {
            Self::Gzip(dec) => StreamingDecoder::finish(dec).map_err(|e| e.to_string()),
            Self::Deflate(dec) => StreamingDecoder::finish(dec).map_err(|e| e.to_string()),
            Self::Zstd(dec) => StreamingDecoder::finish(dec).map_err(|e| e.to_string()),
            Self::Bzip2(dec) => StreamingDecoder::finish(dec).map_err(|e| e.to_string()),
            Self::Lzfse(dec) => StreamingDecoder::finish(dec).map_err(|e| e.to_string()),
        }
    }
}

/// Incremental codec encoder state (incremental engine state only).
///
/// ```js
/// const enc = new StreamEncoder("zstd", 3);
/// const a = enc.push(chunk1);          // compressed bytes so far
/// const b = enc.push(chunk2, true);    // feed + finish, returns the tail
/// // or feed everything with push(chunk) and call enc.finish()
/// ```
#[wasm_bindgen(js_name = StreamEncoder)]
pub struct StreamEncoder {
    inner: Option<EncoderState>,
    finished: bool,
}

#[wasm_bindgen]
impl StreamEncoder {
    /// Create an encoder for `codec` at optional `level` (codec default when
    /// omitted). `chunk_size` (bytes) applies to the chunked codecs (`zstd`,
    /// `bzip2`) and defaults to [`DEFAULT_CHUNK_SIZE`].
    #[wasm_bindgen(constructor)]
    pub fn new(
        codec: &str,
        level: Option<u8>,
        chunk_size: Option<u32>,
    ) -> Result<StreamEncoder, JsValue> {
        Self::new_state(codec, level, chunk_size).map_err(js_err)
    }

    /// Feed plaintext bytes; returns whatever compressed bytes have been
    /// produced. When `is_final` is truthy the stream is also finished and
    /// the remaining tail (header/trailer/final block/final frame) is
    /// appended to the returned bytes.
    pub fn push(&mut self, chunk: &[u8], is_final: Option<bool>) -> Result<Vec<u8>, JsValue> {
        self.push_inner(chunk, is_final.unwrap_or(false))
            .map_err(js_err)
    }

    /// Finish the stream and return the remaining compressed bytes.
    pub fn finish(&mut self) -> Result<Vec<u8>, JsValue> {
        self.finish_inner().map_err(js_err)
    }
}

impl StreamEncoder {
    fn new_state(
        codec: &str,
        level: Option<u8>,
        chunk_size: Option<u32>,
    ) -> Result<StreamEncoder, String> {
        let name = codec.to_ascii_lowercase();
        let lvl = level.unwrap_or_else(|| crate::default_level(&name));
        let chunk = usize::try_from(chunk_size.unwrap_or(DEFAULT_CHUNK_SIZE as u32))
            .unwrap_or(DEFAULT_CHUNK_SIZE)
            .max(1);
        let inner = match name.as_str() {
            "gzip" => {
                let opts = GzipOptions {
                    level: lvl.min(9),
                    ..Default::default()
                };
                EncoderState::Gzip(GzipStreamingEncoder::new(&opts))
            }
            "deflate" => EncoderState::Deflate(DeflateStreamingEncoder::with_level(lvl.min(9))),
            "zstd" => EncoderState::Chunked(ChunkedStreamEncoder::new(
                Box::new(ZstdCodec),
                CompressionLevel::new(lvl),
                chunk,
            )),
            "bzip2" => EncoderState::Chunked(ChunkedStreamEncoder::new(
                Box::new(Bzip2Codec),
                CompressionLevel::new(lvl),
                chunk,
            )),
            "lzfse" => {
                if lvl > 9 {
                    return Err(format!("lzfse level {lvl} out of range (expected 0..=9)"));
                }
                EncoderState::Lzfse(LzfseStreamingEncoder::new())
            }
            other => {
                return Err(format!(
                    "codec '{other}' has no incremental streaming encoder (available: {})",
                    ENCODER_CODECS.join(", ")
                ))
            }
        };
        Ok(StreamEncoder {
            inner: Some(inner),
            finished: false,
        })
    }

    fn push_inner(&mut self, chunk: &[u8], is_final: bool) -> Result<Vec<u8>, String> {
        if self.finished {
            return Err("stream encoder already finished".to_string());
        }
        let mut out = {
            let inner = self
                .inner
                .as_mut()
                .ok_or_else(|| "stream encoder already finished".to_string())?;
            inner.write(chunk)?
        };
        if is_final {
            let tail = self.finish_inner()?;
            out.extend_from_slice(&tail);
        }
        Ok(out)
    }

    fn finish_inner(&mut self) -> Result<Vec<u8>, String> {
        if self.finished {
            return Err("stream encoder already finished".to_string());
        }
        self.finished = true;
        let inner = self
            .inner
            .take()
            .ok_or_else(|| "stream encoder already finished".to_string())?;
        inner.finish()
    }
}

/// Incremental codec decoder state (incremental engine state only).
///
/// ```js
/// const dec = new StreamDecoder("zstd");
/// const a = dec.push(chunk1);          // decoded bytes available so far
/// const b = dec.push(chunk2, true);    // feed + finish, returns the tail
/// ```
#[wasm_bindgen(js_name = StreamDecoder)]
pub struct StreamDecoder {
    inner: Option<DecoderState>,
    finished: bool,
    expected_size: Option<usize>,
    produced: usize,
}

#[wasm_bindgen]
impl StreamDecoder {
    /// Create a decoder for `codec`. When `expected_size` is given, finishing
    /// verifies the total decoded length matches.
    #[wasm_bindgen(constructor)]
    pub fn new(codec: &str, expected_size: Option<usize>) -> Result<StreamDecoder, JsValue> {
        Self::new_state(codec, expected_size).map_err(js_err)
    }

    /// Feed compressed bytes; returns the plaintext decoded so far. When
    /// `is_final` is truthy the stream is also finished and any remaining
    /// plaintext is appended to the returned bytes.
    pub fn push(&mut self, chunk: &[u8], is_final: Option<bool>) -> Result<Vec<u8>, JsValue> {
        self.push_inner(chunk, is_final.unwrap_or(false))
            .map_err(js_err)
    }

    /// Finish the stream and return the remaining plaintext.
    pub fn finish(&mut self) -> Result<Vec<u8>, JsValue> {
        self.finish_inner().map_err(js_err)
    }
}

impl StreamDecoder {
    fn new_state(codec: &str, expected_size: Option<usize>) -> Result<StreamDecoder, String> {
        let name = codec.to_ascii_lowercase();
        let inner = match name.as_str() {
            "gzip" => DecoderState::Gzip(GzipStreamingDecoder::new()),
            "deflate" => DecoderState::Deflate(RawDeflateStreamingDecoder::new()),
            "zstd" => DecoderState::Zstd(ZstdBlockStreamingDecoder::new()),
            "bzip2" => DecoderState::Bzip2(Bzip2StreamingDecoder::new()),
            "lzfse" => DecoderState::Lzfse(LzfseStreamingDecoder::new()),
            other => {
                return Err(format!(
                    "codec '{other}' has no incremental streaming decoder (available: {})",
                    DECODER_CODECS.join(", ")
                ))
            }
        };
        Ok(StreamDecoder {
            inner: Some(inner),
            finished: false,
            expected_size,
            produced: 0,
        })
    }

    fn push_inner(&mut self, chunk: &[u8], is_final: bool) -> Result<Vec<u8>, String> {
        if self.finished {
            return Err("stream decoder already finished".to_string());
        }
        let mut out = {
            let inner = self
                .inner
                .as_mut()
                .ok_or_else(|| "stream decoder already finished".to_string())?;
            inner.write(chunk)?
        };
        self.produced = self.produced.saturating_add(out.len());
        if is_final {
            let tail = self.finish_inner()?;
            out.extend_from_slice(&tail);
        }
        Ok(out)
    }

    fn finish_inner(&mut self) -> Result<Vec<u8>, String> {
        if self.finished {
            return Err("stream decoder already finished".to_string());
        }
        self.finished = true;
        let inner = self
            .inner
            .take()
            .ok_or_else(|| "stream decoder already finished".to_string())?;
        let tail = inner.finish()?;
        self.produced = self.produced.saturating_add(tail.len());
        if let Some(want) = self.expected_size {
            if self.produced != want {
                return Err(format!(
                    "decompressed size mismatch: expected {want}, got {}",
                    self.produced
                ));
            }
        }
        Ok(tail)
    }
}

/// Codecs accepted by [`StreamEncoder`] (incremental engine encoders).
#[wasm_bindgen]
pub fn streaming_encoder_codecs() -> Vec<String> {
    ENCODER_CODECS.iter().map(|s| (*s).to_string()).collect()
}

/// Codecs accepted by [`StreamDecoder`] (incremental engine decoders).
#[wasm_bindgen]
pub fn streaming_decoder_codecs() -> Vec<String> {
    DECODER_CODECS.iter().map(|s| (*s).to_string()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use omnizip::codecs::Codec;

    fn data(len: usize) -> Vec<u8> {
        (0..len)
            .map(|i| u8::try_from((i * 31 + 7) % 251).expect("<251"))
            .collect()
    }

    fn feed(enc: &mut StreamEncoder, input: &[u8], step: usize) -> Vec<u8> {
        let mut out = Vec::new();
        for piece in input.chunks(step) {
            out.extend_from_slice(&enc.push_inner(piece, false).expect("push"));
        }
        out.extend_from_slice(&enc.finish_inner().expect("finish"));
        out
    }

    fn decode(dec: &mut StreamDecoder, input: &[u8], step: usize) -> Vec<u8> {
        let mut out = Vec::new();
        for piece in input.chunks(step) {
            out.extend_from_slice(&dec.push_inner(piece, false).expect("push"));
        }
        out.extend_from_slice(&dec.finish_inner().expect("finish"));
        out
    }

    #[test]
    fn streaming_codecs_roundtrip_any_partition() {
        let payload = data(300_000);
        for codec in ENCODER_CODECS {
            let mut enc = StreamEncoder::new_state(codec, Some(3), None).expect("encoder");
            let compressed = feed(&mut enc, &payload, 4_001);
            for step in [1usize, 17, 9_999, compressed.len().max(1)] {
                let mut dec =
                    StreamDecoder::new_state(codec, Some(payload.len())).expect("decoder");
                let plain = decode(&mut dec, &compressed, step);
                assert_eq!(plain, payload, "codec {codec} step {step}");
            }
        }
    }

    #[test]
    fn push_final_flushes_tail() {
        let payload = data(100_000);
        for codec in ENCODER_CODECS {
            let mut enc = StreamEncoder::new_state(codec, Some(3), None).expect("encoder");
            let mut compressed = Vec::new();
            let mid = payload.len() / 2;
            compressed.extend_from_slice(&enc.push_inner(&payload[..mid], false).expect("push"));
            compressed
                .extend_from_slice(&enc.push_inner(&payload[mid..], true).expect("push final"));
            assert!(
                enc.finish_inner().is_err(),
                "{codec} finish after final errors"
            );

            let mut dec = StreamDecoder::new_state(codec, Some(payload.len())).expect("decoder");
            let mut plain = Vec::new();
            let c_mid = compressed.len() / 2;
            plain.extend_from_slice(&dec.push_inner(&compressed[..c_mid], false).expect("push"));
            plain.extend_from_slice(
                &dec.push_inner(&compressed[c_mid..], true)
                    .expect("push final"),
            );
            assert_eq!(plain, payload, "codec {codec}");
        }
    }

    #[test]
    fn expected_size_mismatch_errors() {
        let payload = data(10_000);
        let mut enc = StreamEncoder::new_state("zstd", Some(3), None).expect("encoder");
        let compressed = feed(&mut enc, &payload, 1_000);
        let mut dec = StreamDecoder::new_state("zstd", Some(payload.len() + 1)).expect("decoder");
        let _ = dec.push_inner(&compressed, false).expect("push");
        let err = match dec.finish_inner() {
            Ok(_) => panic!("size mismatch must error"),
            Err(e) => e,
        };
        assert!(format!("{err:?}").contains("size mismatch"), "{err:?}");
    }

    #[test]
    fn unknown_codec_reports_available() {
        let err = StreamEncoder::new_state("brotli", None, None)
            .err()
            .unwrap_or_default();
        assert!(err.contains("available"), "{err}");
        assert!(StreamDecoder::new_state("lzma", None).is_err());
    }

    #[test]
    fn incremental_output_before_finish() {
        // Large repetitive input: each codec yields some output before finish.
        // LZFSE encodes in 1 MiB chunks; the others emit from ~256-300 KiB.
        for codec in ENCODER_CODECS {
            let len = if codec == "lzfse" { 1_100_000 } else { 600_000 };
            let payload = vec![b'a'; len];
            let mut enc = StreamEncoder::new_state(codec, Some(3), None).expect("encoder");
            let mid = enc.push_inner(&payload, false).expect("push");
            assert!(
                !mid.is_empty(),
                "codec {codec} produced no output before finish"
            );
        }
    }

    #[test]
    fn gzip_stream_matches_one_shot_bytes() {
        let payload = data(50_000);
        let mut enc = StreamEncoder::new_state("gzip", Some(3), None).expect("encoder");
        let streamed = feed(&mut enc, &payload, 1_234);
        let mut e = GzipStreamingEncoder::new(&GzipOptions {
            level: 3,
            ..Default::default()
        });
        let mut expected = e.write(&payload);
        expected.extend_from_slice(&e.finish().expect("finish"));
        assert_eq!(streamed, expected);
        let _ = bzip2_codec_smoke();
    }

    fn bzip2_codec_smoke() -> bool {
        let payload = data(1000);
        let c = Bzip2Codec
            .compress(&payload, CompressionLevel::new(3))
            .expect("bzip2");
        Bzip2Codec
            .decompress(&c, payload.len() as u32)
            .expect("bzip2 decode")
            == payload
    }
}
