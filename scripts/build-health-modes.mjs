import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { HEALTH_MODES } from '../src/shared/health-modes.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// Surface/header condition recolouring permanently removed per Part C §4.2 / D-03 / F-06.
// Generate only the content-script JS data module.
const js = `/* Generated from src/shared/health-modes.mjs - do not edit directly */\nself.NutriHealthModes = ${JSON.stringify(HEALTH_MODES, null, 2)};\n`
const jsPath = path.join(__dirname, '../src/extension/health-modes.js')
fs.writeFileSync(jsPath, js, 'utf8')
console.log(`Generated ${jsPath}`)
