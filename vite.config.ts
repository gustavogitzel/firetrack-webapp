import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import { resolve } from 'path'

const rehearsalServer = {
  host: '127.0.0.1',
  port: 5173,
  strictPort: true,
  proxy: {
    '^/api/v1/risk(?:/|$)': 'http://127.0.0.1:8540',
    '^/api/v1/(?:anomalies|fire-events|fire-occurrences|spatial|weather)(?:/|$)': 'http://127.0.0.1:8000',
  },
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  server: mode === 'risk-rehearsal' ? rehearsalServer : undefined,
  preview: mode === 'risk-rehearsal' ? rehearsalServer : undefined,
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, './src'),
    },
  },
  optimizeDeps: {
    exclude: ['maplibre-gl']
  }
}))
