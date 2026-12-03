#!/usr/bin/env node
/**
 * scripts/build-tokens.mjs
 *
 * Authoritative W3C DTCG 2025.10 compiler across all 6 token source files:
 *   - tokens/primitive.tokens.json
 *   - tokens/semantic.light.tokens.json
 *   - tokens/semantic.dark.tokens.json
 *   - tokens/surface.shopper.tokens.json
 *   - tokens/surface.clinical.tokens.json
 *   - tokens/component.tokens.json
 *
 * Outputs (single writer — zero manual CSS overrides permitted):
 *   - src/ui/src/styles/tokens.generated.css
 *   - src/ui/src/styles/tokens.theme.css (@theme inline without --color-muted)
 *   - src/ui/src/styles/tokens.d.ts
 *   - src/extension/styles/portal-tokens.css
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const root = resolve(__dirname, '..')
const tokensDir = resolve(root, 'tokens')
const stylesDir = resolve(root, 'src/ui/src/styles')
const extensionStylesDir = resolve(root, 'src/extension/styles')

mkdirSync(stylesDir, { recursive: true })
mkdirSync(extensionStylesDir, { recursive: true })

function readTokenFile(name) {
  return JSON.parse(readFileSync(resolve(tokensDir, name), 'utf8'))
}

const primitive = readTokenFile('primitive.tokens.json')
const light = readTokenFile('semantic.light.tokens.json')
const dark = readTokenFile('semantic.dark.tokens.json')
const shopper = readTokenFile('surface.shopper.tokens.json').surface.shopper
const clinical = readTokenFile('surface.clinical.tokens.json').surface.clinical
const component = readTokenFile('component.tokens.json').component

const lc = light.color
const dc = dark.color
const pc = primitive.color
const ps = primitive.space
const pr = primitive.radius

// 1. Output src/ui/src/styles/tokens.generated.css
const cssLines = [
  '/**',
  ' * tokens.generated.css',
  ' * Generated from W3C DTCG 2025.10 tokens via scripts/build-tokens.mjs',
  ' * DO NOT EDIT DIRECTLY',
  ' */',
  '',
  ':root {',
  '  color-scheme: light;',
  '',
  '  /* Spacing Scale (from primitive.tokens.json) */',
  ...Object.entries(ps).map(([k, v]) => `  --space-${k}: ${v.$value};`),
  '',
  '  /* Radius Scale (from primitive.tokens.json) */',
  `  --ui-radius-sm: ${pr.sm.$value};`,
  `  --ui-radius-md: ${pr.md.$value};`,
  `  --ui-radius-lg: ${pr.lg.$value};`,
  `  --ui-radius-xl: ${pr.xl.$value};`,
  `  --ui-radius-2xl: ${pr['2xl'].$value};`,
  '',
  '  /* Typography Floor & Scale (Inter Variable only — §5.7 Decision 5) */',
  '  --font-sans: "Inter Variable", Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
  '  --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;',
  '  --text-caption: 0.75rem; /* Strict 12px floor */',
  '  --text-body-sm: 0.8125rem;',
  '  --text-body: 0.875rem;',
  '  --text-body-lg: 1rem;',
  '  --text-title: 1.25rem;',
  '  --text-page: 1.5rem;',
  `  --text-kpi: ${component.kpi.kpi_size.$value};`,
  `  --text-kpi-clinical: ${component.kpi.clinical_kpi_size.$value};`,
  `  --text-hero: ${component.kpi.hero_size.$value};`,
  '  --leading-caption: 1rem;',
  '  --leading-body: 1.25rem;',
  '  --leading-title: 1.5rem;',
  '  --leading-page: 2rem;',
  '',
  '  /* NutriScore Grades (Charter standard) */',
  `  --sem-grade-a: ${pc.grade.a.$value};`,
  `  --sem-grade-b: ${pc.grade.b.$value};`,
  `  --sem-grade-c: ${pc.grade.c.$value};`,
  `  --sem-grade-d: ${pc.grade.d.$value};`,
  `  --sem-grade-e: ${pc.grade.e.$value};`,
  `  --sem-on-grade-a: ${pc.on_grade.a.$value};`,
  `  --sem-on-grade-b: ${pc.on_grade.b.$value}; /* 6.14:1 on B */`,
  `  --sem-on-grade-c: ${pc.on_grade.c.$value}; /* 8.76:1 on C */`,
  `  --sem-on-grade-d: ${pc.on_grade.d.$value}; /* 5.95:1 on D */`,
  `  --sem-on-grade-e: ${pc.on_grade.e.$value};`,
  '',
  '  /* Grade variable aliases */',
  '  --ns-grade-a: var(--sem-grade-a);',
  '  --ns-grade-b: var(--sem-grade-b);',
  '  --ns-grade-c: var(--sem-grade-c);',
  '  --ns-grade-d: var(--sem-grade-d);',
  '  --ns-grade-e: var(--sem-grade-e);',
  '  --ns-on-grade-a: var(--sem-on-grade-a);',
  '  --ns-on-grade-b: var(--sem-on-grade-b);',
  '  --ns-on-grade-c: var(--sem-on-grade-c);',
  '  --ns-on-grade-d: var(--sem-on-grade-d);',
  '  --ns-on-grade-e: var(--sem-on-grade-e);',
  '  --color-grade-a: var(--sem-grade-a);',
  '  --color-grade-b: var(--sem-grade-b);',
  '  --color-grade-c: var(--sem-grade-c);',
  '  --color-grade-d: var(--sem-grade-d);',
  '  --color-grade-e: var(--sem-grade-e);',
  '',
  '  /* Primitives */',
  `  --color-navy-900: ${pc.navy['900'].$value};`,
  `  --color-mint-400: ${pc.mint['400'].$value};`,
  `  --color-mint-700: ${pc.mint['700'].$value};`,
  `  --color-mint-800: ${pc.mint['800'].$value};`,
  `  --color-blue-500: ${pc.blue['500'].$value};`,
  `  --color-blue-700: ${pc.blue['700'].$value};`,
  `  --color-blue-800: ${pc.blue['800'].$value};`,
  `  --color-sun-400: ${pc.sun['400'].$value};`,
  `  --color-sun-800: ${pc.sun['800'].$value};`,
  `  --color-coral-400: ${pc.coral['400'].$value};`,
  `  --color-coral-800: ${pc.coral['800'].$value};`,
  `  --color-pink-500: ${pc.pink['500'].$value};`,
  `  --color-critical-600: ${pc.critical['600'].$value};`,
  `  --color-critical-800: ${pc.critical['800'].$value};`,
  '',
  '  /* Semantic Light Mode: Primary --sem-* namespace */',
  `  --sem-canvas: ${lc.canvas.$value};`,
  `  --sem-surface: ${lc.surface.$value};`,
  `  --sem-surface-raised: ${lc.surface_raised.$value};`,
  `  --sem-surface-muted: ${lc.surface_muted.$value};`,
  `  --sem-border-subtle: ${lc.border_subtle.$value};`,
  `  --sem-border-control: ${lc.border_control.$value}; /* 3.81:1 on white */`,
  `  --sem-border: ${lc.border_subtle.$value};`,
  `  --sem-strong: ${lc.text_strong.$value}; /* 12.24:1 on white */`,
  `  --sem-text: ${lc.text.$value}; /* 8.90:1 on canvas */`,
  `  --sem-muted-foreground: ${lc.text_muted.$value}; /* 6.05:1 on canvas, 6.41:1 on card */`,
  `  --sem-placeholder: ${lc.placeholder.$value}; /* 4.82:1 on white */`,
  `  --sem-brand: ${lc.brand.$value};`,
  `  --sem-brand-hover: ${lc.brand_hover.$value};`,
  `  --sem-brand-subtle: ${lc.brand_subtle.$value};`,
  `  --sem-on-brand: ${lc.on_brand.$value};`,
  '',
  '  /* Neutral Condition Chip Tokens (D-03) */',
  '  --sem-condition-bg: var(--sem-surface-raised);',
  '  --sem-condition-fg: var(--sem-strong);',
  '  --sem-condition-border: var(--sem-border-control);',
  '',
  '  /* Status Semantic Tints & Contrast-Safe Pairs */',
  `  --sem-success: ${lc.status.success.$value};`,
  `  --sem-success-subtle: ${lc.status.success_subtle.$value};`,
  `  --sem-success-border: ${lc.status.success_border.$value};`,
  `  --sem-info: ${lc.status.info.$value};`,
  `  --sem-info-subtle: ${lc.status.info_subtle.$value};`,
  `  --sem-info-border: ${lc.status.info_border.$value};`,
  `  --sem-pending: ${lc.status.pending.$value};`,
  `  --sem-pending-subtle: ${lc.status.pending_subtle.$value};`,
  `  --sem-pending-border: ${lc.status.pending_border.$value};`,
  `  --sem-warning: ${lc.status.warning.$value};`,
  `  --sem-warning-subtle: ${lc.status.warning_subtle.$value};`,
  `  --sem-warning-border: ${lc.status.warning_border.$value};`,
  `  --sem-critical: ${lc.status.critical.$value};`,
  `  --sem-critical-hover: ${lc.status.critical_hover.$value};`,
  `  --sem-critical-subtle: ${lc.status.critical_subtle.$value};`,
  `  --sem-critical-border: ${lc.status.critical_border.$value};`,
  `  --sem-on-critical: ${lc.status.on_critical.$value};`,
  '',
  '  /* Chart Series (WCAG AA >= 4.5:1 against surface) */',
  `  --sem-chart-1: ${lc.chart['1'].$value};`,
  `  --sem-chart-2: ${lc.chart['2'].$value};`,
  `  --sem-chart-3: ${lc.chart['3'].$value};`,
  '  --chart-1: var(--sem-chart-1);',
  '  --chart-2: var(--sem-chart-2);',
  '  --chart-3: var(--sem-chart-3);',
  '',
  '  /* Focus Ring */',
  `  --sem-focus: ${lc.focus.$value}; /* 5.75:1 on white */`,
  '  --focus-ring: var(--sem-focus);',
  '  --focus-ring-offset: 2px;',
  `  --sem-overlay: ${lc.overlay.$value};`,
  '',
  '  /* Runtime CSS Aliases */',
  '  --color-canvas: var(--sem-canvas);',
  '  --color-canvas-subtle: var(--sem-surface-muted);',
  '  --color-surface: var(--sem-surface);',
  '  --color-surface-raised: var(--sem-surface-raised);',
  '  --color-surface-muted: var(--sem-surface-muted);',
  '  --color-border-subtle: var(--sem-border-subtle);',
  '  --color-border-control: var(--sem-border-control);',
  '  --color-border: var(--sem-border-subtle);',
  '  --color-text-strong: var(--sem-strong);',
  '  --color-text: var(--sem-text);',
  '  --color-text-muted: var(--sem-muted-foreground);',
  '  --color-text-disabled: var(--sem-placeholder);',
  '  --color-placeholder: var(--sem-placeholder);',
  '  --color-brand: var(--sem-brand);',
  '  --color-brand-hover: var(--sem-brand-hover);',
  '  --color-brand-subtle: var(--sem-brand-subtle);',
  '  --color-on-brand: var(--sem-on-brand);',
  '  --color-success: var(--sem-success);',
  '  --color-success-subtle: var(--sem-success-subtle);',
  '  --color-success-border: var(--sem-success-border);',
  '  --color-success-text: var(--sem-success);',
  '  --color-info: var(--sem-info);',
  '  --color-info-subtle: var(--sem-info-subtle);',
  '  --color-info-border: var(--sem-info-border);',
  '  --color-info-text: var(--sem-info);',
  '  --color-pending: var(--sem-pending);',
  '  --color-pending-subtle: var(--sem-pending-subtle);',
  '  --color-warning: var(--sem-warning);',
  '  --color-warning-subtle: var(--sem-warning-subtle);',
  '  --color-warning-border: var(--sem-warning-border);',
  '  --color-warning-text: var(--sem-warning);',
  '  --color-critical: var(--sem-critical);',
  '  --color-critical-hover: var(--sem-critical-hover);',
  '  --color-critical-subtle: var(--sem-critical-subtle);',
  '  --color-critical-border: var(--sem-critical-border);',
  '  --color-critical-text: var(--sem-critical);',
  '  --color-on-critical: var(--sem-on-critical);',
  '  --color-overlay: var(--sem-overlay);',
  '  --color-chart-1: var(--sem-chart-1);',
  '  --color-chart-2: var(--sem-chart-2);',
  '  --color-chart-3: var(--sem-chart-3);',
  '',
  '  /* Elevation Shadows */',
  '  --shadow-card: 0 1px 2px rgb(7 58 75 / 0.04), 0 1px 3px rgb(7 58 75 / 0.06);',
  '  --shadow-raised: 0 12px 28px rgb(7 58 75 / 0.12);',
  '  --shadow-modal: 0 16px 48px rgb(7 58 75 / 0.20);',
  '',
  '  /* Component & Surface Geometry Defaults */',
  '  --t-color-action-primary: var(--sem-brand);',
  `  --t-radius-card: ${shopper.radius_card.$value};`,
  `  --t-radius-control: ${pr.lg.$value};`,
  `  --t-row-height: ${component.table.row_height.$value};`,
  `  --t-button-height: ${component.button.height.$value};`,
  '  --t-color-surface: var(--sem-surface);',
  '  --t-color-surface-subtle: var(--sem-surface-muted);',
  '  --t-color-border-subtle: var(--sem-border-subtle);',
  '  --t-color-border-control: var(--sem-border-control);',
  '  --t-color-text-strong: var(--sem-strong);',
  '  --t-color-text: var(--sem-text);',
  '  --t-color-text-muted: var(--sem-muted-foreground);',
  '',
  '  /* Layout & Transitions */',
  '  --transition-fast: 120ms cubic-bezier(0.2, 0, 0, 1);',
  '  --transition-normal: 200ms cubic-bezier(0.2, 0, 0, 1);',
  '  --header-height: 4rem;',
  '  --rail-width: 16rem;',
  '  --content-max: 80rem;',
  '',
  '  /* Single-Writer Radix/Base Variables */',
  '  --background: var(--sem-canvas);',
  '  --foreground: var(--sem-strong);',
  '  --card: var(--sem-surface);',
  '  --card-foreground: var(--sem-strong);',
  '  --popover: var(--sem-surface-raised);',
  '  --popover-foreground: var(--sem-strong);',
  '  --primary: var(--sem-brand);',
  '  --primary-foreground: var(--sem-on-brand);',
  '  --secondary: var(--sem-surface-muted);',
  '  --secondary-foreground: var(--sem-text);',
  '  --muted-surface: var(--sem-surface-muted);',
  '  --muted-foreground: var(--sem-muted-foreground);',
  '  --switch-background: var(--sem-border-control);',
  '  --accent: var(--sem-brand-subtle);',
  '  --accent-foreground: var(--sem-brand);',
  '  --destructive: var(--sem-critical);',
  '  --destructive-foreground: var(--sem-on-critical);',
  '  --border: var(--sem-border-subtle);',
  '  --input: var(--sem-border-control);',
  '  --ring: var(--sem-focus);',
  '  --radius: var(--t-radius-control);',
  '}',
  '',
  '/* Surface: Shopper */',
  ':root[data-surface="shopper"] {',
  `  --sem-brand: ${shopper.action_primary.$value};`,
  `  --sem-brand-hover: ${lc.brand_hover.$value};`,
  `  --sem-brand-subtle: ${lc.brand_subtle.$value};`,
  '  --sem-on-brand: #FFFFFF;',
  `  --t-color-action-primary: ${shopper.action_primary.$value};`,
  `  --t-radius-card: ${shopper.radius_card.$value};`,
  `  --t-radius-control: ${pr.lg.$value};`,
  `  --t-row-height: ${shopper.row_height.$value};`,
  '  --shadow-card: 0 1px 2px rgb(7 58 75 / 0.06), 0 8px 24px rgb(7 58 75 / 0.06);',
  '}',
  '',
  '/* Surface: Clinical (CAD) */',
  ':root[data-surface="clinical"] {',
  `  --sem-brand: ${clinical.action_primary.$value};`,
  `  --sem-brand-hover: ${pc.blue['800'].$value};`,
  `  --sem-brand-subtle: ${pc.blue['50'].$value};`,
  '  --sem-on-brand: #FFFFFF;',
  `  --t-color-action-primary: ${clinical.action_primary.$value};`,
  `  --t-radius-card: ${clinical.radius_card.$value};`,
  `  --t-radius-control: ${clinical.radius_control.$value};`,
  `  --t-row-height: ${clinical.row_height.$value};`,
  '  --shadow-card: 0 1px 2px rgb(7 58 75 / 0.04);',
  '}',
  '',
  '/* Density: Compact */',
  ':root[data-density="compact"], [data-density="compact"] {',
  `  --t-row-height: ${clinical.row_height_compact.$value};`,
  `  --t-button-height: ${component.button.height_compact.$value};`,
  '}',
  '',
  '/* Dark Mode: Single authoritative Navy-based definition (D-02, F-06) */',
  ':root[data-mode="dark"], .dark {',
  '  color-scheme: dark;',
  `  --sem-canvas: ${dc.canvas.$value};`,
  `  --sem-surface: ${dc.surface.$value};`,
  `  --sem-surface-raised: ${dc.surface_raised.$value};`,
  `  --sem-surface-muted: ${dc.surface_muted.$value};`,
  `  --sem-border-subtle: ${dc.border_subtle.$value};`,
  `  --sem-border-control: ${dc.border_control.$value}; /* 3.51:1 on dark canvas */`,
  `  --sem-border: ${dc.border_subtle.$value};`,
  `  --sem-strong: ${dc.text_strong.$value}; /* 14.45:1 */`,
  `  --sem-text: ${dc.text.$value};`,
  `  --sem-muted-foreground: ${dc.text_muted.$value}; /* 7.95:1 on dark canvas */`,
  `  --sem-placeholder: ${dc.placeholder.$value};`,
  `  --sem-brand: ${dc.brand.$value};`,
  `  --sem-brand-hover: ${dc.brand_hover.$value};`,
  `  --sem-brand-subtle: ${dc.brand_subtle.$value};`,
  `  --sem-on-brand: ${dc.on_brand.$value};`,
  '',
  `  --sem-success: ${dc.status.success.$value};`,
  `  --sem-success-subtle: ${dc.status.success_subtle.$value};`,
  `  --sem-success-border: ${dc.status.success_border.$value};`,
  `  --sem-info: ${dc.status.info.$value};`,
  `  --sem-info-subtle: ${dc.status.info_subtle.$value};`,
  `  --sem-info-border: ${dc.status.info_border.$value};`,
  `  --sem-pending: ${dc.status.pending.$value};`,
  `  --sem-pending-subtle: ${dc.status.pending_subtle.$value};`,
  `  --sem-pending-border: ${dc.status.pending_border.$value};`,
  `  --sem-warning: ${dc.status.warning.$value};`,
  `  --sem-warning-subtle: ${dc.status.warning_subtle.$value};`,
  `  --sem-warning-border: ${dc.status.warning_border.$value};`,
  `  --sem-critical: ${dc.status.critical.$value};`,
  `  --sem-critical-hover: ${dc.status.critical_hover.$value};`,
  `  --sem-critical-subtle: ${dc.status.critical_subtle.$value};`,
  `  --sem-critical-border: ${dc.status.critical_border.$value};`,
  `  --sem-on-critical: ${dc.status.on_critical.$value};`,
  `  --sem-chart-1: ${dc.chart['1'].$value};`,
  `  --sem-chart-2: ${dc.chart['2'].$value};`,
  `  --sem-chart-3: ${dc.chart['3'].$value};`,
  `  --sem-focus: ${dc.focus.$value}; /* 4.79:1 on dark surface */`,
  `  --sem-overlay: ${dc.overlay.$value};`,
  '  --shadow-card: 0 1px 2px rgb(0 0 0 / 0.3);',
  '  --shadow-raised: 0 12px 28px rgb(0 0 0 / 0.45);',
  '}',
  '',
  '/* Dark Mode + Clinical Surface action override */',
  ':root[data-surface="clinical"][data-mode="dark"], :root[data-surface="clinical"].dark {',
  `  --sem-brand: ${pc.blue['300'].$value};`,
  '  --sem-brand-hover: #8ED4EB;',
  `  --sem-brand-subtle: ${dc.status.info_subtle.$value};`,
  `  --sem-on-brand: ${dc.canvas.$value};`,
  `  --t-color-action-primary: ${pc.blue['300'].$value};`,
  '}',
]

