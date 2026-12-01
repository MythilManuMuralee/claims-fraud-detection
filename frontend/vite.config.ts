/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // The browser demo (`vite build --mode demo`) is published to GitHub Pages under /<repository>/ and written to dist-demo.
  // Every other mode keeps the default base and output folder.
  base: mode === 'demo' ? '/claims-fraud-detection/' : '/',
  build: mode === 'demo' ? { outDir: 'dist-demo' } : undefined,
  server: {
    // The demo imports backend/ClaimsFraud.Api/Config/fraud-rules.json, which sits outside the frontend folder.
    fs: { allow: ['..'] },
    // GitHub Codespaces serves the app from https://<name>-5173.app.github.dev. Vite rejects unknown Host headers
    // unless they are listed here. A leading dot also matches every subdomain.
    allowedHosts: ['.app.github.dev'],
    proxy: {
      '/api': 'http://localhost:5071',
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/main.tsx', 'src/types.ts', 'src/test/**', 'src/**/*.test.{ts,tsx}', 'src/vite-env.d.ts'],
      reporter: ['text', 'html'],
    },
  },
}))
