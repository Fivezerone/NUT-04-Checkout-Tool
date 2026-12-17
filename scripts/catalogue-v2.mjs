import { execFileSync } from 'node:child_process'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { RETAILER_BY_ID, RETAILER_REGISTRY, REQUIRED_RETAILERS } from './retailer-registry.mjs'

const pinned = Object.fromEntries(RETAILER_REGISTRY.map((r) => [r.id, r.sha256]))

export class CatalogValidationError extends Error {
  constructor(code, message, details = {}) {
    super(`${code}: ${message}`)
    this.name = 'CatalogValidationError'
    this.code = code
    this.details = details
  }
}

const sha = (value) => createHash('sha256').update(value).digest('hex')

export function readEvidence(file, publicKey, now = Date.now()) {
  const { document, signature } = JSON.parse(readFileSync(file, 'utf8'))
  const key = createPublicKey(publicKey)
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    !verify(null, Buffer.from(document), key, Buffer.from(signature, 'base64url'))
  ) {
    throw new Error('UNTRUSTED_FEED')
  }
  const feed = JSON.parse(document)
  if (
    feed.schema !== 'CanonicalProduct/2' ||
    !feed.version ||
    !(Date.parse(feed.expires_at) > now) ||
    !Array.isArray(feed.products)
  )
    throw new Error('INVALID_FEED')
  const records = new Map()
  for (const p of feed.products) {
    const id = p.retailer + '/' + p.sku
    if (
      !Object.hasOwn(pinned, p.retailer) ||
      !p.sku ||
      records.has(id) ||
      !p.reviewer ||
      !p.source_ref ||
      !/^[a-f0-9]{64}$/.test(p.evidence_sha256) ||
      !['g', 'ml'].includes(p.unit) ||
      !(Number.isFinite(p.amount) && p.amount > 0) ||
      !['VERIFIED', 'HIGH_CONFIDENCE'].includes(p.review_state) ||
      (p.review_state === 'HIGH_CONFIDENCE' &&
        (!p.second_reviewer || p.second_reviewer === p.reviewer)) ||
      p.nutrition?.Basis !== 'per_100' ||
      !p.name ||
      !p.category ||
      (p.gtin && !/^(?:\d{8}|\d{12,14})$/.test(p.gtin))
    )
      throw new Error('INVALID_PRODUCT')
    const price = p.price
    if (
      price &&
      (price.currency !== 'KES' ||
        !Number.isSafeInteger(price.amount_minor) ||
        price.amount_minor <= 0 ||
        !price.source_ref ||
        !(Date.parse(price.observed_at) <= now) ||
        !(Date.parse(price.expires_at) > Date.parse(price.observed_at)))
    )
      throw new Error('INVALID_PRICE')
    records.set(id, { ...p, version: feed.version, feed_expires_at: feed.expires_at })
  }
  return records
}

