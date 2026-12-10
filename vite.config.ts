import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { refreshPlugin } from './scripts/refresh-lib.mjs'

export default defineConfig({
  base: './', // the build works from any folder, e.g. GitHub Pages
  plugins: [react(), refreshPlugin()],
  server: { watch: { ignored: ['**/data/**', '**/.venv/**'] } }, // a refresh writes hundreds of cache files
})
