import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    // Keep local database files outside Vite's allowed workspace.
    fs: { allow: ['.', '../node_modules'] },
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
})