export async function scoring() {
  const { build } = await import('esbuild')
  // Bundle the same TypeScript and category kernel as the MV3 database, with no generated file on disk.
  const { outputFiles } = await build({
    entryPoints: ['src/ui/src/app/lib/db/grading.ts'],
    write: false,
    bundle: true,
    platform: 'node',
    format: 'esm',
  })
  return import(
    'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  )
}

export const catalogueRetailers = Object.freeze([...REQUIRED_RETAILERS])

export function readPinnedCatalogue(store, directory = 'src/extension/data', options = {}) {
  const entry = RETAILER_BY_ID[String(store || '').toLowerCase()]
  if (!entry) {
    throw new CatalogValidationError('UNKNOWN_CATALOGUE', `Unknown retailer "${store}"`, {
      retailer: store,
    })
  }
  const filePath = join(directory, entry.dataFile)
  let source
  try {
    source = readFileSync(filePath, 'utf8').replaceAll('\r\n', '\n')
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new CatalogValidationError(
        'CATALOG_REQUIRED_MISSING',
        `Required catalog missing for ${store} at ${filePath}`,
        { retailer: store, path: filePath, cause: error },
      )
    }
    throw error
  }
  if (options.verifyChecksum !== false) {
    const actualHash = sha(source)
    if (actualHash !== entry.sha256) {
      throw new CatalogValidationError(
        'CATALOG_CHECKSUM_MISMATCH',
        `Checksum mismatch for ${store} at ${filePath} (expected ${entry.sha256}, got ${actualHash})`,
        { retailer: store, path: filePath, expected: entry.sha256, actual: actualHash },
      )
    }
  }
  let rows
  try {
    rows = JSON.parse(source)
  } catch (error) {
    throw new CatalogValidationError(
      'CATALOG_SCHEMA_INVALID',
      `Malformed JSON catalog for ${store} at ${filePath}: ${error.message}`,
      { retailer: store, path: filePath },
    )
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new CatalogValidationError(
      'CATALOG_SCHEMA_INVALID',
      `Catalog for ${store} at ${filePath} must be a non-empty JSON array`,
      { retailer: store, path: filePath, count: Array.isArray(rows) ? rows.length : 0 },
    )
  }
  for (let i = 0; i < Math.min(rows.length, 50); i++) {
    const row = rows[i]
    if (!row || typeof row !== 'object' || !row.Identity?.ProductID || !row.Identity?.ProductName) {
      throw new CatalogValidationError(
        'CATALOG_SCHEMA_INVALID',
        `Catalog row ${i} for ${store} missing Identity.ProductID or Identity.ProductName`,
        { retailer: store, path: filePath, rowIndex: i },
      )
    }
    if (row.Identity?.Retailer && String(row.Identity.Retailer).toLowerCase() !== entry.id) {
      throw new CatalogValidationError(
        'CATALOG_SCHEMA_INVALID',
        `Catalog row ${i} in ${filePath} belongs to ${row.Identity.Retailer}, expected ${entry.code}`,
        { retailer: store, path: filePath, rowIndex: i },
      )
    }
  }
  const minRows = options.minRows ?? 0
  if (minRows > 0 && rows.length < minRows) {
    throw new CatalogValidationError(
      'CATALOG_UNDERSIZED',
      `Catalog for ${store} has ${rows.length} rows, below required minimum ${minRows}`,
      { retailer: store, path: filePath, count: rows.length, minRows },
    )
  }
  return rows
}

export function verifyPackagedCatalogFolder(folder) {
  const lockPath = join(folder, 'catalogue-lock.json')
  let lock
  try {
    lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  } catch (error) {
    throw new CatalogValidationError(
      'CATALOG_REQUIRED_MISSING',
      `Packaged catalogue-lock.json missing or invalid at ${lockPath}`,
      { path: lockPath, cause: error },
    )
  }
  const errors = []
  for (const entry of RETAILER_REGISTRY) {
    if (!entry.requiredBenchmark) continue
    const filePath = join(folder, entry.dataFile)
    try {
      const content = readFileSync(filePath, 'utf8')
      const rows = JSON.parse(content)
      if (!Array.isArray(rows) || rows.length < entry.sampleSize) {
        errors.push({
          retailer: entry.id,
          code: 'CATALOG_UNDERSIZED',
          path: filePath,
          count: Array.isArray(rows) ? rows.length : 0,
        })
      } else if (lock[entry.id]?.output && sha(content) !== lock[entry.id].output) {
        errors.push({
          retailer: entry.id,
          code: 'CATALOG_CHECKSUM_MISMATCH',
          path: filePath,
        })
      }
    } catch (error) {
      errors.push({
        retailer: entry.id,
        code: error.code === 'ENOENT' ? 'CATALOG_REQUIRED_MISSING' : 'CATALOG_SCHEMA_INVALID',
        path: filePath,
        message: error.message,
      })
    }
  }
  if (errors.length > 0) {
    const first = errors[0]
    throw new CatalogValidationError(
      first.code,
      `Packaged catalog check failed for ${errors.map((e) => `${e.retailer}(${e.code})`).join(', ')}`,
      { errors },
    )
  }
  return lock
}

