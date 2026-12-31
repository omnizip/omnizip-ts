export * from "./omnizip_wasm.js";
export { default } from "./omnizip_wasm.js";

import * as wasm from "./omnizip_wasm.js";

export declare const extraction: {
  detect: typeof wasm.extraction_detect;
  extract: typeof wasm.extraction_extract;
  extractRecursive: typeof wasm.extraction_extract_recursive;
};
