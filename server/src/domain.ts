/**
 * Sufra domain engine — pure, dependency-free, heavily unit-tested.
 * Money is always integer minor units (e.g. agorot/cents). Quantities are
 * real numbers in a stated unit. No I/O, no Date.now() unless passed in.
 */

// ---------------------------------------------------------------- Arabic text
const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
export function normalizeDigits(s: string): string {
  return s.replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC.indexOf(d)));
}
/** Normalize Arabic for search: ة/ه, ي/ى, إ/أ/آ→ا, ؤ→و, ئ→ي, strip diacritics + tatweel, Arabic-Indic digits. */
export function normalizeArabic(input: string): string {
  return normalizeDigits(String(input ?? ''))
    .replace(/[ً-ٰٟ]/g, '') // diacritics
    .replace(/ـ/g, '') // tatweel
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}
export function searchMatch(haystack: string, query: string): boolean {
  const q = normalizeArabic(query);
  if (!q) return true;
  return normalizeArabic(haystack).includes(q);
}

// ---------------------------------------------------------------- units
export type Unit = 'g' | 'kg' | 'ml' | 'l' | 'piece';
const UNIT_BASE: Record<Unit, { family: string; factor: number }> = {
  g: { family: 'mass', factor: 1 },
  kg: { family: 'mass', factor: 1000 },
  ml: { family: 'volume', factor: 1 },
  l: { family: 'volume', factor: 1000 },
  piece: { family: 'count', factor: 1 },
};
export function convertQty(qty: number, from: Unit, to: Unit): number {
  const a = UNIT_BASE[from]; const b = UNIT_BASE[to];
  if (!a || !b || a.family !== b.family) throw new Error(`incompatible units: ${from} -> ${to}`);
  return (qty * a.factor) / b.factor;
}
export const round2 = (n: number): number => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- recipe costing
export interface RecipeLineInput {
  qty: number; unit: Unit; wastePct: number;
  costPerUnitMinor: number; ingredientUnit: Unit;
}
export interface Costing {
  portionCostMinor: number; foodCostPct: number; marginMinor: number;
  marginPct: number; suggestedPriceMinor: number;
}
/**
 * Portion cost = Σ convertedQty × costPerUnit × (1 + waste%).
 * Suggested price = portionCost / targetFoodCost% rounded UP to nearest 50
 * minor units (half a shekel/dinar) so the target is never undershot.
 */
export function recipeCost(lines: RecipeLineInput[], priceMinor: number, targetFoodCostPct: number): Costing {
  let cost = 0;
  for (const l of lines) {
    const inIngredientUnit = convertQty(l.qty, l.unit, l.ingredientUnit);
    cost += inIngredientUnit * l.costPerUnitMinor * (1 + Math.max(0, l.wastePct) / 100);
  }
  const portionCostMinor = Math.round(cost);
  const foodCostPct = priceMinor > 0 ? round2((portionCostMinor / priceMinor) * 100) : 0;
  const marginMinor = priceMinor - portionCostMinor;
  const marginPct = priceMinor > 0 ? round2((marginMinor / priceMinor) * 100) : 0;
  let suggestedPriceMinor = 0;
  if (targetFoodCostPct > 0 && targetFoodCostPct < 100 && portionCostMinor > 0) {
    suggestedPriceMinor = Math.ceil(portionCostMinor / (targetFoodCostPct / 100) / 50) * 50;
  }
  return { portionCostMinor, foodCostPct, marginMinor, marginPct, suggestedPriceMinor };
}
/** Suggested price from a target gross-margin % instead of food-cost %. */
export function priceFromMargin(portionCostMinor: number, targetMarginPct: number): number {
  if (targetMarginPct <= 0 || targetMarginPct >= 100 || portionCostMinor <= 0) return 0;
  return Math.ceil(portionCostMinor / (1 - targetMarginPct / 100) / 50) * 50;
}

