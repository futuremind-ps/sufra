import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { seedDemo } from '../src/seed.js';

const db = openDb(':memory:');
seedDemo(db);
const server = createApp(db).listen(0);
let base = '';
let token = '';
before(() => { base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
after(() => server.close());

async function call(method: string, path: string, body?: unknown, tok = token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* csv etc */ }
  return { status: res.status, json, text, headers: res.headers };
}

test('health + demo login + me', async () => {
  assert.equal((await call('GET', '/api/health', undefined, '')).json.ok, true);
  const login = await call('POST', '/api/auth/login', { email: 'demo@sufra.app', password: 'demo1234' }, '');
  assert.equal(login.status, 200);
  token = login.json.token;
  const me = await call('GET', '/api/me');
  assert.equal(me.json.restaurant.slug, 'sufra');
  assert.equal((await call('POST', '/api/auth/login', { email: 'demo@sufra.app', password: 'wrong' }, '')).status, 401);
  assert.equal((await call('GET', '/api/me', undefined, '')).status, 401);
});

test('seed: 14 items, 8 tables, orders across statuses', async () => {
  const items = await call('GET', '/api/items');
  assert.equal(items.json.items.length, 14);
  const tables = await call('GET', '/api/tables');
  assert.equal(tables.json.tables.length, 8);
  const orders = await call('GET', '/api/orders');
  const statuses = new Set(orders.json.orders.map((o: any) => o.status));
  for (const s of ['completed', 'new', 'preparing', 'ready', 'served', 'pending_request']) assert.ok(statuses.has(s), s);
});

test('register second restaurant + data isolation', async () => {
  const reg = await call('POST', '/api/auth/register', {
    name: 'مطعم آخر', email: 'other@example.com', password: 'secret1',
    restaurantName: 'مطعم آخر', slug: 'other-place', city: 'حيفا',
  }, '');
  assert.equal(reg.status, 201);
  const other = reg.json.token;
  assert.equal((await call('GET', '/api/items', undefined, other)).json.items.length, 0);
  assert.equal((await call('GET', '/api/orders', undefined, other)).json.orders.length, 0);
  // cannot read demo restaurant's order
  const demoOrders = await call('GET', '/api/orders');
  const someId = demoOrders.json.orders[0].id;
  assert.equal((await call('GET', `/api/orders/${someId}`, undefined, other)).status, 404);
  assert.equal((await call('POST', '/api/auth/register', {
    name: 'x', email: 'x@example.com', password: 'secret1', restaurantName: 'x', slug: 'sufra',
  }, '')).status, 409);
});

test('menu CRUD with variants + modifiers + Arabic search', async () => {
  const cat = await call('POST', '/api/categories', { name: 'تجريبي' });
  assert.equal(cat.status, 201);
  const created = await call('POST', '/api/items', {
    name: 'كنافة تجريبية', categoryId: cat.json.category.id, priceMinor: 2500, station: 'dessert', prepMinutes: 9,
    variants: [{ name: 'كبير', priceDeltaMinor: 700 }],
    modifierGroups: [{ name: 'إضافات', options: [{ name: 'فستق', priceDeltaMinor: 400 }] }],
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.item.variants.length, 1);
  assert.equal(created.json.item.modifierGroups[0].options[0].name, 'فستق');
  const found = await call('GET', '/api/items?q=' + encodeURIComponent('كنافه تجريبيه'));
  assert.equal(found.json.items.length, 1);
  const del = await call('DELETE', `/api/items/${created.json.item.id}`);
  assert.equal(del.status, 200);
});

test('recipe + costing endpoint', async () => {
  const items = await call('GET', '/api/items');
  const grill = items.json.items.find((i: any) => i.name === 'مشاوي مشكلة');
  const recipe = await call('GET', `/api/items/${grill.id}/recipe`);
  assert.ok(recipe.json.lines.length >= 3);
  assert.ok(recipe.json.costing.portionCostMinor > 0);
  assert.ok(recipe.json.costing.suggestedPriceMinor > 0);
  const costing = await call('GET', '/api/costing');
  assert.equal(costing.json.rows.length, 14);
});

test('dine-in lifecycle: order → KDS → split pay → close deducts stock + frees table', async () => {
  const items = await call('GET', '/api/items');
  const kebab = items.json.items.find((i: any) => i.name === 'كباب حلبي');
  const tables = await call('GET', '/api/tables');
  const free = tables.json.tables.find((t: any) => t.number === '8'); // free, no seeded open orders
  const ingBefore = await call('GET', '/api/ingredients');
  const lambBefore = ingBefore.json.ingredients.find((i: any) => i.name === 'لحم ضأن').stock_qty;

  const created = await call('POST', '/api/orders', {
    channel: 'dine_in', tableId: free.id, partySize: 2,
    items: [{ itemId: kebab.id, qty: 2 }],
  });
  assert.equal(created.status, 201);
  const order = created.json.order;
  assert.equal(order.totals.subtotalMinor, 10400);
  assert.equal(order.totals.serviceMinor, 1040);
  assert.equal(order.totals.taxMinor, Math.round(11440 * 0.16));

  const kds = await call('GET', '/api/kitchen');
  const ticket = kds.json.tickets.find((t: any) => t.id === order.id);
  assert.ok(ticket, 'ticket on KDS');
  assert.ok(ticket.byStation.grill.length >= 1);
  assert.ok(ticket.prep.minutes > 0);

  assert.equal((await call('POST', `/api/orders/${order.id}/status`, { status: 'ready' })).status, 400); // skip not allowed
  await call('POST', `/api/orders/${order.id}/status`, { status: 'preparing' });
  await call('POST', `/api/orders/${order.id}/status`, { status: 'ready' });
  await call('POST', `/api/orders/${order.id}/status`, { status: 'served' });

  const total = order.totals.totalMinor;
  const split = await call('GET', `/api/orders/${order.id}/split?people=3`);
  assert.equal(split.json.shares.reduce((a: number, b: number) => a + b, 0), total);

  // close before full payment fails
  assert.equal((await call('POST', `/api/orders/${order.id}/close`, {})).status, 400);
  await call('POST', `/api/orders/${order.id}/payments`, { method: 'cash', amountMinor: Math.floor(total / 2) });
  const paid = await call('POST', `/api/orders/${order.id}/payments`, { method: 'card', amountMinor: total - Math.floor(total / 2) });
  assert.ok(paid.json.order.summary.settled);

  const closed = await call('POST', `/api/orders/${order.id}/close`, {});
  assert.equal(closed.status, 200);
  assert.equal(closed.json.order.status, 'completed');

  const ingAfter = await call('GET', '/api/ingredients');
  const lambAfter = ingAfter.json.ingredients.find((i: any) => i.name === 'لحم ضأن').stock_qty;
  // 2 portions × 300g × 1.06 waste = 0.636 kg
  assert.ok(Math.abs((lambBefore - lambAfter) - 0.636) < 0.01, `${lambBefore} -> ${lambAfter}`);
  const movements = await call('GET', '/api/stock/movements');
  assert.ok(movements.json.movements.some((m: any) => m.type === 'order_deduction' && m.order_id === order.id));
  const tablesAfter = await call('GET', '/api/tables');
  assert.equal(tablesAfter.json.tables.find((t: any) => t.id === free.id).status, 'cleaning');
});

test('variant + modifier pricing and discount on order', async () => {
  const items = await call('GET', '/api/items');
  const fries = items.json.items.find((i: any) => i.name === 'بطاطا مقلية');
  const big = fries.variants.find((v: any) => v.name === 'كبير');
  const cheese = fries.modifierGroups[0].options.find((o: any) => o.name === 'جبنة ذائبة');
  const created = await call('POST', '/api/orders', {
    channel: 'takeaway', customerName: 'زبون',
    items: [{ itemId: fries.id, variantId: big.id, modifierOptionIds: [cheese.id], qty: 1 }],
  });
  assert.equal(created.json.order.items[0].unit_price_minor, 1400 + 600 + 500);
  const discounted = await call('PUT', `/api/orders/${created.json.order.id}/discount`, { discountType: 'percent', discountValue: 10 });
  assert.equal(discounted.json.order.totals.discountMinor, 250);
  await call('POST', `/api/orders/${created.json.order.id}/status`, { status: 'cancelled' });
});

test('delivery totals include untaxed fee', async () => {
  const items = await call('GET', '/api/items');
  const lemonade = items.json.items.find((i: any) => i.name === 'ليموناضة بالنعناع');
  const created = await call('POST', '/api/orders', {
    channel: 'delivery', customerName: 'خالد', phone: '0599', address: 'شارع تجريبي', deliveryFeeMinor: 1500,
    items: [{ itemId: lemonade.id, qty: 2 }],
  });
  const t = created.json.order.totals;
  assert.equal(t.deliveryFeeMinor, 1500);
  assert.equal(t.totalMinor, t.subtotalMinor - t.discountMinor + t.serviceMinor + t.taxMinor + 1500);
});

test('public menu + QR order request + accept into KDS', async () => {
  const menu = await call('GET', '/api/public/menu/sufra', undefined, '');
  assert.equal(menu.status, 200);
  assert.equal(menu.json.items.length, 14);
  assert.equal((await call('GET', '/api/public/menu/nope', undefined, '')).status, 404);
  const itemId = menu.json.items[0].id;
  const req = await call('POST', '/api/public/menu/sufra/order', {
    tableNumber: '6', name: 'ضيف', items: [{ itemId, qty: 1 }],
  }, '');
  assert.equal(req.status, 201);
  assert.ok(req.json.code);
  const bad = await call('POST', '/api/public/menu/sufra/order', {
    tableNumber: '99', items: [{ itemId, qty: 1 }],
  }, '');
  assert.equal(bad.status, 400);
  const pending = await call('GET', '/api/orders?status=pending_request');
  const mine = pending.json.orders.find((o: any) => o.code === req.json.code);
  assert.ok(mine);
  const accepted = await call('POST', `/api/orders/${mine.id}/accept`, {});
  assert.equal(accepted.json.order.status, 'new');
  const kds = await call('GET', '/api/kitchen');
  assert.ok(kds.json.tickets.some((t: any) => t.id === mine.id));
});

test('stock movement purchase/waste + low stock flag', async () => {
  const created = await call('POST', '/api/ingredients', {
    name: 'مكوّن تجريبي', unit: 'kg', costPerUnitMinor: 1000, stockQty: 5, lowThreshold: 2,
  });
  const id = created.json.ingredient.id;
  const waste = await call('POST', `/api/ingredients/${id}/movement`, { type: 'waste', qty: 3.5, note: 'تلف' });
  assert.equal(waste.json.ingredient.stock_qty, 1.5);
  const list = await call('GET', '/api/ingredients');
  assert.ok(list.json.lowStock.some((i: any) => i.id === id));
  const purchase = await call('POST', `/api/ingredients/${id}/movement`, { type: 'purchase', qty: 10 });
  assert.equal(purchase.json.ingredient.stock_qty, 11.5);
  await call('DELETE', `/api/ingredients/${id}`);
});

test('Z-report numbers reconcile with completed orders today', async () => {
  const z = await call('GET', '/api/reports/z');
  assert.ok(z.json.z.orderCount >= 5);
  assert.ok(z.json.z.totalMinor > 0);
  assert.ok(z.json.z.taxMinor > 0 && z.json.z.serviceMinor > 0);
  const channelTotal = Object.values(z.json.z.byChannel).reduce((a: number, c: any) => a + c.totalMinor, 0);
  assert.equal(channelTotal, z.json.z.totalMinor);
  assert.equal(z.json.z.avgTicketMinor, Math.round(z.json.z.totalMinor / z.json.z.orderCount));
});

test('dashboard + menu engineering + table analytics', async () => {
  const dash = await call('GET', '/api/dashboard');
  assert.ok(dash.json.salesMinor > 0);
  assert.ok(dash.json.topItems.length > 0);
  assert.ok(dash.json.tables.total === 8);
  const eng = await call('GET', '/api/reports/menu-engineering');
  assert.equal(eng.json.rows.length, 14);
  const totalClassified = Object.values(eng.json.counts).reduce((a: number, b: any) => a + b, 0);
  assert.equal(totalClassified, 14);
  const tables = await call('GET', '/api/reports/tables');
  assert.ok(tables.json.sessions > 0);
  assert.ok(tables.json.perZone.length >= 1);
  const valuation = await call('GET', '/api/reports/stock-valuation');
  assert.ok(valuation.json.totalMinor > 0);
});

test('CSV exports carry UTF-8 BOM bytes', async () => {
  for (const path of ['/api/reports/sales.csv', '/api/reports/items.csv']) {
    const res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}` } });
    const buf = Buffer.from(await res.arrayBuffer());
    assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf], path);
    assert.ok(buf.toString('utf8').includes('الكود') || buf.toString('utf8').includes('الصنف'));
  }
});

test('settings update + QR endpoint + audit/notifications logs', async () => {
  const qr = await call('GET', '/api/settings/qr');
  assert.ok(qr.json.url.endsWith('/menu/sufra'));
  assert.ok(qr.json.qrDataUrl.startsWith('data:image/png'));
  const audit = await call('GET', '/api/audit');
  assert.ok(audit.json.audit.length > 0);
  const notes = await call('GET', '/api/notifications');
  assert.ok(notes.json.notifications.length > 0);
  assert.ok(notes.json.notifications.every((n: any) => n.channel === 'log'));
});

test('table seat/free/status flow', async () => {
  const tables = await call('GET', '/api/tables');
  const t = tables.json.tables.find((x: any) => x.status === 'free');
  await call('POST', `/api/tables/${t.id}/seat`, { partySize: 3 });
  let after = await call('GET', '/api/tables');
  assert.equal(after.json.tables.find((x: any) => x.id === t.id).status, 'occupied');
  await call('POST', `/api/tables/${t.id}/free`, {});
  after = await call('GET', '/api/tables');
  assert.equal(after.json.tables.find((x: any) => x.id === t.id).status, 'free');
});

test('seed idempotent on non-empty DB', () => {
  assert.equal(seedDemo(db), false);
});
