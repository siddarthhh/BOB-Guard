import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: './', // the build works from any folder, e.g. GitHub Pages
  plugins: [react()],
})
