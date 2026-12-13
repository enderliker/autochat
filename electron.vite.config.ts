import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'

export default defineConfig({
  main: { build: { externalizeDeps: true } },
  preload: { build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs', inlineDynamicImports: true } } } },
  renderer: { build: { minify: 'esbuild' }, plugins: [react(), tailwind(), {
    name: 'dev-csp', apply: 'serve',
    transformIndexHtml: html => html.replace("script-src 'self';", "script-src 'self' 'unsafe-inline';"),
  }] },
})
