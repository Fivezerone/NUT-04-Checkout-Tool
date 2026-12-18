import { defineConfig } from 'vitest/config'
import path from 'path'
import preact from '@preact/preset-vite'

// Default to Africa/Nairobi when TZ is unset, while allowing explicit TZ=UTC
// dual-process matrix verification.
process.env.TZ = process.env.TZ || 'Africa/Nairobi'

const isCi = process.env.CI === 'true' || process.env.CI === '1'

export default defineConfig({
  cacheDir: '/tmp/nut04-vite-cache',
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
    ...(isCi
      ? {
          reporters: ['verbose', 'junit'],
          outputFile: {
            junit: 'reports/vitest.xml',
          },
          coverage: {
            provider: 'v8',
            reportOnFailure: true,
            reporter: ['text', 'json-summary'],
          },
        }
      : {}),
    server: {
      deps: {
        inline: ['lucide-react', 'wouter'],
      },
    },
  },
})
