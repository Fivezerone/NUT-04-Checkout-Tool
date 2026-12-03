import { defineConfig, loadEnv, type Plugin } from 'vite'
import path from 'path'
import tailwindcss from '@tailwindcss/vite'
import preact from '@preact/preset-vite'

// Dev middleware plugin to route /cad or /cad/ to /cad.html
const cadDevRoutingPlugin = (): Plugin => ({
  name: 'cad-dev-routing',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if (req.url === '/cad' || req.url === '/cad/' || !path.extname(req.url.split('?')[0] || '')) {
        if (
          !req.url?.startsWith('/api') &&
          !req.url?.startsWith('/auth') &&
          !req.url?.startsWith('/src') &&
          !req.url?.startsWith('/@')
        ) {
          req.url = '/cad.html'
        }
      }
      next()
    })
  },
})

function cadEnvValidationPlugin(mode: string): Plugin {
  const fileEnv = loadEnv(mode, __dirname, '')
  const apiUrl = (process.env.VITE_API_URL ?? fileEnv.VITE_API_URL ?? '').trim()
  const oidcIssuer = (process.env.VITE_OIDC_ISSUER ?? fileEnv.VITE_OIDC_ISSUER ?? '').trim()
  const retentionYears = (
    process.env.VITE_CLINICAL_RETENTION_YEARS ??
    process.env.CLINICAL_RETENTION_YEARS ??
    fileEnv.VITE_CLINICAL_RETENTION_YEARS ??
    fileEnv.CLINICAL_RETENTION_YEARS ??
    '20'
  ).trim()

  return {
    name: 'nutriscore-cad-env-validation',
    buildStart() {
      if (mode === 'production') {
        if (!apiUrl) {
          throw new Error('[env-validation] Missing VITE_API_URL for production CAD build.')
        }
        if (!oidcIssuer) {
          throw new Error('[env-validation] Missing VITE_OIDC_ISSUER for production CAD build.')
        }
        if (!/^\d+$/.test(retentionYears) || Number(retentionYears) < 1) {
          throw new Error(
            '[env-validation] Invalid VITE_CLINICAL_RETENTION_YEARS / CLINICAL_RETENTION_YEARS.',
          )
        }
      }
    },
  }
}

export default defineConfig(({ mode }) => {
  const fileEnv = loadEnv(mode, __dirname, '')
  const retentionYears = (
    process.env.VITE_CLINICAL_RETENTION_YEARS ??
    process.env.CLINICAL_RETENTION_YEARS ??
    fileEnv.VITE_CLINICAL_RETENTION_YEARS ??
    fileEnv.CLINICAL_RETENTION_YEARS ??
    '20'
  ).trim()

  return {
    root: 'src/ui',
    base: './',
    server: {
      port: 3000,
      proxy: {
        '/api': {
          target: 'http://localhost:8080',
          changeOrigin: true,
        },
        '/auth': {
          target: 'http://localhost:8080',
          changeOrigin: true,
        },
      },
    },
    envDir: __dirname,
    define: {
      'import.meta.env.VITE_CLINICAL_RETENTION_YEARS': JSON.stringify(retentionYears),
    },
    plugins: [preact(), tailwindcss(), cadDevRoutingPlugin(), cadEnvValidationPlugin(mode)],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src/ui/src'),
      },
    },
    build: {
      target: 'es2022',
      outDir: '../../dist-ui/cad',
      emptyOutDir: true,
      rollupOptions: {
        input: {
          cad: path.resolve(__dirname, 'src/ui/cad.html'),
        },
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('preact')) return 'preact-vendor'
              if (id.includes('lucide-react')) return 'lucide-vendor'
            }
          },
        },
      },
    },
    assetsInclude: ['**/*.svg', '**/*.csv'],
  }
})
