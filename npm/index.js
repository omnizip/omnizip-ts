import init, * as wasm from "./omnizip_wasm.js";

export default init;
export * from "./omnizip_wasm.js";

export const nested = {
  detect: wasm.nested_detect,
  extract: wasm.nested_extract,
  extractRecursive: wasm.nested_extract_recursive,
};
