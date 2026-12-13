import { defineConfig } from 'vite'
export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/@dimforge/')) return 'rapier'
          if (id.endsWith('/three.core.js')) return 'three-core'
          if (id.includes('/node_modules/three/')) return 'three'
          if (id.includes('/node_modules/meshoptimizer/')) return 'meshopt'
          if (id.includes('/node_modules/')) return 'react'
        },
      },
    },
  },
})
