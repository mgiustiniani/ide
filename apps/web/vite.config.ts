import { createRequire } from "node:module";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { manualChunks, monacoChunkSizeWarningLimit } from "../../config/vite/manualChunks";

const require = createRequire(new URL("../../packages/ui/package.json", import.meta.url));

export default defineConfig({
  plugins: [react()],
  // The ESM bundle's terminal-mode query is miscompiled by the production
  // minifier. The package's CommonJS distribution keeps the same public API.
  resolve: { alias: [{ find: /^@xterm\/xterm$/, replacement: require.resolve("@xterm/xterm") }] },
  build: {
    chunkSizeWarningLimit: monacoChunkSizeWarningLimit,
    rollupOptions: {
      output: {
        manualChunks,
      },
    },
  },
});
