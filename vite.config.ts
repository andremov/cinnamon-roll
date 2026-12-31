import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  optimizeDeps: {
    include: [
      "@strudel/core",
      "@strudel/mini",
      "@strudel/transpiler",
      "@strudel/webaudio",
      "@strudel/tonal",
      "@strudel/codemirror",
      "@strudel/draw",
      "@strudel/midi",
    ],
  },
});
