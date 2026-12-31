// Web Worker example for the omnizip wasm package.
//
// In a published package use:
//   import init, { compress, decompress } from "omnizip";
// Here the relative import lets the repository browser smoke test load
// this file from the local /pkg build.
import init, { compress, decompress } from "../pkg/index.js";

const ready = init();

self.onmessage = async (event) => {
  const { id, data, codec = "zstd", level = 3 } = event.data;
  try {
    await ready;
    const input = new Uint8Array(data);
    const compressed = compress(input, codec, level);
    const plain = decompress(compressed, codec);
    let ok = plain.byteLength === input.byteLength;
    if (ok) {
      for (let i = 0; i < input.byteLength; i += 1) {
        if (plain[i] !== input[i]) {
          ok = false;
          break;
        }
      }
    }
    const out = new Uint8Array(compressed);
    self.postMessage(
      { id, ok, compressedLength: out.byteLength, compressed: out },
      [out.buffer],
    );
  } catch (error) {
    self.postMessage({
      id,
      ok: false,
      error: String((error && error.stack) || error),
    });
  }
};
