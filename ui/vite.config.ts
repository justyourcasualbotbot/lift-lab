import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { serviceWorkerBuildPlugin } from "./src/pwa/swBuild";

const uiRoot = dirname(fileURLToPath(import.meta.url));
const apiOrigin = process.env["VITE_API_ORIGIN"] ?? "http://127.0.0.1:20600";
const devHost = process.env["VITE_HOST"] ?? "127.0.0.1";
const devPort = Number(process.env["VITE_PORT"] ?? "20610");

export default defineConfig({
  plugins: [react(), tailwindcss(), serviceWorkerBuildPlugin()],
  resolve: {
    alias: {
      "@": resolve(uiRoot, "src"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2023",
    sourcemap: "hidden",
    assetsDir: "assets",
    rollupOptions: {
      output: {
        entryFileNames: "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash].[ext]",
      },
    },
  },
  server: {
    host: devHost,
    port: devPort,
    strictPort: true,
    proxy: {
      "/api": {
        target: apiOrigin,
        changeOrigin: false,
      },
      "/ws": {
        target: apiOrigin,
        ws: true,
        changeOrigin: false,
      },
      "/health": {
        target: apiOrigin,
        changeOrigin: false,
      },
      "/config/ui": {
        target: apiOrigin,
        changeOrigin: false,
      },
    },
  },
});
