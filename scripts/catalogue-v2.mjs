import { createHash, createPublicKey, verify } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const pinned = {
  carrefour: 'ceab75c7eb07a980dc933f08ff250edff4338671e02fb05023dcd12bec83dbca',
  naivas: '393cf793c83b3deaa4ed688f94dd3821ed3b728af9d44fa3372440cd5a8e678f',
  quickmart: '7a2775523d3d9b8a59d370365e7bc7affb3a1864b73b327ee650e6f810b792ca',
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

export const catalogueRetailers = Object.freeze(Object.keys(pinned))

export function readPinnedCatalogue(store, directory = 'src/extension/data') {
  if (!Object.hasOwn(pinned, store)) throw new Error('UNKNOWN_CATALOGUE')
  let source
  try {
    source = readFileSync(join(directory, store + '_products.json'), 'utf8').replaceAll(
      '\r\n',
      '\n',
    )
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error('CATALOGUE_REQUIRED ' + store, { cause: error })
    }
    throw error
  }
  if (sha(source) !== pinned[store]) throw new Error('CATALOGUE_HASH_MISMATCH ' + store)
  const rows = JSON.parse(source)
  if (!Array.isArray(rows) || !rows.length) throw new Error('EMPTY_CATALOGUE')
  return rows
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
