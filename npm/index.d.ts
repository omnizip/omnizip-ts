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

export interface ExtractedFile {
  path: string;
  content: Uint8Array;
}

export declare function compressTransform(
  codec?: string,
  level?: number | null,
): TransformStream<Uint8Array, Uint8Array>;

export declare function decompressTransform(
  codec?: string,
  expectedSize?: number | null,
): TransformStream<Uint8Array, Uint8Array>;

export declare function compressStream(
  readable: ReadableStream<Uint8Array>,
  codec?: string,
  level?: number | null,
): ReadableStream<Uint8Array>;

export declare function decompressStream(
  readable: ReadableStream<Uint8Array>,
  codec?: string,
  expectedSize?: number | null,
): ReadableStream<Uint8Array>;

export declare function createArchiveStream(
  entries: Record<string, StreamEntrySource>,
  format?: string,
): ReadableStream<Uint8Array>;

export declare function extractArchiveStream(
  readable: ReadableStream<Uint8Array>,
  sourceName: string,
): ReadableStream<ExtractedFile>;

export declare function extractRecursiveArchiveStream(
  readable: ReadableStream<Uint8Array>,
  sourceName: string,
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
