export * from "./omnizip_wasm.js";
export { default } from "./omnizip_wasm.js";

import * as wasm from "./omnizip_wasm.js";

export declare const extraction: {
  detect: typeof wasm.extraction_detect;
  extract: typeof wasm.extraction_extract;
  extractRecursive: typeof wasm.extraction_extract_recursive;
};

export type StreamEntrySource =
  | Uint8Array
  | ArrayBuffer
  | ArrayBufferView
  | ReadableStream<Uint8Array>
  | AsyncIterable<Uint8Array>;

export interface StreamOptions {
  /**
   * Maximum input bytes accepted by the buffered one-shot fallback (codecs
   * without incremental state) and by the archive stream adapters, which
   * buffer the whole archive. Defaults to 256 MiB; pass `Infinity` to
   * disable.
   */
  maxBytes?: number;
  /**
   * Plaintext chunk size (bytes) for the incremental chunked encoders
   * (`zstd`, `bzip2`). Defaults to 256 KiB. Ignored by codecs that encode a
   * single continuous stream (`gzip`, `deflate`, `lzfse`).
   */
  chunkSize?: number;
}

export interface ExtractedFile {
  path: string;
  content: Uint8Array;
}

export declare function compressTransform(
  codec?: string,
  level?: number | null,
  options?: StreamOptions,
): TransformStream<Uint8Array, Uint8Array>;

export declare function decompressTransform(
  codec?: string,
  expectedSize?: number | null,
  options?: StreamOptions,
): TransformStream<Uint8Array, Uint8Array>;

export declare function compressStream(
  readable: ReadableStream<Uint8Array>,
  codec?: string,
  level?: number | null,
  options?: StreamOptions,
): ReadableStream<Uint8Array>;

export declare function decompressStream(
  readable: ReadableStream<Uint8Array>,
  codec?: string,
  expectedSize?: number | null,
  options?: StreamOptions,
): ReadableStream<Uint8Array>;

export declare function createArchiveStream(
  entries: Record<string, StreamEntrySource>,
  format?: string,
  options?: StreamOptions,
): ReadableStream<Uint8Array>;

export declare function extractArchiveStream(
  readable: ReadableStream<Uint8Array>,
  sourceName: string,
  options?: StreamOptions,
): ReadableStream<ExtractedFile>;

export declare function extractRecursiveArchiveStream(
  readable: ReadableStream<Uint8Array>,
  sourceName: string,
  options?: StreamOptions,
): ReadableStream<ExtractedFile>;

export declare const streams: {
  compress: typeof compressStream;
  decompress: typeof decompressStream;
  compressTransform: typeof compressTransform;
  decompressTransform: typeof decompressTransform;
  createArchive: typeof createArchiveStream;
  extractArchive: typeof extractArchiveStream;
  extractRecursiveArchive: typeof extractRecursiveArchiveStream;
};
