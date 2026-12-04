// Glyx plugin SDK as an ES module, for plugins built with a bundler or written as modules:
//   import { host } from "/_sdk/glyx-sdk.mjs";
// It loads the same SDK as <script src="/_sdk/glyx-sdk.js"> (which sets window.host) and hands
// out that object; types are in glyx-sdk.d.ts.
import "./glyx-sdk.js";

/** @type {import("./glyx-sdk").GlyxHost} */
export const host = window.host;
export default host;
