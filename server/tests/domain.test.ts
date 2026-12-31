import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyStock, changeDue, convertQty, inventoryDeduction, isLowStock, lineUnitPrice,
  menuEngineering, normalizeArabic, orderAging, orderTotals, paymentsSummary,
  prepEstimate, priceFromMargin, recipeCost, searchMatch, splitByItems, splitEqual,
  stationRouting, stockValuation, tableAnalytics, toCsv,
} from '../src/domain.js';

// --- Arabic normalization
test('normalizeArabic folds ة/ه, ي/ى, hamza forms', () => {
  assert.equal(normalizeArabic('كنافة'), normalizeArabic('كنافه'));
  assert.equal(normalizeArabic('موسى'), normalizeArabic('موسي'));
  assert.equal(normalizeArabic('إرسال'), normalizeArabic('ارسال'));
  assert.equal(normalizeArabic('آمن'), 'امن');
});
test('normalizeArabic strips diacritics/tatweel and folds digits', () => {
  assert.equal(normalizeArabic('مَشَاوِي'), 'مشاوي');
  assert.equal(normalizeArabic('سفرةـــ'), 'سفره');
  assert.equal(normalizeArabic('طاولة ٣'), 'طاوله 3');
});
test('searchMatch is normalization-aware', () => {
  assert.ok(searchMatch('كنافة نابلسية', 'كنافه'));
  assert.ok(!searchMatch('تبولة', 'فتوش'));
});

// --- units
test('convertQty mass/volume/count', () => {
  assert.equal(convertQty(1.5, 'kg', 'g'), 1500);
  assert.equal(convertQty(250, 'ml', 'l'), 0.25);
  assert.equal(convertQty(3, 'piece', 'piece'), 3);
});
test('convertQty rejects incompatible families', () => {
  assert.throws(() => convertQty(1, 'kg', 'l'));
  assert.throws(() => convertQty(1, 'piece', 'g'));
});

// --- costing
test('recipeCost sums converted quantities with waste', () => {
  // 200g lamb @8500/kg = 1700, +10% waste = 1870; 2 bread @60 = 120 → 1990
  const c = recipeCost([
    { qty: 200, unit: 'g', wastePct: 10, costPerUnitMinor: 8500, ingredientUnit: 'kg' },
    { qty: 2, unit: 'piece', wastePct: 0, costPerUnitMinor: 60, ingredientUnit: 'piece' },
  ], 6800, 30);
  assert.equal(c.portionCostMinor, 1990);
  assert.equal(c.marginMinor, 4810);
  assert.ok(Math.abs(c.foodCostPct - 29.26) < 0.01);
});
test('suggested price hits target food cost, rounded up to 50', () => {
  const c = recipeCost([{ qty: 1, unit: 'kg', wastePct: 0, costPerUnitMinor: 900, ingredientUnit: 'kg' }], 0, 30);
  assert.equal(c.suggestedPriceMinor, 3000); // 900/0.30
  const c2 = recipeCost([{ qty: 1, unit: 'kg', wastePct: 0, costPerUnitMinor: 910, ingredientUnit: 'kg' }], 0, 30);
  assert.equal(c2.suggestedPriceMinor, 3050); // 3033.3 → up to 3050
  assert.ok(c2.portionCostMinor / c2.suggestedPriceMinor <= 0.30);
});
test('priceFromMargin', () => {
  assert.equal(priceFromMargin(1000, 70), 3350); // 3333.3 → 3350
  assert.equal(priceFromMargin(1000, 100), 0);
});
test('recipeCost zero price is safe', () => {
  const c = recipeCost([], 0, 30);
  assert.equal(c.portionCostMinor, 0); assert.equal(c.foodCostPct, 0);
});

