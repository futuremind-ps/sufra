import express from 'express';
import type { Response } from 'express';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { audit, notify, type Db, type Row } from './db.js';
import { hashPassword, requireAuth, signToken, verifyPassword, type AuthedRequest } from './auth.js';
import {
  applyStock, inventoryDeduction, isLowStock, lineUnitPrice, menuEngineering,
  normalizeArabic, orderAging, orderTotals, paymentsSummary, prepEstimate,
  recipeCost, splitEqual, stationRouting, stockValuation, tableAnalytics, toCsv,
  type DeductionLine, type Station, type Unit,
} from './domain.js';

const err = (res: Response, code: number, msg: string) => res.status(code).json({ error: msg });
const int = (v: unknown, d = 0): number => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : d; };
const num = (v: unknown, d = 0): number => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v.trim() : d);
const today = (): string => new Date().toISOString().slice(0, 10);

export function createApp(db: Db): express.Express {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  const auth = requireAuth(db);
  const R = (req: AuthedRequest): number => req.restaurantId!;

  // ---------------------------------------------------------- helpers
  function itemFull(rid: number, item: Row): Row {
    const variants = db.prepare('SELECT * FROM variants WHERE restaurant_id=? AND item_id=?').all(rid, item.id) as Row[];
    const groups = (db.prepare('SELECT * FROM modifier_groups WHERE restaurant_id=? AND item_id=?').all(rid, item.id) as Row[])
      .map((g) => ({ ...g, options: db.prepare('SELECT * FROM modifier_options WHERE restaurant_id=? AND group_id=?').all(rid, g.id) }));
    return { ...item, variants, modifierGroups: groups };
  }
  function recipeLines(rid: number, itemId: number): Row[] {
    return db.prepare(`SELECT rl.*, i.name AS ingredient_name, i.unit AS ingredient_unit, i.cost_per_unit_minor
      FROM recipe_lines rl JOIN ingredients i ON i.id=rl.ingredient_id
      WHERE rl.restaurant_id=? AND rl.item_id=?`).all(rid, itemId) as Row[];
  }
  function costingFor(rid: number, item: Row, targetPct: number) {
    const lines = recipeLines(rid, item.id).map((l) => ({
      qty: l.qty, unit: l.unit as Unit, wastePct: l.waste_pct,
      costPerUnitMinor: l.cost_per_unit_minor, ingredientUnit: l.ingredient_unit as Unit,
    }));
    return recipeCost(lines, item.price_minor, targetPct);
  }
  function orderFull(rid: number, order: Row): Row {
    const items = (db.prepare('SELECT * FROM order_items WHERE restaurant_id=? AND order_id=? ORDER BY id').all(rid, order.id) as Row[])
      .map((i): Row => ({ ...i, modifiers: JSON.parse(i.modifiers_json || '[]'), line_total_minor: i.unit_price_minor * i.qty }));
    const totals = orderTotals(items.map((i) => ({ unitPriceMinor: i.unit_price_minor, qty: i.qty })), {
      discountType: order.discount_type, discountValue: order.discount_value,
      servicePct: order.service_pct, taxPct: order.tax_pct,
      taxInclusive: !!order.tax_inclusive, deliveryFeeMinor: order.delivery_fee_minor,
    });
    const payments = db.prepare('SELECT * FROM payments WHERE restaurant_id=? AND order_id=? ORDER BY id').all(rid, order.id) as Row[];
    const summary = paymentsSummary(totals.totalMinor, payments.map((p) => ({ amountMinor: p.amount_minor })));
    const table = order.table_id
      ? db.prepare('SELECT number FROM dining_tables WHERE restaurant_id=? AND id=?').get(rid, order.table_id) as Row | undefined
      : undefined;
    const prep = prepEstimate(items.map((i) => ({ station: i.station as Station, prepMinutes: i.prep_minutes, qty: i.qty })));
    const aging = orderAging(new Date(order.created_at.replace(' ', 'T') + 'Z').getTime(), Date.now(), order.target_minutes);
    return { ...order, table_number: table?.number ?? null, items, totals, payments, summary, prep, aging };
  }
  function getOrder(rid: number, id: number): Row | undefined {
    return db.prepare('SELECT * FROM orders WHERE restaurant_id=? AND id=?').get(rid, id) as Row | undefined;
  }
  /** Resolve requested lines against the menu; returns snapshot rows or throws Arabic message. */
  function resolveLines(rid: number, raw: any[]): Row[] {
    if (!Array.isArray(raw) || raw.length === 0) throw new Error('أضف صنفًا واحدًا على الأقل');
    return raw.map((l) => {
      const item = db.prepare('SELECT * FROM menu_items WHERE restaurant_id=? AND id=? AND active=1').get(rid, int(l.itemId)) as Row | undefined;
      if (!item) throw new Error('صنف غير موجود في القائمة');
      let variantDelta = 0; let variantName = '';
      if (l.variantId) {
        const v = db.prepare('SELECT * FROM variants WHERE restaurant_id=? AND id=? AND item_id=?').get(rid, int(l.variantId), item.id) as Row | undefined;
        if (!v) throw new Error('حجم غير صالح');
        variantDelta = v.price_delta_minor; variantName = v.name;
      }
      const mods: { name: string; price_delta_minor: number }[] = [];
      for (const oid of (Array.isArray(l.modifierOptionIds) ? l.modifierOptionIds : [])) {
        const o = db.prepare(`SELECT mo.* FROM modifier_options mo JOIN modifier_groups mg ON mg.id=mo.group_id
          WHERE mo.restaurant_id=? AND mo.id=? AND mg.item_id=?`).get(rid, int(oid), item.id) as Row | undefined;
        if (!o) throw new Error('إضافة غير صالحة');
        mods.push({ name: o.name, price_delta_minor: o.price_delta_minor });
      }
      const qty = Math.min(99, Math.max(1, int(l.qty, 1)));
      return {
        item_id: item.id, name_snapshot: item.name, station: item.station, prep_minutes: item.prep_minutes,
        unit_price_minor: lineUnitPrice(item.price_minor, variantDelta, mods.map((m) => m.price_delta_minor)),
        qty, variant_name: variantName, modifiers_json: JSON.stringify(mods), notes: str(l.notes),
      };
    });
  }
  function insertOrder(rid: number, rest: Row, body: any, source: string, status: string): Row {
    const lines = resolveLines(rid, body.items);
    const count = (db.prepare('SELECT COUNT(*) AS c FROM orders WHERE restaurant_id=?').get(rid) as Row).c as number;
    const code = `S-${1001 + count}`;
    const channel = ['dine_in', 'takeaway', 'delivery'].includes(body.channel) ? body.channel : 'dine_in';
    let tableId: number | null = body.tableId ? int(body.tableId) : null;
    if (tableId) {
      const t = db.prepare('SELECT id FROM dining_tables WHERE restaurant_id=? AND id=?').get(rid, tableId);
      if (!t) throw new Error('طاولة غير موجودة');
    }
    if (channel !== 'dine_in') tableId = null;
    const info = db.prepare(`INSERT INTO orders (restaurant_id,code,channel,table_id,customer_name,phone,address,
      delivery_fee_minor,status,source,notes,tax_pct,service_pct,tax_inclusive,target_minutes)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(rid, code, channel, tableId,
      str(body.customerName), str(body.phone), str(body.address),
      channel === 'delivery' ? Math.max(0, int(body.deliveryFeeMinor)) : 0,
      status, source, str(body.notes), rest.tax_pct, rest.service_pct, rest.tax_inclusive, 25);
    const orderId = Number(info.lastInsertRowid);
    const ins = db.prepare(`INSERT INTO order_items (restaurant_id,order_id,item_id,name_snapshot,station,prep_minutes,
      unit_price_minor,qty,variant_name,modifiers_json,notes) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
    for (const l of lines) ins.run(rid, orderId, l.item_id, l.name_snapshot, l.station, l.prep_minutes, l.unit_price_minor, l.qty, l.variant_name, l.modifiers_json, l.notes);
    if (tableId && status !== 'pending_request') {
      db.prepare("UPDATE dining_tables SET status='occupied', party_size=CASE WHEN party_size=0 THEN ? ELSE party_size END, seated_at=COALESCE(seated_at,CURRENT_TIMESTAMP) WHERE restaurant_id=? AND id=?")
        .run(Math.max(1, int(body.partySize, 2)), rid, tableId);
    }
    return getOrder(rid, orderId)!;
  }

  // ---------------------------------------------------------- health + auth
  app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'sufra', version: '0.1.0' }));
  app.post('/api/auth/register', (req, res) => {
    const name = str(req.body?.name); const email = str(req.body?.email).toLowerCase();
    const password = String(req.body?.password ?? '');
    const restaurantName = str(req.body?.restaurantName) || name;
    const slug = str(req.body?.slug).toLowerCase().replace(/[^a-z0-9-]/g, '-');
    if (!name || !email.includes('@') || password.length < 6) return err(res, 400, 'أدخل الاسم وبريدًا صحيحًا وكلمة مرور من 6 أحرف على الأقل');
    if (!slug) return err(res, 400, 'أدخل رابطًا (slug) للمطعم بالأحرف اللاتينية');
    if (db.prepare('SELECT id FROM users WHERE email=?').get(email)) return err(res, 409, 'البريد مسجّل مسبقًا');
    if (db.prepare('SELECT id FROM restaurants WHERE slug=?').get(slug)) return err(res, 409, 'رابط المطعم مستخدم مسبقًا');
    const u = db.prepare('INSERT INTO users (name,email,password_hash) VALUES (?,?,?)').run(name, email, hashPassword(password));
    const r = db.prepare('INSERT INTO restaurants (owner_user_id,name,slug,city) VALUES (?,?,?,?)')
      .run(Number(u.lastInsertRowid), restaurantName, slug, str(req.body?.city));
    const rid = Number(r.lastInsertRowid);
    db.prepare('INSERT INTO zones (restaurant_id,name) VALUES (?,?)').run(rid, 'الصالة الرئيسية');
    audit(db, rid, 'register', email);
    res.status(201).json({ token: signToken(Number(u.lastInsertRowid)), user: { name, email } });
  });
  app.post('/api/auth/login', (req, res) => {
    const email = str(req.body?.email).toLowerCase();
    const user = db.prepare('SELECT * FROM users WHERE email=?').get(email) as Row | undefined;
    if (!user || !verifyPassword(String(req.body?.password ?? ''), user.password_hash)) return err(res, 401, 'بيانات الدخول غير صحيحة');
    res.json({ token: signToken(user.id), user: { name: user.name, email: user.email } });
  });
  app.post('/api/auth/logout', auth, (_req, res) => res.json({ ok: true }));
  app.get('/api/me', auth, (req: AuthedRequest, res) => {
    res.json({ user: { name: req.userName }, restaurant: req.restaurant });
  });

  // ---------------------------------------------------------- settings + QR
  app.put('/api/settings', auth, (req: AuthedRequest, res) => {
    const b = req.body ?? {};
    db.prepare(`UPDATE restaurants SET name=?, city=?, currency=?, tax_pct=?, service_pct=?,
      target_food_cost_pct=?, tax_inclusive=? WHERE id=?`).run(
      str(b.name, req.restaurant!.name), str(b.city), str(b.currency, 'ILS'),
      Math.min(100, Math.max(0, num(b.taxPct))), Math.min(100, Math.max(0, num(b.servicePct))),
      Math.min(99, Math.max(1, num(b.targetFoodCostPct, 30))), b.taxInclusive ? 1 : 0, R(req));
    audit(db, R(req), 'settings.update');
    res.json({ restaurant: db.prepare('SELECT * FROM restaurants WHERE id=?').get(R(req)) });
  });
  app.get('/api/settings/qr', auth, async (req: AuthedRequest, res) => {
    const url = `${req.protocol}://${req.get('host')}/menu/${req.restaurant!.slug}`;
    res.json({ url, qrDataUrl: await QRCode.toDataURL(url, { width: 320, margin: 2 }) });
  });

  // ---------------------------------------------------------- menu
  app.get('/api/categories', auth, (req: AuthedRequest, res) => {
    res.json({ categories: db.prepare('SELECT * FROM categories WHERE restaurant_id=? ORDER BY sort,id').all(R(req)) });
  });
  app.post('/api/categories', auth, (req: AuthedRequest, res) => {
    const name = str(req.body?.name); if (!name) return err(res, 400, 'اسم التصنيف مطلوب');
    const info = db.prepare('INSERT INTO categories (restaurant_id,name,sort) VALUES (?,?,?)').run(R(req), name, int(req.body?.sort));
    audit(db, R(req), 'category.create', name);
    res.status(201).json({ category: db.prepare('SELECT * FROM categories WHERE id=?').get(Number(info.lastInsertRowid)) });
  });
  app.put('/api/categories/:id', auth, (req: AuthedRequest, res) => {
    const name = str(req.body?.name); if (!name) return err(res, 400, 'اسم التصنيف مطلوب');
    db.prepare('UPDATE categories SET name=?, sort=? WHERE restaurant_id=? AND id=?').run(name, int(req.body?.sort), R(req), int(req.params.id));
    res.json({ ok: true });
  });
  app.delete('/api/categories/:id', auth, (req: AuthedRequest, res) => {
    db.prepare('UPDATE menu_items SET category_id=NULL WHERE restaurant_id=? AND category_id=?').run(R(req), int(req.params.id));
    db.prepare('DELETE FROM categories WHERE restaurant_id=? AND id=?').run(R(req), int(req.params.id));
    res.json({ ok: true });
  });
  app.get('/api/items', auth, (req: AuthedRequest, res) => {
    const q = normalizeArabic(str(req.query.q as string));
    let items = db.prepare('SELECT * FROM menu_items WHERE restaurant_id=? ORDER BY category_id,id').all(R(req)) as Row[];
    if (q) items = items.filter((i) => i.name_norm.includes(q));
    res.json({ items: items.map((i) => itemFull(R(req), i)) });
  });
  function saveItemChildren(rid: number, itemId: number, body: any): void {
    db.prepare('DELETE FROM modifier_options WHERE restaurant_id=? AND group_id IN (SELECT id FROM modifier_groups WHERE item_id=?)').run(rid, itemId);
    db.prepare('DELETE FROM modifier_groups WHERE restaurant_id=? AND item_id=?').run(rid, itemId);
    db.prepare('DELETE FROM variants WHERE restaurant_id=? AND item_id=?').run(rid, itemId);
    for (const v of (Array.isArray(body.variants) ? body.variants : [])) {
      if (str(v.name)) db.prepare('INSERT INTO variants (restaurant_id,item_id,name,price_delta_minor) VALUES (?,?,?,?)')
        .run(rid, itemId, str(v.name), int(v.priceDeltaMinor));
    }
    for (const g of (Array.isArray(body.modifierGroups) ? body.modifierGroups : [])) {
      if (!str(g.name)) continue;
      const gi = db.prepare('INSERT INTO modifier_groups (restaurant_id,item_id,name,required,max_select) VALUES (?,?,?,?,?)')
        .run(rid, itemId, str(g.name), g.required ? 1 : 0, Math.max(1, int(g.maxSelect, 1)));
      for (const o of (Array.isArray(g.options) ? g.options : [])) {
        if (str(o.name)) db.prepare('INSERT INTO modifier_options (restaurant_id,group_id,name,price_delta_minor) VALUES (?,?,?,?)')
          .run(rid, Number(gi.lastInsertRowid), str(o.name), int(o.priceDeltaMinor));
      }
    }
  }
  app.post('/api/items', auth, (req: AuthedRequest, res) => {
    const b = req.body ?? {}; const name = str(b.name);
    if (!name) return err(res, 400, 'اسم الصنف مطلوب');
    const info = db.prepare(`INSERT INTO menu_items (restaurant_id,category_id,name,name_norm,description,price_minor,station,prep_minutes,active)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(R(req), b.categoryId ? int(b.categoryId) : null, name, normalizeArabic(name),
      str(b.description), Math.max(0, int(b.priceMinor)), str(b.station, 'grill'), Math.max(0, int(b.prepMinutes, 10)), b.active === false ? 0 : 1);
    const id = Number(info.lastInsertRowid);
    saveItemChildren(R(req), id, b);
    audit(db, R(req), 'item.create', name);
    res.status(201).json({ item: itemFull(R(req), db.prepare('SELECT * FROM menu_items WHERE id=?').get(id) as Row) });
  });
  app.put('/api/items/:id', auth, (req: AuthedRequest, res) => {
    const b = req.body ?? {}; const id = int(req.params.id);
    const existing = db.prepare('SELECT * FROM menu_items WHERE restaurant_id=? AND id=?').get(R(req), id) as Row | undefined;
    if (!existing) return err(res, 404, 'الصنف غير موجود');
    const name = str(b.name, existing.name);
    db.prepare(`UPDATE menu_items SET category_id=?, name=?, name_norm=?, description=?, price_minor=?, station=?, prep_minutes=?, active=?
      WHERE restaurant_id=? AND id=?`).run(b.categoryId ? int(b.categoryId) : null, name, normalizeArabic(name),
      str(b.description), Math.max(0, int(b.priceMinor)), str(b.station, 'grill'), Math.max(0, int(b.prepMinutes, 10)),
      b.active === false ? 0 : 1, R(req), id);
    if (b.variants !== undefined || b.modifierGroups !== undefined) saveItemChildren(R(req), id, b);
    audit(db, R(req), 'item.update', name);
    res.json({ item: itemFull(R(req), db.prepare('SELECT * FROM menu_items WHERE id=?').get(id) as Row) });
  });
  app.delete('/api/items/:id', auth, (req: AuthedRequest, res) => {
    const id = int(req.params.id);
    saveItemChildren(R(req), id, {});
    db.prepare('DELETE FROM recipe_lines WHERE restaurant_id=? AND item_id=?').run(R(req), id);
    db.prepare('DELETE FROM menu_items WHERE restaurant_id=? AND id=?').run(R(req), id);
    audit(db, R(req), 'item.delete', String(id));
    res.json({ ok: true });
  });

  // ---------------------------------------------------------- recipes + costing
  app.get('/api/items/:id/recipe', auth, (req: AuthedRequest, res) => {
    const item = db.prepare('SELECT * FROM menu_items WHERE restaurant_id=? AND id=?').get(R(req), int(req.params.id)) as Row | undefined;
    if (!item) return err(res, 404, 'الصنف غير موجود');
    res.json({ item, lines: recipeLines(R(req), item.id), costing: costingFor(R(req), item, req.restaurant!.target_food_cost_pct) });
  });
  app.put('/api/items/:id/recipe', auth, (req: AuthedRequest, res) => {
    const item = db.prepare('SELECT * FROM menu_items WHERE restaurant_id=? AND id=?').get(R(req), int(req.params.id)) as Row | undefined;
    if (!item) return err(res, 404, 'الصنف غير موجود');
    const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM recipe_lines WHERE restaurant_id=? AND item_id=?').run(R(req), item.id);
      for (const l of lines) {
        const ing = db.prepare('SELECT id FROM ingredients WHERE restaurant_id=? AND id=?').get(R(req), int(l.ingredientId));
        if (!ing) throw new Error('مكوّن غير موجود');
        db.prepare('INSERT INTO recipe_lines (restaurant_id,item_id,ingredient_id,qty,unit,waste_pct) VALUES (?,?,?,?,?,?)')
          .run(R(req), item.id, int(l.ingredientId), Math.max(0, num(l.qty)), str(l.unit, 'g'), Math.min(100, Math.max(0, num(l.wastePct))));
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); return err(res, 400, e instanceof Error ? e.message : 'خطأ'); }
    audit(db, R(req), 'recipe.update', item.name);
    res.json({ lines: recipeLines(R(req), item.id), costing: costingFor(R(req), item, req.restaurant!.target_food_cost_pct) });
  });
  app.get('/api/costing', auth, (req: AuthedRequest, res) => {
    const items = db.prepare('SELECT * FROM menu_items WHERE restaurant_id=? ORDER BY id').all(R(req)) as Row[];
    res.json({
      targetFoodCostPct: req.restaurant!.target_food_cost_pct,
      rows: items.map((i) => ({ item: i, costing: costingFor(R(req), i, req.restaurant!.target_food_cost_pct) })),
    });
  });

  // ---------------------------------------------------------- stock
  app.get('/api/ingredients', auth, (req: AuthedRequest, res) => {
    const rows = (db.prepare('SELECT * FROM ingredients WHERE restaurant_id=? ORDER BY name').all(R(req)) as Row[])
      .map((i): Row => ({ ...i, low: isLowStock(i.stock_qty, i.low_threshold), value_minor: Math.round(Math.max(0, i.stock_qty) * i.cost_per_unit_minor) }));
    res.json({ ingredients: rows, lowStock: rows.filter((i) => i.low), valuationMinor: stockValuation(rows.map((i) => ({ stockQty: i.stock_qty, costPerUnitMinor: i.cost_per_unit_minor }))) });
  });
  app.post('/api/ingredients', auth, (req: AuthedRequest, res) => {
    const b = req.body ?? {}; const name = str(b.name);
    if (!name) return err(res, 400, 'اسم المكوّن مطلوب');
    const info = db.prepare(`INSERT INTO ingredients (restaurant_id,name,name_norm,unit,cost_per_unit_minor,stock_qty,low_threshold)
      VALUES (?,?,?,?,?,?,?)`).run(R(req), name, normalizeArabic(name), str(b.unit, 'kg'),
      Math.max(0, int(b.costPerUnitMinor)), num(b.stockQty), Math.max(0, num(b.lowThreshold)));
    const id = Number(info.lastInsertRowid);
    if (num(b.stockQty) !== 0) db.prepare('INSERT INTO stock_movements (restaurant_id,ingredient_id,type,qty_delta,note) VALUES (?,?,?,?,?)')
      .run(R(req), id, 'purchase', num(b.stockQty), 'رصيد افتتاحي');
    audit(db, R(req), 'ingredient.create', name);
    res.status(201).json({ ingredient: db.prepare('SELECT * FROM ingredients WHERE id=?').get(id) });
  });
  app.put('/api/ingredients/:id', auth, (req: AuthedRequest, res) => {
    const b = req.body ?? {};
    db.prepare(`UPDATE ingredients SET name=?, name_norm=?, unit=?, cost_per_unit_minor=?, low_threshold=?
      WHERE restaurant_id=? AND id=?`).run(str(b.name), normalizeArabic(str(b.name)), str(b.unit, 'kg'),
      Math.max(0, int(b.costPerUnitMinor)), Math.max(0, num(b.lowThreshold)), R(req), int(req.params.id));
    res.json({ ok: true });
  });
  app.delete('/api/ingredients/:id', auth, (req: AuthedRequest, res) => {
    db.prepare('DELETE FROM recipe_lines WHERE restaurant_id=? AND ingredient_id=?').run(R(req), int(req.params.id));
    db.prepare('DELETE FROM stock_movements WHERE restaurant_id=? AND ingredient_id=?').run(R(req), int(req.params.id));
    db.prepare('DELETE FROM ingredients WHERE restaurant_id=? AND id=?').run(R(req), int(req.params.id));
    res.json({ ok: true });
  });
  app.post('/api/ingredients/:id/movement', auth, (req: AuthedRequest, res) => {
    const ing = db.prepare('SELECT * FROM ingredients WHERE restaurant_id=? AND id=?').get(R(req), int(req.params.id)) as Row | undefined;
    if (!ing) return err(res, 404, 'المكوّن غير موجود');
    const type = ['purchase', 'waste', 'adjustment'].includes(req.body?.type) ? req.body.type : 'adjustment';
    let delta = num(req.body?.qty);
    if (type === 'waste') delta = -Math.abs(delta);
    if (type === 'purchase') delta = Math.abs(delta);
    const { newQty, negative } = applyStock(ing.stock_qty, delta);
    db.prepare('UPDATE ingredients SET stock_qty=? WHERE restaurant_id=? AND id=?').run(newQty, R(req), ing.id);
    db.prepare('INSERT INTO stock_movements (restaurant_id,ingredient_id,type,qty_delta,note) VALUES (?,?,?,?,?)')
      .run(R(req), ing.id, type, delta, str(req.body?.note));
    audit(db, R(req), 'stock.movement', `${ing.name} ${delta}`);
    if (isLowStock(newQty, ing.low_threshold)) notify(db, R(req), '', `تنبيه مخزون: ${ing.name} وصل إلى ${newQty} ${ing.unit}`);
    res.json({ ingredient: db.prepare('SELECT * FROM ingredients WHERE id=?').get(ing.id), negative });
  });
  app.get('/api/stock/movements', auth, (req: AuthedRequest, res) => {
    res.json({
      movements: db.prepare(`SELECT sm.*, i.name AS ingredient_name, i.unit FROM stock_movements sm
        JOIN ingredients i ON i.id=sm.ingredient_id WHERE sm.restaurant_id=? ORDER BY sm.id DESC LIMIT 200`).all(R(req)),
    });
  });

  // ---------------------------------------------------------- floor
  app.get('/api/zones', auth, (req: AuthedRequest, res) => {
    res.json({ zones: db.prepare('SELECT * FROM zones WHERE restaurant_id=? ORDER BY id').all(R(req)) });
  });
  app.post('/api/zones', auth, (req: AuthedRequest, res) => {
    const name = str(req.body?.name); if (!name) return err(res, 400, 'اسم المنطقة مطلوب');
    const info = db.prepare('INSERT INTO zones (restaurant_id,name) VALUES (?,?)').run(R(req), name);
    res.status(201).json({ zone: db.prepare('SELECT * FROM zones WHERE id=?').get(Number(info.lastInsertRowid)) });
  });
  app.delete('/api/zones/:id', auth, (req: AuthedRequest, res) => {
    db.prepare('UPDATE dining_tables SET zone_id=NULL WHERE restaurant_id=? AND zone_id=?').run(R(req), int(req.params.id));
    db.prepare('DELETE FROM zones WHERE restaurant_id=? AND id=?').run(R(req), int(req.params.id));
    res.json({ ok: true });
  });
  app.get('/api/tables', auth, (req: AuthedRequest, res) => {
    res.json({
      tables: db.prepare(`SELECT t.*, z.name AS zone_name FROM dining_tables t LEFT JOIN zones z ON z.id=t.zone_id
        WHERE t.restaurant_id=? ORDER BY t.number`).all(R(req)),
    });
  });
  app.post('/api/tables', auth, (req: AuthedRequest, res) => {
    const number = str(req.body?.number); if (!number) return err(res, 400, 'رقم الطاولة مطلوب');
    const info = db.prepare('INSERT INTO dining_tables (restaurant_id,zone_id,number,seats) VALUES (?,?,?,?)')
      .run(R(req), req.body?.zoneId ? int(req.body.zoneId) : null, number, Math.max(1, int(req.body?.seats, 4)));
    res.status(201).json({ table: db.prepare('SELECT * FROM dining_tables WHERE id=?').get(Number(info.lastInsertRowid)) });
  });
  app.put('/api/tables/:id', auth, (req: AuthedRequest, res) => {
    const b = req.body ?? {};
    db.prepare('UPDATE dining_tables SET number=?, seats=?, zone_id=? WHERE restaurant_id=? AND id=?')
      .run(str(b.number), Math.max(1, int(b.seats, 4)), b.zoneId ? int(b.zoneId) : null, R(req), int(req.params.id));
    res.json({ ok: true });
  });
  app.delete('/api/tables/:id', auth, (req: AuthedRequest, res) => {
    db.prepare('DELETE FROM dining_tables WHERE restaurant_id=? AND id=?').run(R(req), int(req.params.id));
    res.json({ ok: true });
  });
  app.post('/api/tables/:id/seat', auth, (req: AuthedRequest, res) => {
    db.prepare("UPDATE dining_tables SET status='occupied', party_size=?, seated_at=CURRENT_TIMESTAMP WHERE restaurant_id=? AND id=?")
      .run(Math.max(1, int(req.body?.partySize, 2)), R(req), int(req.params.id));
    audit(db, R(req), 'table.seat', String(req.params.id));
    res.json({ ok: true });
  });
  app.post('/api/tables/:id/free', auth, (req: AuthedRequest, res) => {
    db.prepare("UPDATE dining_tables SET status='free', party_size=0, seated_at=NULL WHERE restaurant_id=? AND id=?")
      .run(R(req), int(req.params.id));
    res.json({ ok: true });
  });
  app.post('/api/tables/:id/status', auth, (req: AuthedRequest, res) => {
    const status = ['free', 'occupied', 'reserved', 'cleaning'].includes(req.body?.status) ? req.body.status : 'free';
    db.prepare('UPDATE dining_tables SET status=? WHERE restaurant_id=? AND id=?').run(status, R(req), int(req.params.id));
    res.json({ ok: true });
  });

  // ---------------------------------------------------------- orders
  app.get('/api/orders', auth, (req: AuthedRequest, res) => {
    let sql = 'SELECT * FROM orders WHERE restaurant_id=?'; const args: unknown[] = [R(req)];
    if (req.query.status) { sql += ' AND status=?'; args.push(String(req.query.status)); }
    if (req.query.channel) { sql += ' AND channel=?'; args.push(String(req.query.channel)); }
    if (req.query.date) { sql += ' AND date(created_at)=?'; args.push(String(req.query.date)); }
    sql += ' ORDER BY id DESC LIMIT 300';
    const rows = db.prepare(sql).all(...(args as never[])) as Row[];
    res.json({ orders: rows.map((o) => orderFull(R(req), o)) });
  });
  app.post('/api/orders', auth, (req: AuthedRequest, res) => {
    try {
      const order = insertOrder(R(req), req.restaurant!, req.body ?? {}, 'pos', 'new');
      audit(db, R(req), 'order.create', order.code);
      notify(db, R(req), '', `طلب جديد ${order.code} (${order.channel})`);
      res.status(201).json({ order: orderFull(R(req), order) });
    } catch (e) { err(res, 400, e instanceof Error ? e.message : 'خطأ'); }
  });
  app.get('/api/orders/:id', auth, (req: AuthedRequest, res) => {
    const order = getOrder(R(req), int(req.params.id));
    if (!order) return err(res, 404, 'الطلب غير موجود');
    res.json({ order: orderFull(R(req), order) });
  });
  app.post('/api/orders/:id/items', auth, (req: AuthedRequest, res) => {
    const order = getOrder(R(req), int(req.params.id));
    if (!order) return err(res, 404, 'الطلب غير موجود');
    if (['completed', 'cancelled'].includes(order.status)) return err(res, 400, 'الطلب مغلق');
    try {
      const lines = resolveLines(R(req), req.body?.items);
      const ins = db.prepare(`INSERT INTO order_items (restaurant_id,order_id,item_id,name_snapshot,station,prep_minutes,
        unit_price_minor,qty,variant_name,modifiers_json,notes) VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
      for (const l of lines) ins.run(R(req), order.id, l.item_id, l.name_snapshot, l.station, l.prep_minutes, l.unit_price_minor, l.qty, l.variant_name, l.modifiers_json, l.notes);
      res.json({ order: orderFull(R(req), getOrder(R(req), order.id)!) });
    } catch (e) { err(res, 400, e instanceof Error ? e.message : 'خطأ'); }
  });
  app.delete('/api/orders/:id/items/:itemId', auth, (req: AuthedRequest, res) => {
    const order = getOrder(R(req), int(req.params.id));
    if (!order || ['completed', 'cancelled'].includes(order.status)) return err(res, 400, 'لا يمكن التعديل');
    db.prepare('DELETE FROM order_items WHERE restaurant_id=? AND order_id=? AND id=?').run(R(req), order.id, int(req.params.itemId));
    res.json({ order: orderFull(R(req), getOrder(R(req), order.id)!) });
  });
  app.put('/api/orders/:id/discount', auth, (req: AuthedRequest, res) => {
    const order = getOrder(R(req), int(req.params.id));
    if (!order || ['completed', 'cancelled'].includes(order.status)) return err(res, 400, 'لا يمكن التعديل');
    const type = ['none', 'percent', 'fixed'].includes(req.body?.discountType) ? req.body.discountType : 'none';
    db.prepare('UPDATE orders SET discount_type=?, discount_value=? WHERE restaurant_id=? AND id=?')
      .run(type, Math.max(0, num(req.body?.discountValue)), R(req), order.id);
    audit(db, R(req), 'order.discount', `${order.code} ${type} ${req.body?.discountValue}`);
    res.json({ order: orderFull(R(req), getOrder(R(req), order.id)!) });
  });
  const TRANSITIONS: Record<string, string[]> = {
    pending_request: ['new', 'cancelled'], new: ['preparing', 'cancelled'],
    preparing: ['ready', 'cancelled'], ready: ['served'], served: [], completed: [], cancelled: [],
  };
  app.post('/api/orders/:id/status', auth, (req: AuthedRequest, res) => {
    const order = getOrder(R(req), int(req.params.id));
    if (!order) return err(res, 404, 'الطلب غير موجود');
    const next = str(req.body?.status);
    if (!(TRANSITIONS[order.status] ?? []).includes(next)) return err(res, 400, `انتقال غير مسموح: ${order.status} ← ${next}`);
    db.prepare('UPDATE orders SET status=? WHERE restaurant_id=? AND id=?').run(next, R(req), order.id);
    if (next === 'cancelled' && order.table_id) {
      const open = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE restaurant_id=? AND table_id=? AND status NOT IN ('completed','cancelled')").get(R(req), order.table_id) as Row;
      if (!open.c) db.prepare("UPDATE dining_tables SET status='free', party_size=0, seated_at=NULL WHERE restaurant_id=? AND id=?").run(R(req), order.table_id);
    }
    audit(db, R(req), 'order.status', `${order.code} → ${next}`);
    res.json({ order: orderFull(R(req), getOrder(R(req), order.id)!) });
  });
  app.post('/api/orders/:id/accept', auth, (req: AuthedRequest, res) => {
    const order = getOrder(R(req), int(req.params.id));
    if (!order || order.status !== 'pending_request') return err(res, 400, 'لا يوجد طلب معلّق للقبول');
    db.prepare("UPDATE orders SET status='new' WHERE restaurant_id=? AND id=?").run(R(req), order.id);
    if (order.table_id) db.prepare("UPDATE dining_tables SET status='occupied', seated_at=COALESCE(seated_at,CURRENT_TIMESTAMP) WHERE restaurant_id=? AND id=?").run(R(req), order.table_id);
    audit(db, R(req), 'order.accept', order.code);
    notify(db, R(req), order.phone, `تم قبول طلبك ${order.code} وهو قيد التحضير`);
    res.json({ order: orderFull(R(req), getOrder(R(req), order.id)!) });
  });
  app.post('/api/orders/:id/payments', auth, (req: AuthedRequest, res) => {
    const order = getOrder(R(req), int(req.params.id));
    if (!order || ['completed', 'cancelled'].includes(order.status)) return err(res, 400, 'الطلب مغلق');
    const amount = int(req.body?.amountMinor);
    if (amount <= 0) return err(res, 400, 'المبلغ يجب أن يكون أكبر من صفر');
    const method = req.body?.method === 'card' ? 'card' : 'cash';
    db.prepare('INSERT INTO payments (restaurant_id,order_id,method,amount_minor) VALUES (?,?,?,?)').run(R(req), order.id, method, amount);
    audit(db, R(req), 'order.payment', `${order.code} ${method} ${amount}`);
    res.status(201).json({ order: orderFull(R(req), getOrder(R(req), order.id)!) });
  });
  app.get('/api/orders/:id/split', auth, (req: AuthedRequest, res) => {
    const order = getOrder(R(req), int(req.params.id));
    if (!order) return err(res, 404, 'الطلب غير موجود');
    const full = orderFull(R(req), order);
    const people = Math.max(1, int(req.query.people as string, 2));
    res.json({ totalMinor: full.totals.totalMinor, people, shares: splitEqual(full.totals.totalMinor, people) });
  });
  app.post('/api/orders/:id/close', auth, (req: AuthedRequest, res) => {
    const order = getOrder(R(req), int(req.params.id));
    if (!order) return err(res, 404, 'الطلب غير موجود');
    if (['completed', 'cancelled', 'pending_request'].includes(order.status)) return err(res, 400, 'لا يمكن إغلاق هذا الطلب');
    const full = orderFull(R(req), order);
    if (!full.summary.settled) return err(res, 400, `المبلغ غير مكتمل — المتبقي ${full.summary.remainingMinor}`);
    // Inventory deduction from recipes (never blocks closing; negatives flagged).
    const recipes = new Map<number, DeductionLine[]>();
    for (const l of full.items as Row[]) {
      if (l.item_id && !recipes.has(l.item_id)) {
        recipes.set(l.item_id, recipeLines(R(req), l.item_id).map((r) => ({
          ingredientId: r.ingredient_id, qty: r.qty, unit: r.unit as Unit,
          wastePct: r.waste_pct, ingredientUnit: r.ingredient_unit as Unit,
        })));
      }
    }
    const deductions = inventoryDeduction(
      (full.items as Row[]).filter((i) => i.item_id).map((i) => ({ itemId: i.item_id, qty: i.qty })), recipes);
    const warnings: string[] = [];
    db.exec('BEGIN');
    try {
      for (const d of deductions) {
        const ing = db.prepare('SELECT * FROM ingredients WHERE restaurant_id=? AND id=?').get(R(req), d.ingredientId) as Row;
        const { newQty, negative } = applyStock(ing.stock_qty, -d.qty);
        db.prepare('UPDATE ingredients SET stock_qty=? WHERE restaurant_id=? AND id=?').run(newQty, R(req), ing.id);
        db.prepare('INSERT INTO stock_movements (restaurant_id,ingredient_id,type,qty_delta,note,order_id) VALUES (?,?,?,?,?,?)')
          .run(R(req), ing.id, 'order_deduction', -d.qty, `خصم طلب ${order.code}`, order.id);
        if (negative) warnings.push(`مخزون سالب: ${ing.name} (${newQty} ${ing.unit})`);
        else if (isLowStock(newQty, ing.low_threshold)) warnings.push(`مخزون منخفض: ${ing.name} (${newQty} ${ing.unit})`);
      }
      db.prepare("UPDATE orders SET status='completed', completed_at=CURRENT_TIMESTAMP WHERE restaurant_id=? AND id=?").run(R(req), order.id);
      if (order.table_id) {
        const open = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE restaurant_id=? AND table_id=? AND status NOT IN ('completed','cancelled')").get(R(req), order.table_id) as Row;
        if (!open.c) db.prepare("UPDATE dining_tables SET status='cleaning', party_size=0, seated_at=NULL WHERE restaurant_id=? AND id=?").run(R(req), order.table_id);
      }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    audit(db, R(req), 'order.close', `${order.code} total=${full.totals.totalMinor}`);
    for (const w of warnings) notify(db, R(req), '', w);
    res.json({ order: orderFull(R(req), getOrder(R(req), order.id)!), warnings });
  });

  // ---------------------------------------------------------- kitchen KDS
  app.get('/api/kitchen', auth, (req: AuthedRequest, res) => {
    const station = str(req.query.station as string);
    const rows = db.prepare(`SELECT * FROM orders WHERE restaurant_id=? AND status IN ('new','preparing','ready')
      ORDER BY created_at ASC`).all(R(req)) as Row[];
    let tickets = rows.map((o) => {
      const full = orderFull(R(req), o);
      return { ...full, byStation: stationRouting(full.items as (Row & { station: Station })[]) };
    });
    if (station) tickets = tickets.filter((t) => (t.byStation[station] ?? []).length > 0);
    res.json({ tickets, pendingRequests: (db.prepare("SELECT COUNT(*) AS c FROM orders WHERE restaurant_id=? AND status='pending_request'").get(R(req)) as Row).c });
  });

  // ---------------------------------------------------------- dashboard + reports
  function completedOn(rid: number, date: string): Row[] {
    return db.prepare("SELECT * FROM orders WHERE restaurant_id=? AND status='completed' AND date(completed_at)=? ORDER BY id")
      .all(rid, date) as Row[];
  }
  function zReport(rid: number, date: string) {
    const orders = completedOn(rid, date).map((o) => orderFull(rid, o));
    const byChannel: Record<string, { orders: number; totalMinor: number }> = {};
    const byPayment: Record<string, number> = { cash: 0, card: 0 };
    const byCategory: Record<string, number> = {};
    let gross = 0, discounts = 0, tax = 0, service = 0, delivery = 0;
    for (const o of orders) {
      gross += o.totals.subtotalMinor; discounts += o.totals.discountMinor;
      tax += o.totals.taxMinor; service += o.totals.serviceMinor; delivery += o.totals.deliveryFeeMinor;
      (byChannel[o.channel] ??= { orders: 0, totalMinor: 0 }).orders++;
      byChannel[o.channel].totalMinor += o.totals.totalMinor;
      for (const p of o.payments as Row[]) byPayment[p.method] = (byPayment[p.method] ?? 0) + p.amount_minor;
      for (const i of o.items as Row[]) {
        const cat = i.item_id
          ? (db.prepare(`SELECT c.name FROM menu_items m LEFT JOIN categories c ON c.id=m.category_id
              WHERE m.restaurant_id=? AND m.id=?`).get(rid, i.item_id) as Row | undefined)?.name ?? 'بدون تصنيف'
          : 'بدون تصنيف';
        byCategory[cat] = (byCategory[cat] ?? 0) + i.line_total_minor;
      }
    }
    const totalMinor = orders.reduce((a, o) => a + o.totals.totalMinor, 0);
    return {
      date, orderCount: orders.length, grossMinor: gross, discountsMinor: discounts,
      taxMinor: tax, serviceMinor: service, deliveryMinor: delivery, totalMinor,
      avgTicketMinor: orders.length ? Math.round(totalMinor / orders.length) : 0,
      byChannel, byPayment, byCategory,
    };
  }
  app.get('/api/dashboard', auth, (req: AuthedRequest, res) => {
    const rid = R(req); const date = today();
    const z = zReport(rid, date);
    const topItems = db.prepare(`SELECT oi.name_snapshot AS name, SUM(oi.qty) AS units, SUM(oi.qty*oi.unit_price_minor) AS revenue_minor
      FROM order_items oi JOIN orders o ON o.id=oi.order_id
      WHERE oi.restaurant_id=? AND o.status='completed' AND date(o.completed_at)>=date('now','-7 days')
      GROUP BY oi.name_snapshot ORDER BY units DESC LIMIT 5`).all(rid);
    const items = db.prepare('SELECT * FROM menu_items WHERE restaurant_id=? AND active=1').all(rid) as Row[];
    const costed = items.map((i) => costingFor(rid, i, req.restaurant!.target_food_cost_pct));
    const avgFoodCostPct = costed.length ? Math.round((costed.reduce((a, c) => a + c.foodCostPct, 0) / costed.length) * 100) / 100 : 0;
    const tables = db.prepare('SELECT status, COUNT(*) AS c FROM dining_tables WHERE restaurant_id=? GROUP BY status').all(rid) as Row[];
    const totalTables = tables.reduce((a, t) => a + t.c, 0);
    const occupied = tables.find((t) => t.status === 'occupied')?.c ?? 0;
    const low = (db.prepare('SELECT * FROM ingredients WHERE restaurant_id=?').all(rid) as Row[])
      .filter((i) => isLowStock(i.stock_qty, i.low_threshold));
    const eng = engineering(rid, req.restaurant!.target_food_cost_pct);
    res.json({
      date, salesMinor: z.totalMinor, orders: z.orderCount, avgTicketMinor: z.avgTicketMinor,
      topItems, avgFoodCostPct, targetFoodCostPct: req.restaurant!.target_food_cost_pct,
      kitchenQueue: (db.prepare("SELECT COUNT(*) AS c FROM orders WHERE restaurant_id=? AND status IN ('new','preparing','ready')").get(rid) as Row).c,
      pendingRequests: (db.prepare("SELECT COUNT(*) AS c FROM orders WHERE restaurant_id=? AND status='pending_request'").get(rid) as Row).c,
      tables: { total: totalTables, occupied, occupancyPct: totalTables ? Math.round((occupied / totalTables) * 100) : 0 },
      lowStock: low, menuEngineering: eng.counts,
    });
  });
  function engineering(rid: number, targetPct: number) {
    const sold = db.prepare(`SELECT oi.item_id, SUM(oi.qty) AS units FROM order_items oi JOIN orders o ON o.id=oi.order_id
      WHERE oi.restaurant_id=? AND o.status='completed' AND oi.item_id IS NOT NULL GROUP BY oi.item_id`).all(rid) as Row[];
    const soldMap = new Map(sold.map((s) => [s.item_id, s.units]));
    const items = db.prepare('SELECT * FROM menu_items WHERE restaurant_id=? AND active=1').all(rid) as Row[];
    return menuEngineering(items.map((i) => ({
      id: i.id, name: i.name, unitsSold: soldMap.get(i.id) ?? 0,
      priceMinor: i.price_minor, portionCostMinor: costingFor(rid, i, targetPct).portionCostMinor,
    })));
  }
  app.get('/api/reports/z', auth, (req: AuthedRequest, res) => {
    res.json({ z: zReport(R(req), str(req.query.date as string) || today()) });
  });
  app.get('/api/reports/menu-engineering', auth, (req: AuthedRequest, res) => {
    res.json(engineering(R(req), req.restaurant!.target_food_cost_pct));
  });
  app.get('/api/reports/tables', auth, (req: AuthedRequest, res) => {
    const rows = db.prepare(`SELECT o.*, t.number AS table_number, t.seats, COALESCE(z.name,'—') AS zone
      FROM orders o JOIN dining_tables t ON t.id=o.table_id LEFT JOIN zones z ON z.id=t.zone_id
      WHERE o.restaurant_id=? AND o.status='completed' AND o.channel='dine_in'`).all(R(req)) as Row[];
    const sessions = rows.map((o) => {
      const full = orderFull(R(req), o);
      const seated = new Date(o.created_at.replace(' ', 'T') + 'Z').getTime();
      const freed = new Date((o.completed_at ?? o.created_at).replace(' ', 'T') + 'Z').getTime();
      return {
        tableId: o.table_id, tableNumber: o.table_number, zone: o.zone, seats: o.seats,
        partySize: Math.min(o.seats, 4), seatedAtMs: seated, freedAtMs: Math.max(freed, seated + 60000),
        revenueMinor: full.totals.totalMinor,
      };
    });
    res.json(tableAnalytics(sessions));
  });
  app.get('/api/reports/stock-valuation', auth, (req: AuthedRequest, res) => {
    const rows = (db.prepare('SELECT * FROM ingredients WHERE restaurant_id=? ORDER BY name').all(R(req)) as Row[])
      .map((i) => ({ ...i, value_minor: Math.round(Math.max(0, i.stock_qty) * i.cost_per_unit_minor), low: isLowStock(i.stock_qty, i.low_threshold) }));
    res.json({ rows, totalMinor: rows.reduce((a, r) => a + r.value_minor, 0) });
  });
  app.get('/api/reports/sales.csv', auth, (req: AuthedRequest, res) => {
    const from = str(req.query.from as string) || '2000-01-01';
    const to = str(req.query.to as string) || today();
    const orders = (db.prepare(`SELECT * FROM orders WHERE restaurant_id=? AND status='completed'
      AND date(completed_at) BETWEEN ? AND ? ORDER BY completed_at`).all(R(req), from, to) as Row[])
      .map((o) => orderFull(R(req), o));
    const csv = toCsv(
      ['الكود', 'التاريخ', 'القناة', 'الطاولة', 'المجموع الفرعي', 'الخصم', 'خدمة', 'ضريبة', 'توصيل', 'الإجمالي'],
      orders.map((o) => [o.code, o.completed_at, o.channel, o.table_number ?? '',
        (o.totals.subtotalMinor / 100).toFixed(2), (o.totals.discountMinor / 100).toFixed(2),
        (o.totals.serviceMinor / 100).toFixed(2), (o.totals.taxMinor / 100).toFixed(2),
        (o.totals.deliveryFeeMinor / 100).toFixed(2), (o.totals.totalMinor / 100).toFixed(2)]));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="sufra-sales.csv"');
    res.send(csv);
  });
  app.get('/api/reports/items.csv', auth, (req: AuthedRequest, res) => {
    const eng = engineering(R(req), req.restaurant!.target_food_cost_pct);
    const csv = toCsv(
      ['الصنف', 'الوحدات المباعة', 'السعر', 'تكلفة الحصة', 'المساهمة', 'حصة الشعبية %', 'التصنيف'],
      eng.rows.map((r) => [r.name, r.unitsSold, (r.priceMinor / 100).toFixed(2), (r.portionCostMinor / 100).toFixed(2),
        (r.contributionMinor / 100).toFixed(2), r.popularitySharePct, r.labelAr]));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="sufra-items.csv"');
    res.send(csv);
  });
  app.get('/api/audit', auth, (req: AuthedRequest, res) => {
    res.json({ audit: db.prepare('SELECT * FROM audit_log WHERE restaurant_id=? ORDER BY id DESC LIMIT 100').all(R(req)) });
  });
  app.get('/api/notifications', auth, (req: AuthedRequest, res) => {
    res.json({ notifications: db.prepare('SELECT * FROM notifications WHERE restaurant_id=? ORDER BY id DESC LIMIT 100').all(R(req)) });
  });

  // ---------------------------------------------------------- public menu + QR ordering
  const rate = new Map<string, number[]>();
  function rateLimited(key: string): boolean {
    const now = Date.now();
    const hits = (rate.get(key) ?? []).filter((t) => now - t < 10 * 60 * 1000);
    hits.push(now); rate.set(key, hits);
    return hits.length > 20;
  }
  app.get('/api/public/menu/:slug', (req, res) => {
    const rest = db.prepare('SELECT id,name,slug,city,currency FROM restaurants WHERE slug=?').get(req.params.slug) as Row | undefined;
    if (!rest) return err(res, 404, 'القائمة غير موجودة');
    const categories = db.prepare('SELECT * FROM categories WHERE restaurant_id=? ORDER BY sort,id').all(rest.id) as Row[];
    const items = (db.prepare('SELECT * FROM menu_items WHERE restaurant_id=? AND active=1 ORDER BY id').all(rest.id) as Row[])
      .map((i) => itemFull(rest.id, i));
    res.json({ restaurant: rest, categories, items });
  });
  app.post('/api/public/menu/:slug/order', (req, res) => {
    if (rateLimited(req.ip || 'unknown')) return err(res, 429, 'طلبات كثيرة — حاول بعد قليل');
    const rest = db.prepare('SELECT * FROM restaurants WHERE slug=?').get(req.params.slug) as Row | undefined;
    if (!rest) return err(res, 404, 'القائمة غير موجودة');
    try {
      const tableNumber = str(req.body?.tableNumber);
      let tableId: number | null = null;
      if (tableNumber) {
        const t = db.prepare('SELECT id FROM dining_tables WHERE restaurant_id=? AND number=?').get(rest.id, tableNumber) as Row | undefined;
        if (!t) return err(res, 400, 'تعذّر إرسال الطلب — تحقق من رقم الطاولة');
        tableId = t.id;
      }
      const order = insertOrder(rest.id, rest, {
        channel: tableId ? 'dine_in' : 'takeaway', tableId,
        customerName: str(req.body?.name), phone: str(req.body?.phone),
        notes: str(req.body?.notes), items: req.body?.items,
      }, 'qr', 'pending_request');
      audit(db, rest.id, 'order.qr_request', order.code);
      notify(db, rest.id, '', `طلب QR جديد بانتظار القبول: ${order.code}${tableNumber ? ` (طاولة ${tableNumber})` : ''}`);
      res.status(201).json({ ok: true, code: order.code, message: 'تم إرسال طلبك — سيؤكده المطعم قريبًا' });
    } catch {
      err(res, 400, 'تعذّر إرسال الطلب — تحقق من الأصناف وحاول مجددًا');
    }
  });

  // ---------------------------------------------------------- static client (production)
  const here = dirname(fileURLToPath(import.meta.url));
  const clientDir = join(here, '..', 'dist-client');
  if (existsSync(clientDir)) {
    app.use(express.static(clientDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(join(clientDir, 'index.html'));
    });
  }
  return app;
}