export function verifyExtensionZipCatalogs(zipPath) {
  let listing
  try {
    listing = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  } catch (error) {
    throw new CatalogValidationError(
      'CATALOG_REQUIRED_MISSING',
      `Failed to inspect extension ZIP at ${zipPath}: ${error.message}`,
      { path: zipPath },
    )
  }
  const filesInZip = new Set(listing)
  if (!filesInZip.has('data/catalogue-lock.json')) {
    throw new CatalogValidationError(
      'CATALOG_REQUIRED_MISSING',
      `Extension ZIP ${zipPath} missing data/catalogue-lock.json`,
      { path: zipPath },
    )
  }
  const lock = JSON.parse(
    execFileSync('unzip', ['-p', zipPath, 'data/catalogue-lock.json'], {
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    }),
  )
  const errors = []
  for (const entry of RETAILER_REGISTRY) {
    if (!entry.requiredBenchmark) continue
    const zipEntry = `data/${entry.dataFile}`
    if (!filesInZip.has(zipEntry)) {
      errors.push({ retailer: entry.id, code: 'CATALOG_REQUIRED_MISSING', path: zipEntry })
      continue
    }
    const content = execFileSync('unzip', ['-p', zipPath, zipEntry], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
    let rows
    try {
      rows = JSON.parse(content)
    } catch {
      errors.push({ retailer: entry.id, code: 'CATALOG_SCHEMA_INVALID', path: zipEntry })
      continue
    }
    if (!Array.isArray(rows) || rows.length < entry.sampleSize) {
      errors.push({
        retailer: entry.id,
        code: 'CATALOG_UNDERSIZED',
        path: zipEntry,
        count: Array.isArray(rows) ? rows.length : 0,
      })
      continue
    }
    if (lock[entry.id]?.output && sha(content) !== lock[entry.id].output) {
      errors.push({ retailer: entry.id, code: 'CATALOG_CHECKSUM_MISMATCH', path: zipEntry })
    }
  }
  if (errors.length > 0) {
    throw new CatalogValidationError(
      errors[0].code,
      `Extension ZIP ${zipPath} failed catalog integrity: ${errors.map((e) => `${e.retailer}(${e.code})`).join(', ')}`,
      { zipPath, errors },
    )
  }
  return { zipPath, verifiedRetailers: REQUIRED_RETAILERS, lock }
}

export async function packageCatalogues(folder) {
  const { computeGradeFromProduct, interpretProduct, canonicalise } = await scoring()
  const feed = process.env.NUT_APPROVED_FEED
    ? readEvidence(process.env.NUT_APPROVED_FEED, process.env.NUT_FEED_PUBLIC_KEY)
    : new Map()
  const summary = {}
  const publicRows = []
  const comparisons = []
  mkdirSync(folder, { recursive: true })
  for (const [store, hash] of Object.entries(pinned)) {
    const name = store + '_products.json'
    const rows = readPinnedCatalogue(store)
    const seen = new Set()
    const collisions = new Set()
    for (const row of rows) {
      const sku = String(row.Identity?.ProductID ?? '')
      if (!sku || row.Identity.Retailer?.toLowerCase() !== store)
        throw new Error('INVALID_IDENTITY')
      if (seen.has(sku)) collisions.add(sku)
      seen.add(sku)
    }
    const output = []
    let graded = 0
    for (const row of rows) {
      const sku = String(row.Identity.ProductID)
      if (collisions.has(sku)) continue
      const partner = feed.get(store + '/' + sku)
      const price = partner?.price
      row.Price = { CurrentPriceKES: null }
      if (partner) {
        if (
          partner.name !== row.Identity.ProductName ||
          (row.Packaging?.PackSizeUnit && row.Packaging.PackSizeUnit.toLowerCase() !== partner.unit)
        ) {
          throw new Error('PACK_IDENTITY_DRIFT')
        }
        row.Nutrition = partner.nutrition
        row.Validation = { ReviewState: partner.review_state }
        row.NutritionProvenance = {
          ValueSpecificity: 'product_specific',
          SourceID: partner.evidence_sha256,
        }
        row.Packaging = { PackSizeUnit: partner.unit, PackSize: partner.amount }
        // A snapshot category override must not supersede the signed feed's category.
        row.Classification = { NutritionCategory: partner.category, NOVA: row.Classification?.NOVA }
        if (Date.parse(price?.expires_at) > Date.now()) {
          row.Price = {
            CurrentPriceKES: price.amount_minor / 100,
            ExpiresAt: new Date(
              Math.min(Date.parse(price.expires_at), Date.parse(partner.feed_expires_at)),
            ).toISOString(),
          }
        }
        feed.delete(store + '/' + sku)
      }
      const grade = computeGradeFromProduct(row)
      const display = interpretProduct(row).canDisplayGrade
      const vec = canonicalise(row)
      if (display) graded++
      if (
        display &&
        partner?.unit === 'g' &&
        row.Price.CurrentPriceKES != null &&
        partner.ingredients_verified === true &&
        partner.match_verified === true &&
        Array.isArray(partner.allergens) &&
        partner.allergens.every((a) => typeof a === 'string' && a.trim())
      ) {
        comparisons.push({
          sku_id: sku,
          title: partner.name,
          retailer: store,
          category: partner.category,
          price_minor: price.amount_minor,
          currency: price.currency,
          price_observed_at: price.observed_at,
          price_expires_at: row.Price.ExpiresAt,
          pack_unit: partner.unit,
          pack_amount: partner.amount,
          review_state: partner.review_state,
          ingredients_verified: true,
          match_verified: true,
          allergens: partner.allergens,
          in_stock: partner.in_stock === true,
          grade: grade.grade,
          fsa_points: grade.score,
          nutrients: {
            sodium_mg: vec.sodiumMg,
            sugars_g: vec.sugarsG,
            sat_fat_g: vec.satFatG,
            potassium_mg: vec.potassiumMg,
          },
        })
      }
      publicRows.push({
        product_id: sku,
        product_name: row.Identity.ProductName,
        retailer: store,
        normalized_name: row.Identity.ProductName.toLowerCase(),
        gtin: partner?.gtin ?? null,
        current_price_kes: row.Price.CurrentPriceKES,
        expires_at: row.Price.ExpiresAt ?? null,
        nutriscore_grade: display ? grade.grade : 'UNKNOWN',
        score: display ? grade.score : null,
        category: row.Classification?.NutritionCategory,
        pack_size_unit: row.Packaging?.PackSizeUnit,
        sodium_mg: vec.sodiumMg,
        sugars_g: vec.sugarsG,
        saturated_fat_g: vec.satFatG,
        verified_solid:
          display &&
          ['VERIFIED', 'HIGH_CONFIDENCE'].includes(row.Validation.ReviewState) &&
          ['g', 'kg'].includes(row.Packaging?.PackSizeUnit?.toLowerCase()),
        sat_fat_g: vec.satFatG,
        potassium_mg: vec.potassiumMg,
      })
      output.push(row)
    }
    const data = JSON.stringify(output)
    writeFileSync(join(folder, name), data)
    summary[store] = {
      input: hash,
      output: sha(data),
      rows: output.length,
      graded,
      quarantined: [...collisions],
    }
  }
  if (feed.size) throw new Error('UNRESOLVED_PARTNER_SKU')
  writeFileSync(join(folder, 'comparisons.json'), JSON.stringify(comparisons))
  writeFileSync(join(folder, 'catalogue-lock.json'), JSON.stringify(summary))
  return publicRows
}