writeFileSync(resolve(stylesDir, 'tokens.generated.css'), cssLines.join('\n') + '\n', 'utf8')
console.log('[build-tokens] Generated src/ui/src/styles/tokens.generated.css successfully.')

// 2. Output src/ui/src/styles/tokens.theme.css (@theme inline — no --color-muted so text-muted is banned)
const themeCssLines = [
  '/**',
  ' * tokens.theme.css',
  ' * Generated via scripts/build-tokens.mjs',
  ' * DO NOT EDIT DIRECTLY',
  ' *',
  ' * Exposes semantic colour utilities to Tailwind CSS v4.',
  ' * Deliberately omits --color-muted so foreground text must use text-muted-foreground (>= 6.05:1)',
  ' * and muted surfaces must use bg-surface-muted (F-01).',
  ' */',
  '',
  '@theme inline {',
  '  --color-canvas: var(--sem-canvas);',
  '  --color-surface: var(--sem-surface);',
  '  --color-surface-raised: var(--sem-surface-raised);',
  '  --color-surface-muted: var(--sem-surface-muted);',
  '  --color-border-subtle: var(--sem-border-subtle);',
  '  --color-border-control: var(--sem-border-control);',
  '  --color-border: var(--sem-border-subtle);',
  '  --color-strong: var(--sem-strong);',
  '  --color-text: var(--sem-text);',
  '  --color-muted-foreground: var(--sem-muted-foreground);',
  '  --color-text-muted: var(--sem-muted-foreground);',
  '  --color-placeholder: var(--sem-placeholder);',
  '  --color-switch-background: var(--switch-background);',
  '  --color-brand: var(--sem-brand);',
  '  --color-brand-hover: var(--sem-brand-hover);',
  '  --color-brand-subtle: var(--sem-brand-subtle);',
  '  --color-on-brand: var(--sem-on-brand);',
  '  --color-critical: var(--sem-critical);',
  '  --color-critical-hover: var(--sem-critical-hover);',
  '  --color-critical-subtle: var(--sem-critical-subtle);',
  '  --color-on-critical: var(--sem-on-critical);',
  '  --color-warning: var(--sem-warning);',
  '  --color-warning-subtle: var(--sem-warning-subtle);',
  '  --color-success: var(--sem-success);',
  '  --color-success-subtle: var(--sem-success-subtle);',
  '  --color-info: var(--sem-info);',
  '  --color-info-subtle: var(--sem-info-subtle);',
  '  --color-pending: var(--sem-pending);',
  '  --color-pending-subtle: var(--sem-pending-subtle);',
  '  --color-focus: var(--sem-focus);',
  '  --color-chart-1: var(--sem-chart-1);',
  '  --color-chart-2: var(--sem-chart-2);',
  '  --color-chart-3: var(--sem-chart-3);',
  '  --color-grade-a: var(--sem-grade-a);',
  '  --color-grade-b: var(--sem-grade-b);',
  '  --color-grade-c: var(--sem-grade-c);',
  '  --color-grade-d: var(--sem-grade-d);',
  '  --color-grade-e: var(--sem-grade-e);',
  '  --color-on-grade-a: var(--sem-on-grade-a);',
  '  --color-on-grade-b: var(--sem-on-grade-b);',
  '  --color-on-grade-c: var(--sem-on-grade-c);',
  '  --color-on-grade-d: var(--sem-on-grade-d);',
  '  --color-on-grade-e: var(--sem-on-grade-e);',
  '',
  '  /* Semantic aliases */',
  '  --color-brand-mint: var(--sem-brand);',
  '  --color-brand-navy: var(--sem-strong);',
  '  --color-brand-sun: var(--color-sun-400);',
  '  --color-brand-coral: var(--color-coral-400);',
  '  --color-border-control-subtle: var(--sem-border-subtle);',
  '  --color-status-success: var(--sem-success);',
  '  --color-status-success-subtle: var(--sem-success-subtle);',
  '  --color-status-warning: var(--sem-warning);',
  '  --color-status-warning-subtle: var(--sem-warning-subtle);',
  '  --color-status-info: var(--sem-info);',
  '  --color-status-info-subtle: var(--sem-info-subtle);',
  '  --color-status-critical: var(--sem-critical);',
  '  --color-status-critical-subtle: var(--sem-critical-subtle);',
  '  --color-status-error: var(--sem-critical);',
  '  --color-status-error-subtle: var(--sem-critical-subtle);',
  '  --color-ns-grade-a: var(--sem-grade-a);',
  '  --color-ns-grade-b: var(--sem-grade-b);',
  '  --color-ns-grade-c: var(--sem-grade-c);',
  '  --color-ns-grade-d: var(--sem-grade-d);',
  '  --color-ns-grade-e: var(--sem-grade-e);',
  '',
  '  /* Base utility color aliases (omitting --color-muted intentionally) */',
  '  --color-background: var(--sem-canvas);',
  '  --color-foreground: var(--sem-text);',
  '  --color-card: var(--sem-surface);',
  '  --color-card-foreground: var(--sem-text);',
  '  --color-popover: var(--sem-surface);',
  '  --color-popover-foreground: var(--sem-text);',
  '  --color-primary: var(--sem-brand);',
  '  --color-primary-foreground: var(--sem-on-brand);',
  '  --color-secondary: var(--sem-surface-muted);',
  '  --color-secondary-foreground: var(--sem-text);',
  '  --color-accent: var(--sem-brand-subtle);',
  '  --color-accent-foreground: var(--sem-brand);',
  '  --color-destructive: var(--sem-critical);',
  '  --color-destructive-foreground: var(--sem-on-critical);',
  '  --color-input: var(--sem-border-control);',
  '  --color-ring: var(--sem-focus);',
  '}',
]