// ---------------------------------------------------------------- order totals
export function lineUnitPrice(baseMinor: number, variantDeltaMinor: number, modifierDeltasMinor: number[]): number {
  return baseMinor + variantDeltaMinor + modifierDeltasMinor.reduce((a, b) => a + b, 0);
}
export interface TotalsLine { unitPriceMinor: number; qty: number }
export interface TotalsOptions {
  discountType?: 'none' | 'percent' | 'fixed'; discountValue?: number;
  servicePct?: number; taxPct?: number; taxInclusive?: boolean; deliveryFeeMinor?: number;
}
export interface OrderTotals {
  subtotalMinor: number; discountMinor: number; serviceMinor: number;
  taxMinor: number; deliveryFeeMinor: number; totalMinor: number;
}
/**
 * Discount applies to the subtotal and is capped at it. Service charge is
 * levied on the discounted subtotal. Tax (exclusive) is levied on
 * discounted subtotal + service. Tax (inclusive) is extracted from that same
 * amount: tax = amount × rate/(100+rate), total unchanged. Delivery fee is
 * added last and is not taxed (documented policy).
 */
export function orderTotals(lines: TotalsLine[], opts: TotalsOptions = {}): OrderTotals {
  const subtotalMinor = lines.reduce((a, l) => a + l.unitPriceMinor * l.qty, 0);
  let discountMinor = 0;
  if (opts.discountType === 'percent') discountMinor = Math.round(subtotalMinor * Math.min(100, Math.max(0, opts.discountValue ?? 0)) / 100);
  else if (opts.discountType === 'fixed') discountMinor = Math.max(0, Math.round(opts.discountValue ?? 0));
  discountMinor = Math.min(discountMinor, subtotalMinor);
  const base = subtotalMinor - discountMinor;
  const serviceMinor = Math.round(base * Math.max(0, opts.servicePct ?? 0) / 100);
  const taxPct = Math.max(0, opts.taxPct ?? 0);
  const deliveryFeeMinor = Math.max(0, Math.round(opts.deliveryFeeMinor ?? 0));
  let taxMinor: number; let totalMinor: number;
  if (opts.taxInclusive) {
    taxMinor = Math.round((base + serviceMinor) * taxPct / (100 + taxPct));
    totalMinor = base + serviceMinor + deliveryFeeMinor;
  } else {
    taxMinor = Math.round((base + serviceMinor) * taxPct / 100);
    totalMinor = base + serviceMinor + taxMinor + deliveryFeeMinor;
  }
  return { subtotalMinor, discountMinor, serviceMinor, taxMinor, deliveryFeeMinor, totalMinor };
}
/** Equal split; remainder minor units go one each to the first payers. Sum is exact. */
export function splitEqual(totalMinor: number, people: number): number[] {
  if (people <= 0) return [];
  const each = Math.floor(totalMinor / people);
  const remainder = totalMinor - each * people;
  return Array.from({ length: people }, (_, i) => each + (i < remainder ? 1 : 0));
}
/** Split by items: each line assigned to a person index (or -1 = unassigned/shared pool). */
export function splitByItems(items: { lineTotalMinor: number; person: number }[], people: number): { perPerson: number[]; unassignedMinor: number } {
  const perPerson = Array.from({ length: Math.max(0, people) }, () => 0);
  let unassignedMinor = 0;
  for (const it of items) {
    if (it.person >= 0 && it.person < people) perPerson[it.person] += it.lineTotalMinor;
    else unassignedMinor += it.lineTotalMinor;
  }
  return { perPerson, unassignedMinor };
}
export function changeDue(totalMinor: number, tenderedMinor: number): number {
  return Math.max(0, tenderedMinor - totalMinor);
}
export function paymentsSummary(totalMinor: number, payments: { amountMinor: number }[]): { paidMinor: number; remainingMinor: number; changeMinor: number; settled: boolean } {
  const paidMinor = payments.reduce((a, p) => a + p.amountMinor, 0);
  return {
    paidMinor,
    remainingMinor: Math.max(0, totalMinor - paidMinor),
    changeMinor: Math.max(0, paidMinor - totalMinor),
    settled: paidMinor >= totalMinor,
  };
}

// ---------------------------------------------------------------- kitchen
export type Station = 'grill' | 'fryer' | 'cold' | 'drinks' | 'dessert';
export const STATIONS: Station[] = ['grill', 'fryer', 'cold', 'drinks', 'dessert'];
export const STATION_AR: Record<Station, string> = { grill: 'مشاوي', fryer: 'قلي', cold: 'بارد', drinks: 'مشروبات', dessert: 'حلويات' };
export interface KitchenItem { station: Station; prepMinutes: number; qty: number }
/**
 * Stations work in parallel, so order prep time = the busiest station's load.
 * Within a station, extra portions batch: load = prep × (1 + 0.5×(qty−1)).
 */
