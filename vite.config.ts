import { defineConfig } from "vite";

// Tauri 2 + Vite: porta fixa 1420 precisa bater com build.devUrl
// em src-tauri/tauri.conf.json; frontendDist aponta para ../dist.
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  // Não limpar o terminal, para não esconder erros do Rust.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**", "**/target/**", "**/crates/**"],
    },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    // No Windows o Tauri usa Chromium (WebView2).
    target:
      process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome105" : "safari13",
    minify: !process.env.TAURI_ENV_DEBUG ? "esbuild" : false,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
});