writeFileSync(resolve(stylesDir, 'tokens.theme.css'), themeCssLines.join('\n') + '\n', 'utf8')
console.log('[build-tokens] Generated src/ui/src/styles/tokens.theme.css successfully.')

// 3. Output src/extension/styles/portal-tokens.css directly from tokens/*.tokens.json
const portalCssLines = [
  '/**',
  ' * portal-tokens.css',
  ' * Generated from W3C DTCG 2025.10 tokens via scripts/build-tokens.mjs',
  ' * DO NOT EDIT DIRECTLY — Consumed by #nutriscore-global-portal-host and .nutriscore-isolated-root',
  ' */',
  '',
  ':host {',
  '  all: initial;',
  '  color-scheme: light;',
  '  font-size: 12px;',
  '  box-sizing: border-box;',
  '  font-family: "Inter Variable", Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
  '',
  '  /* Spacing */',
  ...Object.entries(ps)
    .slice(0, 7)
    .map(([k, v]) => `  --space-${k}: ${v.$value};`),
  '',
  '  /* Typography */',
  '  --ns-font-body: "Inter Variable", Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
  '  --ns-font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;',
  '  --text-caption: 0.75rem; /* Strict 12px floor */',
  '  --text-body-sm: 0.8125rem;',
  '  --text-body: 0.875rem;',
  '  --text-title: 1.25rem;',
  '',
  '  /* Semantic Light Mode (Shopper) */',
  `  --ns-canvas: ${lc.canvas.$value};`,
  `  --ns-surface: ${lc.surface.$value};`,
  `  --ns-surface-raised: ${lc.surface_raised.$value};`,
  `  --ns-surface-muted: ${lc.surface_muted.$value};`,
  `  --ns-border: ${lc.border_subtle.$value};`,
  `  --ns-border-subtle: ${lc.border_subtle.$value};`,
  `  --ns-border-control: ${lc.border_control.$value};`,
  `  --ns-text-strong: ${lc.text_strong.$value};`,
  `  --ns-text: ${lc.text.$value};`,
  `  --ns-text-muted: ${lc.text_muted.$value};`,
  `  --ns-placeholder: ${lc.placeholder.$value};`,
  `  --ns-brand: ${lc.brand.$value};`,
  `  --ns-brand-hover: ${lc.brand_hover.$value};`,
  `  --ns-brand-subtle: ${lc.brand_subtle.$value};`,
  `  --ns-on-brand: ${lc.on_brand.$value};`,
  `  --ns-focus: ${lc.focus.$value};`,
  `  --ns-radius: ${pr.lg.$value};`,
  `  --ns-radius-card: ${pr.xl.$value};`,
  `  --ns-radius-control: ${pr.md.$value};`,
  `  --ns-radius-full: ${pr.full.$value};`,
  '  --ns-shadow-card: 0 1px 2px rgb(7 58 75 / 0.04), 0 1px 3px rgb(7 58 75 / 0.06);',
  '  --ns-shadow-flyout: 0 12px 28px rgb(7 58 75 / 0.12), 0 1px 3px rgb(7 58 75 / 0.05);',
  '  --ns-shadow-raised: 0 12px 28px rgb(7 58 75 / 0.12);',
  '',
  '  /* NutriScore Grades (Charter standard) */',
  `  --ns-grade-a: ${pc.grade.a.$value};`,
  `  --ns-grade-b: ${pc.grade.b.$value};`,
  `  --ns-grade-c: ${pc.grade.c.$value};`,
  `  --ns-grade-d: ${pc.grade.d.$value};`,
  `  --ns-grade-e: ${pc.grade.e.$value};`,
  `  --ns-on-grade-a: ${pc.on_grade.a.$value};`,
  `  --ns-on-grade-b: ${pc.on_grade.b.$value};`,
  `  --ns-on-grade-c: ${pc.on_grade.c.$value};`,
  `  --ns-on-grade-d: ${pc.on_grade.d.$value};`,
  `  --ns-on-grade-e: ${pc.on_grade.e.$value};`,
  '',
  '  /* Status Tints */',
  `  --ns-status-advisory-bg: ${lc.status.warning_subtle.$value};`,
  `  --ns-status-advisory-text: ${lc.status.warning.$value};`,
  `  --ns-status-advisory-border: ${pc.coral['400'].$value};`,
  `  --ns-status-info-bg: ${lc.status.info_subtle.$value};`,
  `  --ns-status-info-text: ${lc.status.info.$value};`,
  `  --ns-status-critical-bg: ${lc.status.critical_subtle.$value};`,
  `  --ns-status-critical-text: ${lc.status.critical.$value};`,
  `  --ns-on-critical: ${lc.status.on_critical.$value};`,
  '}',
  '',
  ':host([data-theme="dark"]) {',
  '  color-scheme: dark;',
  `  --ns-canvas: ${dc.canvas.$value};`,
  `  --ns-surface: ${dc.surface.$value};`,
  `  --ns-surface-raised: ${dc.surface_raised.$value};`,
  `  --ns-surface-muted: ${dc.surface_muted.$value};`,
  `  --ns-border: ${dc.border_subtle.$value};`,
  `  --ns-border-subtle: ${dc.border_subtle.$value};`,
  `  --ns-border-control: ${dc.border_control.$value};`,
  `  --ns-text-strong: ${dc.text_strong.$value};`,
  `  --ns-text: ${dc.text.$value};`,
  `  --ns-text-muted: ${dc.text_muted.$value};`,
  `  --ns-placeholder: ${dc.placeholder.$value};`,
  `  --ns-brand: ${dc.brand.$value};`,
  `  --ns-brand-hover: ${dc.brand_hover.$value};`,
  `  --ns-brand-subtle: ${dc.brand_subtle.$value};`,
  `  --ns-on-brand: ${dc.on_brand.$value};`,
  `  --ns-focus: ${dc.focus.$value};`,
  '  --ns-shadow-card: 0 1px 2px rgb(0 0 0 / 0.3);',
  '  --ns-shadow-flyout: 0 12px 28px rgb(0 0 0 / 0.4), 0 1px 3px rgb(0 0 0 / 0.2);',
  '  --ns-shadow-raised: 0 12px 28px rgb(0 0 0 / 0.4);',
  `  --ns-status-advisory-bg: ${dc.status.warning_subtle.$value};`,
  `  --ns-status-advisory-text: ${dc.status.warning.$value};`,
  `  --ns-status-advisory-border: ${lc.status.warning.$value};`,
  `  --ns-status-info-bg: ${dc.status.info_subtle.$value};`,
  `  --ns-status-info-text: ${dc.status.info.$value};`,
  `  --ns-status-critical-bg: ${dc.status.critical_subtle.$value};`,
  `  --ns-status-critical-text: ${dc.status.critical.$value};`,
  `  --ns-on-critical: ${dc.status.on_critical.$value};`,
  '}',
]

