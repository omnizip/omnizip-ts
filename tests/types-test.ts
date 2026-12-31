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