// --- totals
test('lineUnitPrice adds variant + modifiers', () => {
  assert.equal(lineUnitPrice(1400, 600, [500, 300]), 2800);
});
test('orderTotals exclusive tax + service', () => {
  const t = orderTotals([{ unitPriceMinor: 5000, qty: 2 }], { servicePct: 10, taxPct: 16 });
  assert.equal(t.subtotalMinor, 10000);
  assert.equal(t.serviceMinor, 1000);
  assert.equal(t.taxMinor, 1760); // 16% of 11000
  assert.equal(t.totalMinor, 12760);
});
test('orderTotals inclusive tax is extracted, total unchanged', () => {
  const t = orderTotals([{ unitPriceMinor: 11600, qty: 1 }], { taxPct: 16, taxInclusive: true });
  assert.equal(t.taxMinor, 1600);
  assert.equal(t.totalMinor, 11600);
});
test('discount percent and fixed, capped at subtotal', () => {
  assert.equal(orderTotals([{ unitPriceMinor: 10000, qty: 1 }], { discountType: 'percent', discountValue: 10 }).discountMinor, 1000);
  assert.equal(orderTotals([{ unitPriceMinor: 10000, qty: 1 }], { discountType: 'fixed', discountValue: 99999 }).discountMinor, 10000);
  assert.equal(orderTotals([{ unitPriceMinor: 10000, qty: 1 }], { discountType: 'percent', discountValue: 150 }).discountMinor, 10000);
});
test('discount reduces service/tax base; delivery untaxed', () => {
  const t = orderTotals([{ unitPriceMinor: 10000, qty: 1 }],
    { discountType: 'percent', discountValue: 50, servicePct: 10, taxPct: 16, deliveryFeeMinor: 1500 });
  assert.equal(t.serviceMinor, 500);
  assert.equal(t.taxMinor, 880);
  assert.equal(t.totalMinor, 5000 + 500 + 880 + 1500);
});
test('splitEqual distributes remainder exactly', () => {
  assert.deepEqual(splitEqual(10000, 3), [3334, 3333, 3333]);
  assert.deepEqual(splitEqual(999, 2), [500, 499]);
  assert.equal(splitEqual(12345, 7).reduce((a, b) => a + b, 0), 12345);
  assert.deepEqual(splitEqual(100, 0), []);
});
test('splitByItems with unassigned pool', () => {
  const r = splitByItems([
    { lineTotalMinor: 5000, person: 0 }, { lineTotalMinor: 3000, person: 1 },
    { lineTotalMinor: 2000, person: -1 },
  ], 2);
  assert.deepEqual(r.perPerson, [5000, 3000]);
  assert.equal(r.unassignedMinor, 2000);
});
test('changeDue and paymentsSummary', () => {
  assert.equal(changeDue(12760, 15000), 2240);
  assert.equal(changeDue(12760, 10000), 0);
  const s = paymentsSummary(10000, [{ amountMinor: 6000 }, { amountMinor: 5000 }]);
  assert.equal(s.paidMinor, 11000); assert.equal(s.changeMinor, 1000); assert.ok(s.settled);
  assert.equal(paymentsSummary(10000, [{ amountMinor: 4000 }]).remainingMinor, 6000);
});

// --- kitchen
test('prepEstimate: stations parallel, portions batch', () => {
  const e = prepEstimate([
    { station: 'grill', prepMinutes: 20, qty: 1 },
    { station: 'cold', prepMinutes: 5, qty: 2 },   // 5*1.5=7.5
    { station: 'drinks', prepMinutes: 4, qty: 1 },
  ]);
  assert.equal(e.minutes, 20); // max station, not sum
  assert.equal(e.perStation.cold, 7.5);
});
test('prepEstimate same station accumulates', () => {
  const e = prepEstimate([
    { station: 'grill', prepMinutes: 18, qty: 2 }, // 27
    { station: 'grill', prepMinutes: 10, qty: 1 },
  ]);
  assert.equal(e.minutes, 37);
});
test('stationRouting groups items', () => {
  const g = stationRouting([
    { station: 'grill' as const, name: 'كباب' }, { station: 'cold' as const, name: 'تبولة' },
    { station: 'grill' as const, name: 'طاووق' },
  ]);
  assert.equal(g.grill.length, 2); assert.equal(g.cold.length, 1);
});
test('orderAging levels vs target', () => {
  const t0 = 1_000_000_000_000;
  assert.equal(orderAging(t0, t0 + 10 * 60000, 25).level, 'ok');
  assert.equal(orderAging(t0, t0 + 20 * 60000, 25).level, 'warning');
  const late = orderAging(t0, t0 + 40 * 60000, 25);
  assert.ok(late.overdue); assert.equal(late.elapsedMinutes, 40);
});

