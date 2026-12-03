import { defineConfig, loadEnv, type Plugin } from 'vite'
import path from 'path'
import tailwindcss from '@tailwindcss/vite'
import preact from '@preact/preset-vite'

function envValidationPlugin(mode: string): Plugin {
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
    name: 'nutriscore-env-validation',
    buildStart() {
      if (mode === 'production') {
        if (!apiUrl) {
          throw new Error('[env-validation] Missing VITE_API_URL for production extension build.')
        }
        if (!oidcIssuer) {
          throw new Error(
            '[env-validation] Missing VITE_OIDC_ISSUER for production extension build.',
          )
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
    envDir: __dirname,
    define: {
      'import.meta.env.VITE_CLINICAL_RETENTION_YEARS': JSON.stringify(retentionYears),
    },
    plugins: [preact(), tailwindcss(), envValidationPlugin(mode)],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src/ui/src'),
      },
    },
    build: {
      target: 'chrome116',
      outDir: '../../dist-ui/extension',
      emptyOutDir: true,
      rollupOptions: {
        input: {
          popup: path.resolve(__dirname, 'src/ui/popup.html'),
          dashboard: path.resolve(__dirname, 'src/ui/dashboard.html'),
          options: path.resolve(__dirname, 'src/ui/options.html'),
          sidepanel: path.resolve(__dirname, 'src/ui/sidepanel.html'),
        },
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('preact')) {
                return 'preact-vendor'
              }
              if (id.includes('lucide-react')) {
                return 'lucide-vendor'
              }
            }
          },
        },
      },
    },
    assetsInclude: ['**/*.svg', '**/*.csv'],
  }
})