export function prepEstimate(items: KitchenItem[]): { minutes: number; perStation: Record<string, number> } {
  const perStation: Record<string, number> = {};
  for (const it of items) {
    const load = it.prepMinutes * (1 + 0.5 * Math.max(0, it.qty - 1));
    perStation[it.station] = round2((perStation[it.station] ?? 0) + load);
  }
  const minutes = Math.ceil(Math.max(0, ...Object.values(perStation)));
  return { minutes, perStation };
}
export function stationRouting<T extends { station: Station }>(items: T[]): Record<string, T[]> {
  const out: Record<string, T[]> = {};
  for (const it of items) (out[it.station] ??= []).push(it);
  return out;
}
export function orderAging(createdAtMs: number, nowMs: number, targetMinutes: number): { elapsedMinutes: number; overdue: boolean; level: 'ok' | 'warning' | 'overdue' } {
  const elapsedMinutes = Math.max(0, Math.floor((nowMs - createdAtMs) / 60000));
  const overdue = elapsedMinutes > targetMinutes;
  const level = overdue ? 'overdue' : elapsedMinutes >= targetMinutes * 0.75 ? 'warning' : 'ok';
  return { elapsedMinutes, overdue, level };
}

// ---------------------------------------------------------------- table analytics
export interface TableSession {
  tableId: number; tableNumber: string; zone: string; seats: number;
  partySize: number; seatedAtMs: number; freedAtMs: number; revenueMinor: number;
}
export function tableAnalytics(sessions: TableSession[]): {
  sessions: number; avgTurnMinutes: number; avgOccupancyPct: number;
  avgPartySpendMinor: number; totalRevenueMinor: number;
  perTable: { tableId: number; tableNumber: string; zone: string; sessions: number; revenueMinor: number; avgTurnMinutes: number }[];
  perZone: { zone: string; sessions: number; revenueMinor: number }[];
} {
  const n = sessions.length;
  const turn = (s: TableSession) => Math.max(0, (s.freedAtMs - s.seatedAtMs) / 60000);
  const totalRevenueMinor = sessions.reduce((a, s) => a + s.revenueMinor, 0);
  const byTable = new Map<number, TableSession[]>();
  const byZone = new Map<string, TableSession[]>();
  for (const s of sessions) {
    (byTable.get(s.tableId) ?? byTable.set(s.tableId, []).get(s.tableId)!).push(s);
    (byZone.get(s.zone) ?? byZone.set(s.zone, []).get(s.zone)!).push(s);
  }
  return {
    sessions: n,
    avgTurnMinutes: n ? round2(sessions.reduce((a, s) => a + turn(s), 0) / n) : 0,
    avgOccupancyPct: n ? round2(sessions.reduce((a, s) => a + (s.seats > 0 ? (s.partySize / s.seats) * 100 : 0), 0) / n) : 0,
    avgPartySpendMinor: n ? Math.round(totalRevenueMinor / n) : 0,
    totalRevenueMinor,
    perTable: [...byTable.values()].map((g) => ({
      tableId: g[0].tableId, tableNumber: g[0].tableNumber, zone: g[0].zone,
      sessions: g.length, revenueMinor: g.reduce((a, s) => a + s.revenueMinor, 0),
      avgTurnMinutes: round2(g.reduce((a, s) => a + turn(s), 0) / g.length),
    })).sort((a, b) => b.revenueMinor - a.revenueMinor),
    perZone: [...byZone.entries()].map(([zone, g]) => ({
      zone, sessions: g.length, revenueMinor: g.reduce((a, s) => a + s.revenueMinor, 0),
    })).sort((a, b) => b.revenueMinor - a.revenueMinor),
  };
}

// ---------------------------------------------------------------- inventory
export interface DeductionLine { ingredientId: number; qty: number; unit: Unit; wastePct: number; ingredientUnit: Unit }
/** Aggregate ingredient deduction (in each ingredient's own unit) for sold portions. */
export function inventoryDeduction(
  sold: { itemId: number; qty: number }[],
  recipes: Map<number, DeductionLine[]>,
): { ingredientId: number; qty: number }[] {
  const agg = new Map<number, number>();
  for (const s of sold) {
    for (const l of recipes.get(s.itemId) ?? []) {
      const perPortion = convertQty(l.qty, l.unit, l.ingredientUnit) * (1 + Math.max(0, l.wastePct) / 100);
      agg.set(l.ingredientId, round2((agg.get(l.ingredientId) ?? 0) + perPortion * s.qty));
    }
  }
  return [...agg.entries()].map(([ingredientId, qty]) => ({ ingredientId, qty }));
}
/**
 * Negative-stock policy: closing a bill is never blocked by stock. Stock may
 * go negative; the result flags it so the caller audits + notifies, and the
 * low-stock list surfaces it until a purchase/adjustment corrects it.
 */
