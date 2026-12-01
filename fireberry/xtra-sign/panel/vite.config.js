import { defineConfig } from 'vite'

// The CRM serves the built files from a path of its own, so every asset is addressed relatively.
// Only index.html is built: demo.html is the local stand-in for the CRM and never ships.
export default defineConfig({ base: './' })
