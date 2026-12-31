export * from "./omnizip_wasm.js";
export { default } from "./omnizip_wasm.js";

import * as wasm from "./omnizip_wasm.js";

export declare const nested: {
  detect: typeof wasm.nested_detect;
  extract: typeof wasm.nested_extract;
  extractRecursive: typeof wasm.nested_extract_recursive;
};
