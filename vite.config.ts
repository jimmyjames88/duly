import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

// Set by `tauri dev` when developing against a physical mobile device.
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  // Keep Rust compiler output visible when running under `tauri dev`.
  clearScreen: false,
  // Expose TAURI_ENV_* variables (platform, arch, debug) to the frontend build.
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  server: { host: host || '127.0.0.1', port: 5174, strictPort: true },
  preview: { host: '127.0.0.1', port: 5174, strictPort: true },
});
