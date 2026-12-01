// The two pages, built into ../www (committed: the tree is what an embedding
// app copies and a skein serves; nothing is built on the skein).
//
//   npm ci
//   npm run build
//
// skein next (plan-ox-port PX5): the pages no longer bundle anything of a skein
// checkout — root's requests are the app's rows, signed by @bsv/sdk's
// AuthFetch (src/tokens/instance.ts), and the explorer they read is gone — so
// there is no SKEIN_DIR and no lib/SKEIN_REV. Every package resolves from this
// directory's node_modules (package-lock.json). The one @1sat/actions action
// used (deploy1Color) is imported by file: the package entry re-exports every
// action (skein-site does the same).
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const here = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  // Relative: the pages are served under /<app>/color/ on any instance.
  base: "./",
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^@1sat-actions\//, replacement: resolve(here, "node_modules/@1sat/actions/dist") + "/" },
    ],
    dedupe: ["@bsv/sdk", "@ipld/dag-cbor", "multiformats", "react", "react-dom"],
  },
  build: {
    outDir: resolve(here, "../www"),
    emptyOutDir: true,
    assetsDir: "assets",
    sourcemap: false,
    // @1sat/connect is one prebuilt file of about 2 MB (README "Pages").
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      input: {
        deploy: resolve(here, "deploy/index.html"),
        tokens: resolve(here, "tokens/index.html"),
      },
    },
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
