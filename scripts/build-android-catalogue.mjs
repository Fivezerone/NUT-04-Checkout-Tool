import { writeFileSync, mkdirSync } from 'node:fs'
import { packageCatalogues } from './catalogue-v2.mjs'

const products = await packageCatalogues('android/app/build/intermediates/nutriscore')
const dir = 'android/app/build/generated/nutriscore'
mkdirSync(dir, { recursive: true })
writeFileSync(dir + '/catalogue.json', JSON.stringify(products))