// --- table analytics
test('tableAnalytics turn/occupancy/revenue per table+zone', () => {
  const h = 3600000;
  const a = tableAnalytics([
    { tableId: 1, tableNumber: '1', zone: 'داخلية', seats: 4, partySize: 4, seatedAtMs: 0, freedAtMs: h, revenueMinor: 20000 },
    { tableId: 1, tableNumber: '1', zone: 'داخلية', seats: 4, partySize: 2, seatedAtMs: h, freedAtMs: h * 1.5, revenueMinor: 10000 },
    { tableId: 2, tableNumber: '6', zone: 'تراس', seats: 2, partySize: 2, seatedAtMs: 0, freedAtMs: h * 2, revenueMinor: 15000 },
  ]);
  assert.equal(a.sessions, 3);
  assert.equal(a.avgTurnMinutes, 70); // (60+30+120)/3
  assert.equal(a.totalRevenueMinor, 45000);
  assert.equal(a.avgPartySpendMinor, 15000);
  assert.equal(a.perTable[0].tableNumber, '1');
  assert.equal(a.perTable[0].revenueMinor, 30000);
  assert.equal(a.perZone.length, 2);
  assert.ok(a.avgOccupancyPct > 83 && a.avgOccupancyPct < 84);
});
test('tableAnalytics empty is safe', () => {
  const a = tableAnalytics([]);
  assert.equal(a.sessions, 0); assert.equal(a.avgTurnMinutes, 0);
});

// --- inventory
test('inventoryDeduction aggregates with conversion + waste', () => {
  const recipes = new Map([[1, [
    { ingredientId: 10, qty: 200, unit: 'g' as const, wastePct: 10, ingredientUnit: 'kg' as const },
    { ingredientId: 11, qty: 2, unit: 'piece' as const, wastePct: 0, ingredientUnit: 'piece' as const },
  ]]]);
  const d = inventoryDeduction([{ itemId: 1, qty: 3 }, { itemId: 99, qty: 5 }], recipes);
  const lamb = d.find((x) => x.ingredientId === 10)!;
  assert.equal(lamb.qty, 0.66); // 0.2kg*1.1*3
  assert.equal(d.find((x) => x.ingredientId === 11)!.qty, 6);
});
test('applyStock negative policy + low stock + valuation', () => {
  assert.deepEqual(applyStock(5, -7), { newQty: -2, negative: true });
  assert.deepEqual(applyStock(5, 3), { newQty: 8, negative: false });
  assert.ok(isLowStock(2, 2)); assert.ok(!isLowStock(3, 2));
  assert.equal(stockValuation([{ stockQty: 2, costPerUnitMinor: 1000 }, { stockQty: -1, costPerUnitMinor: 500 }]), 2000);
});

// --- menu engineering
test('menuEngineering classifies all four quadrants', () => {
  const r = menuEngineering([
    { id: 1, name: 'نجم', unitsSold: 100, priceMinor: 6000, portionCostMinor: 1500 },     // popular, high margin
    { id: 2, name: 'حصان', unitsSold: 90, priceMinor: 2000, portionCostMinor: 1500 },     // popular, low margin
    { id: 3, name: 'لغز', unitsSold: 5, priceMinor: 9000, portionCostMinor: 2000 },       // unpopular, high margin
    { id: 4, name: 'عبء', unitsSold: 3, priceMinor: 1800, portionCostMinor: 1500 },       // unpopular, low margin
  ]);
  const by = Object.fromEntries(r.rows.map((x) => [x.id, x.classification]));
  assert.deepEqual(by, { 1: 'star', 2: 'plowhorse', 3: 'puzzle', 4: 'dog' });
  assert.deepEqual(r.counts, { star: 1, plowhorse: 1, puzzle: 1, dog: 1 });
  assert.ok(r.rows.every((x) => x.labelAr && x.recommendationAr));
});
test('menuEngineering thresholds: 70% of equal share, weighted avg margin', () => {
  const r = menuEngineering([
    { id: 1, name: 'أ', unitsSold: 50, priceMinor: 5000, portionCostMinor: 1000 },
    { id: 2, name: 'ب', unitsSold: 50, priceMinor: 3000, portionCostMinor: 1000 },
  ]);
  assert.equal(r.popularityThresholdPct, 35);
  assert.equal(r.weightedAvgContributionMinor, 3000);
});
test('menuEngineering zero sales safe', () => {
  const r = menuEngineering([{ id: 1, name: 'أ', unitsSold: 0, priceMinor: 1000, portionCostMinor: 300 }]);
  assert.equal(r.rows[0].popularitySharePct, 0);
});

// --- CSV
test('toCsv has UTF-8 BOM and escapes quotes/commas', () => {
  const csv = toCsv(['الاسم', 'المبلغ'], [['سفرة, الشام', '10.00'], ['قال "مرحبا"', 5]]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.ok(csv.includes('"سفرة, الشام"'));
  assert.ok(csv.includes('"قال ""مرحبا"""'));
});
