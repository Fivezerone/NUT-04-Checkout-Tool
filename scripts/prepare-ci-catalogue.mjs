import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { pinned } from './catalogue-v2.mjs'

// The licensed input is intentionally excluded from Git. Never print its access URL.
const file = 'src/extension/data/quickmart_products.json'
const present = existsSync(file)
async function download() {
  const url = process.env.NUT_QUICKMART_CATALOGUE_URL
  if (!url?.startsWith('https://')) throw new Error('NUT_QUICKMART_CATALOGUE_URL is required')
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60000) })
  if (!response.ok) throw new Error('Quickmart input unavailable: HTTP ' + response.status)
  return response.text()
}
const source = (present ? readFileSync(file, 'utf8') : await download()).replaceAll('\r\n', '\n')
if (createHash('sha256').update(source).digest('hex') !== pinned.quickmart)
  throw new Error('CATALOGUE_HASH_MISMATCH quickmart')
if (!present) writeFileSync(file, source, { flag: 'wx' })
