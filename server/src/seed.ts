import { audit, notify, type Db } from './db.js';
import { hashPassword } from './auth.js';
import { normalizeArabic, orderTotals } from './domain.js';

/**
 * Fictional demo data — "مطعم سفرة الشام" is not a real restaurant.
 * Idempotent on an empty DB; disable with SEED_DEMO=0.
 * Demo login (demo only): demo@sufra.app / demo1234
 */
export function seedDemo(db: Db): boolean {
  const existing = db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number };
  if (existing.c > 0) return false;

  const u = db.prepare('INSERT INTO users (name,email,password_hash) VALUES (?,?,?)')
    .run('مدير سفرة الشام (تجريبي)', 'demo@sufra.app', hashPassword('demo1234'));
  const r = db.prepare(`INSERT INTO restaurants (owner_user_id,name,slug,city,currency,tax_pct,service_pct,target_food_cost_pct,tax_inclusive)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(Number(u.lastInsertRowid), 'مطعم سفرة الشام', 'sufra', 'رام الله', 'ILS', 16, 10, 30, 0);
  const rid = Number(r.lastInsertRowid);

  const cat = (name: string, sort: number) => Number(db.prepare('INSERT INTO categories (restaurant_id,name,sort) VALUES (?,?,?)').run(rid, name, sort).lastInsertRowid);
  const cStart = cat('مقبلات', 1), cGrill = cat('مشاوي', 2), cMain = cat('أطباق رئيسية', 3),
    cSalad = cat('سلطات', 4), cDrink = cat('مشروبات', 5), cSweet = cat('حلويات', 6);

  const ing = (name: string, unit: string, cost: number, stock: number, low: number) => {
    const id = Number(db.prepare(`INSERT INTO ingredients (restaurant_id,name,name_norm,unit,cost_per_unit_minor,stock_qty,low_threshold)
      VALUES (?,?,?,?,?,?,?)`).run(rid, name, normalizeArabic(name), unit, cost, stock, low).lastInsertRowid);
    db.prepare('INSERT INTO stock_movements (restaurant_id,ingredient_id,type,qty_delta,note) VALUES (?,?,?,?,?)')
      .run(rid, id, 'purchase', stock, 'رصيد افتتاحي (بيانات تجريبية)');
    return id;
  };
  // cost = minor units per 1 unit (per kg / per litre / per piece)
  const iLamb = ing('لحم ضأن', 'kg', 8500, 42, 8);
  const iChicken = ing('دجاج', 'kg', 2400, 65, 10);
  const iRice = ing('أرز بسمتي', 'kg', 900, 80, 15);
  const iTahini = ing('طحينة', 'kg', 2200, 18, 4);
  const iChickpea = ing('حمص حب', 'kg', 700, 30, 6);
  const iTomato = ing('بندورة', 'kg', 450, 25, 6);
  const iOnion = ing('بصل', 'kg', 300, 20, 5);
  const iBread = ing('خبز عربي', 'piece', 60, 300, 50);
  const iCheese = ing('جبنة عكاوية', 'kg', 3800, 12, 3);
  const iOil = ing('زيت قلي', 'l', 800, 28, 6);
  const iPotato = ing('بطاطا', 'kg', 350, 55, 10);
  const iMint = ing('نعناع', 'kg', 1200, 2.5, 1);
  const iLemon = ing('ليمون', 'kg', 600, 9, 2);
  const iCoffee = ing('قهوة عربية', 'kg', 4500, 4, 1);
  const iKunafa = ing('عجينة كنافة', 'kg', 1600, 10, 2);
  const iSugar = ing('سكر', 'kg', 400, 22, 5);

  interface SeedItem { cat: number; name: string; desc: string; price: number; station: string; prep: number;
    recipe: [number, number, string, number][]; variants?: [string, number][];
    mods?: { name: string; options: [string, number][] }[] }
  const items: SeedItem[] = [
    { cat: cStart, name: 'حمص بالطحينة', desc: 'حمص مهروس بالطحينة والليمون وزيت الزيتون', price: 1800, station: 'cold', prep: 5,
      recipe: [[iChickpea, 150, 'g', 5], [iTahini, 60, 'g', 2], [iLemon, 30, 'g', 10], [iBread, 2, 'piece', 0]],
      mods: [{ name: 'إضافات', options: [['لحم مفروم', 1200], ['صنوبر', 600], ['خبز إضافي', 200]] }] },
    { cat: cStart, name: 'متبل باذنجان', desc: 'باذنجان مشوي بالطحينة والرمان', price: 1900, station: 'cold', prep: 5,
      recipe: [[iTahini, 50, 'g', 2], [iTomato, 80, 'g', 8], [iBread, 2, 'piece', 0]] },
    { cat: cStart, name: 'بطاطا مقلية', desc: 'بطاطا ذهبية مع بهارات سفرة', price: 1400, station: 'fryer', prep: 7,
      recipe: [[iPotato, 300, 'g', 12], [iOil, 40, 'ml', 0]],
      variants: [['صغير', -400], ['عادي', 0], ['كبير', 600]],
      mods: [{ name: 'صوصات', options: [['جبنة ذائبة', 500], ['ثومية', 300]] }] },
    { cat: cGrill, name: 'مشاوي مشكلة', desc: 'كباب وشقف ودجاج على الفحم', price: 6800, station: 'grill', prep: 22,
      recipe: [[iLamb, 250, 'g', 6], [iChicken, 200, 'g', 6], [iOnion, 80, 'g', 10], [iBread, 2, 'piece', 0]],
      variants: [['لشخص', 0], ['لعائلة (٤ أشخاص)', 15000]],
      mods: [{ name: 'إضافات', options: [['أرز إضافي', 800], ['خبز محمص', 300]] }] },
    { cat: cGrill, name: 'كباب حلبي', desc: 'كباب لحم ضأن بالبقدونس والبصل', price: 5200, station: 'grill', prep: 18,
      recipe: [[iLamb, 300, 'g', 6], [iOnion, 60, 'g', 10], [iBread, 2, 'piece', 0]] },
    { cat: cGrill, name: 'شيش طاووق', desc: 'مكعبات دجاج متبلة بالليمون والثوم', price: 4600, station: 'grill', prep: 16,
      recipe: [[iChicken, 320, 'g', 8], [iLemon, 40, 'g', 10], [iBread, 2, 'piece', 0]],
      mods: [{ name: 'درجة الاستواء', options: [['متوسط', 0], ['مستوي جيدًا', 0]] }] },
    { cat: cMain, name: 'منسف أردني', desc: 'لحم ضأن بالجميد مع أرز ولوز', price: 7200, station: 'grill', prep: 20,
      recipe: [[iLamb, 350, 'g', 5], [iRice, 250, 'g', 3], [iBread, 1, 'piece', 0]] },
    { cat: cMain, name: 'مقلوبة دجاج', desc: 'أرز وباذنجان ودجاج مع سلطة ولبن', price: 4800, station: 'grill', prep: 18,
      recipe: [[iChicken, 300, 'g', 8], [iRice, 220, 'g', 3], [iTomato, 100, 'g', 8]] },
    { cat: cMain, name: 'مسخن فلسطيني', desc: 'دجاج بالسماق والبصل على خبز طابون', price: 5000, station: 'grill', prep: 19,
      recipe: [[iChicken, 350, 'g', 8], [iOnion, 200, 'g', 10], [iBread, 2, 'piece', 0]] },
    { cat: cSalad, name: 'تبولة', desc: 'بقدونس وبندورة وبرغل وليمون', price: 2000, station: 'cold', prep: 6,
      recipe: [[iTomato, 120, 'g', 8], [iMint, 20, 'g', 15], [iLemon, 40, 'g', 10]] },
    { cat: cSalad, name: 'فتوش', desc: 'خضار موسمية وخبز محمص وسماق', price: 2100, station: 'cold', prep: 6,
      recipe: [[iTomato, 150, 'g', 8], [iBread, 1, 'piece', 0], [iLemon, 30, 'g', 10]] },
    { cat: cDrink, name: 'ليموناضة بالنعناع', desc: 'ليمون طازج ونعناع مثلج', price: 1200, station: 'drinks', prep: 4,
      recipe: [[iLemon, 80, 'g', 10], [iMint, 10, 'g', 15], [iSugar, 30, 'g', 2]],
      variants: [['عادي', 0], ['كبير', 400]] },
    { cat: cDrink, name: 'قهوة عربية', desc: 'قهوة بالهيل على الطريقة الشامية', price: 800, station: 'drinks', prep: 4,
      recipe: [[iCoffee, 15, 'g', 2], [iSugar, 10, 'g', 2]] },
    { cat: cSweet, name: 'كنافة نابلسية', desc: 'كنافة بالجبنة العكاوية والقطر', price: 2400, station: 'dessert', prep: 10,
      recipe: [[iKunafa, 120, 'g', 4], [iCheese, 100, 'g', 3], [iSugar, 60, 'g', 2]],
      variants: [['قطعة', 0], ['صينية صغيرة', 3600]] },
  ];
  const itemIds: number[] = [];
  for (const it of items) {
    const id = Number(db.prepare(`INSERT INTO menu_items (restaurant_id,category_id,name,name_norm,description,price_minor,station,prep_minutes,active)
      VALUES (?,?,?,?,?,?,?,?,1)`).run(rid, it.cat, it.name, normalizeArabic(it.name), it.desc, it.price, it.station, it.prep).lastInsertRowid);
    itemIds.push(id);
    for (const [ingId, qty, unit, waste] of it.recipe) {
      db.prepare('INSERT INTO recipe_lines (restaurant_id,item_id,ingredient_id,qty,unit,waste_pct) VALUES (?,?,?,?,?,?)')
        .run(rid, id, ingId, qty, unit, waste);
    }
    for (const [name, delta] of it.variants ?? []) {
      db.prepare('INSERT INTO variants (restaurant_id,item_id,name,price_delta_minor) VALUES (?,?,?,?)').run(rid, id, name, delta);
    }
    for (const g of it.mods ?? []) {
      const gid = Number(db.prepare('INSERT INTO modifier_groups (restaurant_id,item_id,name,required,max_select) VALUES (?,?,?,?,?)')
        .run(rid, id, g.name, 0, 3).lastInsertRowid);
      for (const [name, delta] of g.options) {
        db.prepare('INSERT INTO modifier_options (restaurant_id,group_id,name,price_delta_minor) VALUES (?,?,?,?)').run(rid, gid, name, delta);
      }
    }
  }

  const zIn = Number(db.prepare('INSERT INTO zones (restaurant_id,name) VALUES (?,?)').run(rid, 'الصالة الداخلية').lastInsertRowid);
  const zOut = Number(db.prepare('INSERT INTO zones (restaurant_id,name) VALUES (?,?)').run(rid, 'التراس').lastInsertRowid);
  const tableIds: number[] = [];
  const tableDefs: [number, string, number, string][] = [
    [zIn, '1', 2, 'occupied'], [zIn, '2', 4, 'occupied'], [zIn, '3', 4, 'free'], [zIn, '4', 6, 'reserved'],
    [zIn, '5', 4, 'cleaning'], [zOut, '6', 4, 'free'], [zOut, '7', 2, 'occupied'], [zOut, '8', 8, 'free'],
  ];
  for (const [zone, number, seats, status] of tableDefs) {
    const id = Number(db.prepare(`INSERT INTO dining_tables (restaurant_id,zone_id,number,seats,status,party_size,seated_at)
      VALUES (?,?,?,?,?,?,?)`).run(rid, zone, number, seats, status,
      status === 'occupied' ? Math.min(seats, 3) : 0,
      status === 'occupied' ? new Date(Date.now() - 35 * 60000).toISOString().replace('T', ' ').slice(0, 19) : null).lastInsertRowid);
    tableIds.push(id);
  }

  // Deterministic pseudo-random for repeatable demo history.
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = <T,>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)];
  // Popularity weights so menu engineering has real spread.
  const weights = [9, 4, 8, 10, 7, 8, 5, 6, 6, 5, 4, 9, 7, 6];
  const weightedItem = (): number => {
    const total = weights.reduce((a, b) => a + b, 0); let x = rnd() * total;
    for (let i = 0; i < weights.length; i++) { x -= weights[i]; if (x <= 0) return i; }
    return 0;
  };
  let codeSeq = 1001;
  const stamp = (daysAgo: number, hour: number, min: number): string => {
    const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(hour, min, 0, 0);
    return d.toISOString().replace('T', ' ').slice(0, 19);
  };
  function makeOrder(opts: { daysAgo: number; hour: number; status: string; channel: string; tableIdx?: number; source?: string; name?: string }): void {
    const lineCount = 1 + Math.floor(rnd() * 3);
    const chosen = new Map<number, number>();
    for (let i = 0; i < lineCount; i++) {
      const idx = weightedItem();
      chosen.set(idx, (chosen.get(idx) ?? 0) + 1 + Math.floor(rnd() * 2));
    }
    const created = stamp(opts.daysAgo, opts.hour, Math.floor(rnd() * 50));
    const completed = opts.status === 'completed'
      ? new Date(new Date(created.replace(' ', 'T') + 'Z').getTime() + (35 + Math.floor(rnd() * 50)) * 60000)
          .toISOString().replace('T', ' ').slice(0, 19)
      : null;
    const deliveryFee = opts.channel === 'delivery' ? 1500 : 0;
    const oid = Number(db.prepare(`INSERT INTO orders (restaurant_id,code,channel,table_id,customer_name,phone,address,
      delivery_fee_minor,status,source,tax_pct,service_pct,tax_inclusive,target_minutes,created_at,completed_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(rid, `S-${codeSeq++}`, opts.channel,
      opts.tableIdx !== undefined ? tableIds[opts.tableIdx] : null,
      opts.name ?? (opts.channel === 'dine_in' ? '' : pick(['أبو سامر', 'أم ليلى', 'خالد', 'سارة', 'محمود'])),
      opts.channel === 'dine_in' ? '' : '0599000000',
      opts.channel === 'delivery' ? 'شارع الإرسال، بناية 12 (تجريبي)' : '',
      deliveryFee, opts.status, opts.source ?? 'pos', 16, 10, 0, 25, created, completed).lastInsertRowid);
    const lines: { unitPriceMinor: number; qty: number }[] = [];
    for (const [idx, qty] of chosen) {
      const it = items[idx];
      db.prepare(`INSERT INTO order_items (restaurant_id,order_id,item_id,name_snapshot,station,prep_minutes,unit_price_minor,qty)
        VALUES (?,?,?,?,?,?,?,?)`).run(rid, oid, itemIds[idx], it.name, it.station, it.prep, it.price, qty);
      lines.push({ unitPriceMinor: it.price, qty });
    }
    if (opts.status === 'completed') {
      const totals = orderTotals(lines, { servicePct: 10, taxPct: 16, deliveryFeeMinor: deliveryFee });
      if (rnd() < 0.45) {
        db.prepare('INSERT INTO payments (restaurant_id,order_id,method,amount_minor,created_at) VALUES (?,?,?,?,?)')
          .run(rid, oid, 'card', totals.totalMinor, completed);
      } else {
        const cash = Math.round(totals.totalMinor * 0.6);
        db.prepare('INSERT INTO payments (restaurant_id,order_id,method,amount_minor,created_at) VALUES (?,?,?,?,?)')
          .run(rid, oid, 'cash', cash, completed);
        db.prepare('INSERT INTO payments (restaurant_id,order_id,method,amount_minor,created_at) VALUES (?,?,?,?,?)')
          .run(rid, oid, 'card', totals.totalMinor - cash, completed);
      }
    }
  }
  // Past 6 days of completed orders (analytics + menu engineering).
  for (let d = 6; d >= 1; d--) {
    const n = 6 + Math.floor(rnd() * 5);
    for (let i = 0; i < n; i++) {
      const channel = pick(['dine_in', 'dine_in', 'takeaway', 'delivery']);
      makeOrder({ daysAgo: d, hour: 12 + Math.floor(rnd() * 9), status: 'completed', channel,
        tableIdx: channel === 'dine_in' ? Math.floor(rnd() * 8) : undefined });
    }
  }
  // Today: some completed + a live floor across statuses.
  for (let i = 0; i < 5; i++) {
    const channel = pick(['dine_in', 'takeaway', 'delivery']);
    makeOrder({ daysAgo: 0, hour: 12 + i, status: 'completed', channel,
      tableIdx: channel === 'dine_in' ? Math.floor(rnd() * 8) : undefined });
  }
  makeOrder({ daysAgo: 0, hour: new Date().getHours(), status: 'preparing', channel: 'dine_in', tableIdx: 0 });
  makeOrder({ daysAgo: 0, hour: new Date().getHours(), status: 'new', channel: 'dine_in', tableIdx: 1 });
  makeOrder({ daysAgo: 0, hour: new Date().getHours(), status: 'ready', channel: 'takeaway', name: 'أم ليلى' });
  makeOrder({ daysAgo: 0, hour: new Date().getHours(), status: 'served', channel: 'dine_in', tableIdx: 6 });
  makeOrder({ daysAgo: 0, hour: new Date().getHours(), status: 'new', channel: 'delivery', name: 'خالد' });
  makeOrder({ daysAgo: 0, hour: new Date().getHours(), status: 'pending_request', channel: 'dine_in', tableIdx: 2, source: 'qr', name: 'سارة' });

  audit(db, rid, 'seed.demo', 'بيانات تجريبية خيالية — مطعم سفرة الشام');
  notify(db, rid, '', 'مرحبًا بك في سفرة — هذه بيانات تجريبية خيالية للعرض فقط.');
  notify(db, rid, '', 'طلب QR جديد بانتظار القبول (طاولة 3)');
  return true;
}
