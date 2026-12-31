import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Db = DatabaseSync;
export type Row = Record<string, any>;

/** Every business table carries restaurant_id; every query is scoped by it. */
const MIGRATIONS: string[] = [`
CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE restaurants (id INTEGER PRIMARY KEY, owner_user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL, slug TEXT UNIQUE NOT NULL, city TEXT DEFAULT '', currency TEXT DEFAULT 'ILS',
  tax_pct REAL DEFAULT 16, service_pct REAL DEFAULT 10, target_food_cost_pct REAL DEFAULT 30,
  tax_inclusive INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE categories (id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL REFERENCES restaurants(id),
  name TEXT NOT NULL, sort INTEGER DEFAULT 0);
CREATE TABLE menu_items (id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL, category_id INTEGER,
  name TEXT NOT NULL, name_norm TEXT DEFAULT '', description TEXT DEFAULT '',
  price_minor INTEGER NOT NULL DEFAULT 0, station TEXT DEFAULT 'grill',
  prep_minutes INTEGER DEFAULT 10, active INTEGER DEFAULT 1);
CREATE TABLE variants (id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL, item_id INTEGER NOT NULL REFERENCES menu_items(id),
  name TEXT NOT NULL, price_delta_minor INTEGER DEFAULT 0);
CREATE TABLE modifier_groups (id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL, item_id INTEGER NOT NULL REFERENCES menu_items(id),
  name TEXT NOT NULL, required INTEGER DEFAULT 0, max_select INTEGER DEFAULT 1);
CREATE TABLE modifier_options (id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL, group_id INTEGER NOT NULL REFERENCES modifier_groups(id),
  name TEXT NOT NULL, price_delta_minor INTEGER DEFAULT 0);
CREATE TABLE ingredients (id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL,
  name TEXT NOT NULL, name_norm TEXT DEFAULT '', unit TEXT DEFAULT 'kg',
  cost_per_unit_minor INTEGER DEFAULT 0, stock_qty REAL DEFAULT 0, low_threshold REAL DEFAULT 0);
CREATE TABLE recipe_lines (id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL,
  item_id INTEGER NOT NULL REFERENCES menu_items(id), ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty REAL NOT NULL, unit TEXT NOT NULL, waste_pct REAL DEFAULT 0);
CREATE TABLE zones (id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL, name TEXT NOT NULL);
CREATE TABLE dining_tables (id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL, zone_id INTEGER,
  number TEXT NOT NULL, seats INTEGER DEFAULT 4, status TEXT DEFAULT 'free',
  party_size INTEGER DEFAULT 0, seated_at TEXT);
CREATE TABLE orders (id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL, code TEXT NOT NULL,
  channel TEXT DEFAULT 'dine_in', table_id INTEGER, customer_name TEXT DEFAULT '',
  phone TEXT DEFAULT '', address TEXT DEFAULT '', delivery_fee_minor INTEGER DEFAULT 0,
  status TEXT DEFAULT 'new', source TEXT DEFAULT 'pos', notes TEXT DEFAULT '',
  discount_type TEXT DEFAULT 'none', discount_value REAL DEFAULT 0,
  tax_pct REAL DEFAULT 0, service_pct REAL DEFAULT 0, tax_inclusive INTEGER DEFAULT 0,
  target_minutes INTEGER DEFAULT 25, created_at TEXT DEFAULT CURRENT_TIMESTAMP, completed_at TEXT);
CREATE TABLE order_items (id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL REFERENCES orders(id), item_id INTEGER, name_snapshot TEXT NOT NULL,
  station TEXT DEFAULT 'grill', prep_minutes INTEGER DEFAULT 10,
  unit_price_minor INTEGER NOT NULL, qty INTEGER DEFAULT 1,
  variant_name TEXT DEFAULT '', modifiers_json TEXT DEFAULT '[]', notes TEXT DEFAULT '');
CREATE TABLE payments (id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL REFERENCES orders(id), method TEXT DEFAULT 'cash',
  amount_minor INTEGER NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE stock_movements (id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id), type TEXT NOT NULL,
  qty_delta REAL NOT NULL, note TEXT DEFAULT '', order_id INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE notifications (id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL,
  channel TEXT DEFAULT 'log', recipient TEXT DEFAULT '', message TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE audit_log (id INTEGER PRIMARY KEY, restaurant_id INTEGER NOT NULL,
  action TEXT NOT NULL, detail TEXT DEFAULT '', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX idx_items_rest ON menu_items(restaurant_id);
CREATE INDEX idx_orders_rest ON orders(restaurant_id, status);
CREATE INDEX idx_order_items_order ON order_items(order_id);
CREATE INDEX idx_payments_order ON payments(order_id);
CREATE INDEX idx_movements_ing ON stock_movements(ingredient_id);
`];

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)');
  const row = db.prepare('SELECT COALESCE(MAX(version),0) AS v FROM schema_migrations').get() as { v: number };
  for (let i = row.v; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[i]);
      db.prepare('INSERT INTO schema_migrations VALUES (?)').run(i + 1);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  return db;
}
export function audit(db: Db, restaurantId: number, action: string, detail = ''): void {
  db.prepare('INSERT INTO audit_log (restaurant_id,action,detail) VALUES (?,?,?)').run(restaurantId, action, detail);
}
/**
 * Notification channel abstraction. Only the `log` channel is wired: messages
 * are persisted and shown in the UI. WhatsApp/SMS are documented pluggable
 * channels (see README) — implement a sender and switch `channel` to enable.
 */
export function notify(db: Db, restaurantId: number, recipient: string, message: string, channel = 'log'): void {
  db.prepare('INSERT INTO notifications (restaurant_id,channel,recipient,message) VALUES (?,?,?,?)')
    .run(restaurantId, channel, recipient, message);
}
