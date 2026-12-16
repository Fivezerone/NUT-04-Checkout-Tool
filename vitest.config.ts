import { defineConfig } from 'vitest/config'
import path from 'path'
import preact from '@preact/preset-vite'

// Keep local runs and CI aligned with the deployment's calendar boundaries.
process.env.TZ = 'Africa/Nairobi'

export default defineConfig({
  plugins: [preact()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src/ui/src'),
      react: 'preact/compat',
      'react-dom': 'preact/compat',
      'react/jsx-runtime': 'preact/compat/jsx-runtime',
      'react/jsx-dev-runtime': 'preact/compat/jsx-dev-runtime',
      'preact/jsx-runtime': 'preact/compat/jsx-runtime',
      'preact/jsx-dev-runtime': 'preact/compat/jsx-dev-runtime',
      'lucide-react': path.resolve(__dirname, 'node_modules/lucide-react/dist/esm/lucide-react.js'),
    },
  },
  ssr: {
    noExternal: ['lucide-react', 'wouter'],
  },
  test: {
    environment: 'node',
    minWorkers: 1,
    maxWorkers: 2,
    testTimeout: 15000,
    server: {
      deps: {
        inline: ['lucide-react', 'wouter'],
      },
    },
  },
})
