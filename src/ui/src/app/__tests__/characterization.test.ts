import { describe, test, expect } from 'vitest';
import { computeGradeFromProduct, interpretProduct, calculateAnalytics, filterLedgerEntriesForTimeframe } from '../lib/db';
import { resolveTimeframe } from '../lib/db/analytics';
import type { ShoppingLedgerRow } from '../lib/nutriscore';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
require('../../../../extension/engine/health-flags.js');
require('../../../../extension/engine/scorers/energy-dense.js');
require('../../../../extension/engine/scorers/fibre-forward.js');
require('../../../../extension/engine/scorers/protein-tradeoff.js');
require('../../../../extension/engine/scorers/strict-density.js');
require('../../../../extension/engine/scorers/general.js');
require('../../../../extension/engine/context-engine.js');
require('../../../../extension/pipeline/disease-engine.js');
const { NutritionContextEngine, DiseaseEngine, Kernel } = globalThis as any;
const dummyProducts = [
  {
    "Identity": { "ProductID": "DUMMY1", "ProductName": "Dummy Biscuit" },
    "Classification": { "NutritionCategory": "Confectionery" },
    "Validation": { "ReviewState": "reviewed" },
    "NutritionInformation": {
      "EnergyKcal": 450,
      "SugarsG": 30,
      "SodiumMG": 150,
      "SaturatedFatG": 15,
      "FibreG": 2,
      "ProteinG": 5,
      "PotassiumMG": 100
    },
    "Nutrition": {
      "EnergyKcal": 450,
      "SugarsG": 30,
      "SodiumMG": 150,
      "SaturatedFatG": 15,
      "FibreG": 2,
      "ProteinG": 5,
      "PotassiumMG": 100
    }
  }
];

describe('Characterization Tests', () => {
  test('interpretProduct and computeGradeFromProduct snapshot for sample products', () => {
    const sampleProducts = [];
    const categories = new Set();
    const states = new Set();

    dummyProducts.forEach(p => {
        const cat = p.Classification?.NutritionCategory;
        const state = p.Validation?.ReviewState;
        if (cat && !categories.has(cat)) {
            categories.add(cat);
            sampleProducts.push(p);
        }
        if (state && !states.has(state)) {
            states.add(state);
            sampleProducts.push(p);
        }
    });

    const interpreted = sampleProducts.map(p => interpretProduct(p));
    expect(interpreted).toMatchSnapshot();

    const graded = sampleProducts.map(p => {
        const interpretation = interpretProduct(p);
        if (interpretation.grade_computed_fsa_nps !== null) return interpretation.grade_computed_fsa_nps;
        return computeGradeFromProduct(p);
    });
    expect(graded).toMatchSnapshot();
  });

  test('NutritionContextEngine / DiseaseEngine scorers', () => {
      const p1 = dummyProducts[0];
      if (p1 && NutritionContextEngine) {
          const normalized = Kernel.normalizeProduct(p1);
          const res1 = NutritionContextEngine.buildHealthFlags(p1, normalized);
          expect(res1).toMatchSnapshot();
          if (DiseaseEngine) {
              const profile = { conditions: { diabetes: { active: true }, hypertension: { active: true } } };
              const interaction = DiseaseEngine.evaluate(p1, profile, normalized);
              expect(interaction).toMatchSnapshot();
          }
      }
  });

  test('calculateAnalytics snapshot', () => {
    const nowMs = new Date('2026-09-08T12:00:00Z').getTime();
    const rawLedger: ShoppingLedgerRow[] = [
      {
        id: 'naivas-sku-sep01-out-of-window',
        productId: 'sku-sep01',
        name: 'Out of Window Biscuit',
        retailer: 'NAIVAS',
        addedAt: new Date('2026-09-01T12:00:00Z').getTime(),
        quantity: 1,
        gradeSnapshot: 'E',
        priceSnapshot: 200,
        category: 'Confectionery',
        status: 'in_cart',
        nutritionSnapshot: {
          sodiumMg: 400,
          sugarsG: 35,
          satFatG: 16,
        },
      },
      {
        id: 'naivas-sku-sep07-valid',
        productId: 'sku-sep07',
        name: 'Dummy Biscuit 250g',
        retailer: 'NAIVAS',
        addedAt: new Date('2026-09-07T09:30:00Z').getTime(),
        quantity: 1,
        gradeSnapshot: 'D',
        priceSnapshot: 150,
        category: 'Confectionery',
        status: 'in_cart',
        nutritionSnapshot: {
          sodiumMg: 150,
          sugarsG: 30,
          satFatG: 15,
        },
      },
      {
        id: 'naivas-sku-sep08-missing',
        productId: 'sku-sep08',
        name: 'Unmeasured Spice 100g',
        retailer: 'NAIVAS',
        addedAt: new Date('2026-09-08T08:00:00Z').getTime(),
        quantity: 1,
        gradeSnapshot: 'UNKNOWN',
        scoringStatus: 'insufficient_data',
        priceSnapshot: null,
        category: 'Spices',
        status: 'in_cart',
        nutritionSnapshot: {
          sodiumMg: null,
          sugarsG: null,
          satFatG: null,
        },
      },
    ];
    const filteredLedger = filterLedgerEntriesForTimeframe(rawLedger, 'week', { nowMs });
    const tf = resolveTimeframe('week', nowMs);
    const analytics = calculateAnalytics(filteredLedger, rawLedger.length, tf);

    expect(filteredLedger).toHaveLength(2);
    expect(analytics.nutrientTrends.windowStart).toBe(1788728400000);
    expect(analytics.nutrientTrends.windowEnd).toBe(1788868800000);
    expect(analytics.nutrientTrends.validCount).toBe(1);
    expect(analytics.nutrientTrends.missingCount).toBe(1);
    expect(analytics.nutrientTrends.data[0]).toMatchObject({
      hasData: true,
      sodiumMg: 150,
      sugarsG: 30,
      satFatG: 15,
    });
    expect(analytics.nutrientTrends.data[1]).toMatchObject({
      hasData: false,
      sodiumMg: null,
      sugarsG: null,
      satFatG: null,
    });
    expect(analytics.basketQuality.distribution.D).toBe(1);
    expect(analytics.categoryInsights).toEqual([
      { category: 'Confectionery', avgPrice: 150, count: 1 },
    ]);
    expect(analytics).toMatchSnapshot();
  });
});