export function applyStock(currentQty: number, delta: number): { newQty: number; negative: boolean } {
  const newQty = round2(currentQty + delta);
  return { newQty, negative: newQty < 0 };
}
export function isLowStock(stockQty: number, lowThreshold: number): boolean {
  return stockQty <= lowThreshold;
}
export function stockValuation(items: { stockQty: number; costPerUnitMinor: number }[]): number {
  return Math.round(items.reduce((a, i) => a + Math.max(0, i.stockQty) * i.costPerUnitMinor, 0));
}

// ---------------------------------------------------------------- menu engineering
export type MenuClass = 'star' | 'plowhorse' | 'puzzle' | 'dog';
export const MENU_CLASS_AR: Record<MenuClass, { label: string; recommendation: string }> = {
  star: { label: 'نجم', recommendation: 'حافظ على الجودة والسعر، وروّج له في الواجهة.' },
  plowhorse: { label: 'حصان شغل', recommendation: 'شعبي لكن هامشه ضعيف: ارفع السعر قليلًا أو خفّض التكلفة.' },
  puzzle: { label: 'لغز', recommendation: 'هامش ممتاز ومبيعات ضعيفة: أبرزه في القائمة ودرّب الفريق على اقتراحه.' },
  dog: { label: 'عبء', recommendation: 'ضعيف مبيعات وهامشًا: أعد صياغته أو احذفه من القائمة.' },
};
export interface MenuEngineeringInput { id: number; name: string; unitsSold: number; priceMinor: number; portionCostMinor: number }
export interface MenuEngineeringRow extends MenuEngineeringInput {
  contributionMinor: number; popularitySharePct: number; popular: boolean; highMargin: boolean;
  classification: MenuClass; labelAr: string; recommendationAr: string;
}
/**
 * Classic Kasavana–Smith matrix. Popular = units share ≥ 70% of the equal
 * share (1/n). High margin = contribution ≥ weighted-average contribution.
 */
export function menuEngineering(items: MenuEngineeringInput[]): {
  rows: MenuEngineeringRow[]; popularityThresholdPct: number; weightedAvgContributionMinor: number;
  counts: Record<MenuClass, number>;
} {
  const totalUnits = items.reduce((a, i) => a + i.unitsSold, 0);
  const popularityThresholdPct = items.length ? round2((0.7 / items.length) * 100) : 0;
  const weightedAvgContributionMinor = totalUnits
    ? Math.round(items.reduce((a, i) => a + (i.priceMinor - i.portionCostMinor) * i.unitsSold, 0) / totalUnits)
    : 0;
  const counts: Record<MenuClass, number> = { star: 0, plowhorse: 0, puzzle: 0, dog: 0 };
  const rows = items.map((i) => {
    const contributionMinor = i.priceMinor - i.portionCostMinor;
    const popularitySharePct = totalUnits ? round2((i.unitsSold / totalUnits) * 100) : 0;
    const popular = popularitySharePct >= popularityThresholdPct && i.unitsSold > 0;
    const highMargin = contributionMinor >= weightedAvgContributionMinor;
    const classification: MenuClass = popular && highMargin ? 'star' : popular ? 'plowhorse' : highMargin ? 'puzzle' : 'dog';
    counts[classification]++;
    return {
      ...i, contributionMinor, popularitySharePct, popular, highMargin, classification,
      labelAr: MENU_CLASS_AR[classification].label, recommendationAr: MENU_CLASS_AR[classification].recommendation,
    };
  }).sort((a, b) => b.unitsSold - a.unitsSold);
  return { rows, popularityThresholdPct, weightedAvgContributionMinor, counts };
}

// ---------------------------------------------------------------- CSV
export function csvEscape(v: string | number): string {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
/** CSV with UTF-8 BOM so Excel renders Arabic correctly. */
export function toCsv(headers: string[], rows: (string | number)[][]): string {
  return '\uFEFF' + [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\r\n') + '\r\n';
}
export const money = (minor: number): string => (minor / 100).toFixed(2);
