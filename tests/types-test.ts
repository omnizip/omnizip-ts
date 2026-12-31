// Compile-time API surface test for the published npm declarations.
import init, {
  initSync,
  compress,
  decompress,
  create_archive,
  detect_format,
  list_codecs,
  Archive,
  Cabinet,
  extraction,
  streams,
  compressStream,
  decompressStream,
  compressTransform,
  decompressTransform,
  createArchiveStream,
  extractArchiveStream,
  extractRecursiveArchiveStream,
  type ExtractedFile,
} from "../pkg/index.js";

const packed: Uint8Array = compress(new Uint8Array([1, 2, 3]), "zstd", 3);
const plain: Uint8Array = decompress(packed, "zstd", undefined);
const archive: Uint8Array = create_archive({ "a.txt": new Uint8Array([97]) }, "zip");
const format: string | undefined = detect_format(archive);
const codecs: string[] = list_codecs();
const arc = new Archive(archive, undefined);
const names: string[] = arc.names();
const files = arc.extract();
const cab = new Cabinet(new Uint8Array());
const extracted = extraction.extractRecursive(archive, "a.zip");
const detected = extraction.detect(archive);

const readable = new ReadableStream<Uint8Array>({
  start(controller) {
    controller.enqueue(new Uint8Array([1, 2, 3]));
    controller.close();
  },
});
const compressedStream: ReadableStream<Uint8Array> = compressStream(readable, "zstd", 3);
const decompressedStream: ReadableStream<Uint8Array> = decompressStream(readable, "zstd", 3);
const compressPipe: TransformStream<Uint8Array, Uint8Array> = compressTransform("zstd", 3);
const decompressPipe: TransformStream<Uint8Array, Uint8Array> = decompressTransform("zstd");
const archiveStream: ReadableStream<Uint8Array> = createArchiveStream(
  {
    "a.txt": new Uint8Array([97]),
    "b.txt": readable,
  },
  "zip",
);
const extractedStream: ReadableStream<ExtractedFile> = extractArchiveStream(readable, "a.zip");
const recursiveStream: ReadableStream<ExtractedFile> = extractRecursiveArchiveStream(
  readable,
  "a.zip",
);
const viaNamespace: ReadableStream<Uint8Array> = streams.compress(readable, "zstd");
const archiveViaNamespace: ReadableStream<Uint8Array> = streams.createArchive({
  "a.txt": new Uint8Array([97]),
});

void init;
void initSync;
void plain;
void format;
void codecs;
void names;
void files;
void cab;
void extracted;
void detected;
void compressedStream;
void decompressedStream;
void compressPipe;
void decompressPipe;
void archiveStream;
void extractedStream;
void recursiveStream;
void viaNamespace;
void archiveViaNamespace;
