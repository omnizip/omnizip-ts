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
  StreamEncoder,
  StreamDecoder,
  streaming_encoder_codecs,
  streaming_decoder_codecs,
  engineVersion,
  type ExtractedFile,
  type StreamOptions,
} from "../pkg/index.js";

const engine: string = engineVersion();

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

const options: StreamOptions = { maxBytes: 1024, chunkSize: 65536 };
const optionalPipe: TransformStream<Uint8Array, Uint8Array> = compressTransform(
  "zstd",
  3,
  options,
);
const optionalDecode: TransformStream<Uint8Array, Uint8Array> = decompressTransform(
  "zstd",
  undefined,
  options,
);
const optionalArchive: ReadableStream<Uint8Array> = createArchiveStream(
  { "a.txt": new Uint8Array([97]) },
  "zip",
  options,
);
const optionalExtract: ReadableStream<ExtractedFile> = extractArchiveStream(
  readable,
  "a.zip",
  options,
);
const optionalRecursive: ReadableStream<ExtractedFile> = extractRecursiveArchiveStream(
  readable,
  "a.zip",
  options,
);
const enc = new StreamEncoder("zstd", 3, 65536);
const pushed: Uint8Array = enc.push(new Uint8Array([1, 2, 3]), true);
const tail: Uint8Array = enc.finish();
enc.free();
const dec = new StreamDecoder("zstd", 3);
const decodedChunk: Uint8Array = dec.push(pushed, false);
const decodedTail: Uint8Array = dec.push(new Uint8Array(), true);
dec.free();
const encoderCodecs: string[] = streaming_encoder_codecs();
const decoderCodecs: string[] = streaming_decoder_codecs();

void init;
void engine;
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
void optionalPipe;
void optionalDecode;
void optionalArchive;
void optionalExtract;
void optionalRecursive;
void tail;
void decodedChunk;
void decodedTail;
void encoderCodecs;
void decoderCodecs;
