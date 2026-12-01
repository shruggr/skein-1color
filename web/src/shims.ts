// The free `Buffer` global some of the wallet libraries the pages bundle
// expect in a browser (the `buffer` package, a dependency of the pages).
// Imported first by each page. skein next: no skein checkout is bundled.
import { Buffer } from "buffer";

(globalThis as { Buffer?: unknown }).Buffer ??= Buffer;