writeFileSync(
  resolve(extensionStylesDir, 'portal-tokens.css'),
  portalCssLines.join('\n') + '\n',
  'utf8',
)
console.log('[build-tokens] Generated src/extension/styles/portal-tokens.css successfully.')

// 4. Output src/ui/src/styles/tokens.d.ts
const dtsContent = `/**
 * tokens.d.ts — Generated Token Type Definitions
 */
export type ColorToken =
  | 'canvas'
  | 'surface'
  | 'surface-raised'
  | 'surface-muted'
  | 'border-subtle'
  | 'border-control'
  | 'text-strong'
  | 'text'
  | 'muted-foreground'
  | 'placeholder'
  | 'brand'
  | 'brand-hover'
  | 'brand-subtle'
  | 'on-brand'
  | 'success'
  | 'info'
  | 'pending'
  | 'warning'
  | 'critical'
  | 'on-critical'
  | 'chart-1'
  | 'chart-2'
  | 'chart-3'
  | 'grade-a'
  | 'grade-b'
  | 'grade-c'
  | 'grade-d'
  | 'grade-e'
  | 'on-grade-a'
  | 'on-grade-b'
  | 'on-grade-c'
  | 'on-grade-d'
  | 'on-grade-e';

export type SurfaceMode = 'shopper' | 'clinical';
export type DensityMode = 'comfortable' | 'compact';
export type ThemeMode = 'light' | 'dark';
export type ThemePreference = 'light' | 'dark' | 'system';
`

writeFileSync(resolve(stylesDir, 'tokens.d.ts'), dtsContent, 'utf8')
console.log('[build-tokens] Generated src/ui/src/styles/tokens.d.ts successfully.')

// 5. Emit shared content-script SVG pack wrapper from src/shared/assets/nutriscore/
const nutriDir = resolve(root, 'src/shared/assets/nutriscore')
const grades = ['A', 'B', 'C', 'D', 'E']
const svgs = {}
for (const g of grades) {
  const svgFile = resolve(nutriDir, `nutriscore-${g.toLowerCase()}.svg`)
  svgs[g] = readFileSync(svgFile, 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim()
}
const extSvgsContent = `/* Generated from src/shared/assets/nutriscore/ via scripts/build-tokens.mjs — do not edit directly */\nself.NutriScoreSvgs = ${JSON.stringify(svgs, null, 2)};\n`
writeFileSync(resolve(root, 'src/extension/adapters/nutriscore-svgs.js'), extSvgsContent, 'utf8')
console.log('[build-tokens] Generated src/extension/adapters/nutriscore-svgs.js successfully.')
