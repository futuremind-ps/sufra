# Sufra · سفرة 🍽️

[![CI](https://github.com/futuremind-ps/sufra/actions/workflows/ci.yml/badge.svg)](https://github.com/futuremind-ps/sufra/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22.5-green.svg)](https://nodejs.org)

**The Arabic-first restaurant operating system. Tables, kitchen and bills in one flow.**

Sufra is a complete, self-hostable restaurant OS built Arabic-first (RTL) by
[FutureMind Technologies](https://github.com/futuremind-ps): menu with variants
and modifiers, recipe costing, a kitchen display system (KDS) with station
routing, floor/table management, dine-in / takeaway / delivery orders, split
payments and split bills, automatic inventory deduction from recipes, QR
order-to-table from a public menu, menu-engineering analytics, and a printable
day-close Z-report — in one small TypeScript codebase with a pure, heavily
unit-tested domain engine.

> Demo data is fictional: "مطعم سفرة الشام" is not a real restaurant.
> Demo login (demo only): `demo@sufra.app` / `demo1234`

## Features

- **Menu** — categories, items (Arabic description, station, prep minutes),
  size variants with price deltas, modifier groups/options (extra cheese…).
- **Recipes & costing** — ingredient lines with qty/unit/waste %; portion cost,
  food-cost %, margin, and a suggested price from your target food-cost %
  (rounded up to the nearest half unit so the target is never undershot).
- **Stock** — ingredients with unit cost, stock qty, low-stock threshold;
  movements ledger (purchase / waste / adjustment / order deduction);
  low-stock alerts; stock valuation.
- **Floor** — zones and tables (free / occupied / reserved / cleaning),
  seat-party and free-table flow.
- **Orders** — dine-in (table), takeaway, delivery (customer, phone, address,
  delivery fee); items with variant + modifiers + notes; validated status flow.
- **Kitchen KDS** — new → preparing → ready → served board with elapsed timers,
  overdue highlighting, per-station filter (grill / fryer / cold / drinks /
  dessert), bump actions, 10-second polling refresh.
- **Billing** — printable Arabic bill, %/fixed discount (capped), service
  charge, tax inclusive or exclusive, split cash/card payments, change due,
  equal bill split with exact remainder distribution; closing an order deducts
  inventory from recipes and frees the table.
- **QR order-to-table** — public menu at `/menu/:slug`; guests order to their
  table number, creating a pending request you accept into the KDS. Generic
  errors + in-memory rate limiting. QR code for printing in Settings.
- **Reports** — day-close Z-report (sales by channel / payment / category,
  discounts, tax & service collected, order count, average ticket; printable),
  menu-engineering matrix (stars / plowhorses / puzzles / dogs with Arabic
  labels and recommendations), table analytics (turn time, occupancy, revenue
  per table/zone), stock valuation, CSV exports with UTF-8 BOM for Excel.
- **Dashboard** — today's sales/orders/average ticket, top items, average
  food-cost % vs target, kitchen queue, table occupancy, low stock,
  menu-engineering summary.
- **Platform** — Arabic-first RTL PWA (manifest + service worker), scrypt
  password hashing, HS256 signed tokens, every query scoped by
  `restaurant_id`, audit log, notifications log with a pluggable channel
  abstraction (log channel wired; WhatsApp/SMS documented, not wired),
  Arabic-aware search (ة/ه, ي/ى, إ/أ/آ, diacritics, Arabic-Indic digits).

## The domain engine

All business math lives in `server/src/domain.ts` — pure, dependency-free,
money in integer minor units:

1. **Recipe costing** — Σ converted qty × unit cost × (1 + waste %); food-cost
   %, margin, suggested price from target food-cost % or target margin %.
2. **Order totals** — variant/modifier deltas, discount capped at subtotal,
   service on the discounted subtotal, tax exclusive (added) or inclusive
   (extracted as `amount × rate/(100+rate)`), delivery fee added last and not
   taxed; equal split distributes remainder minor units to the first payers;
   split-by-items; change due; multi-payment summary.
3. **Kitchen** — stations work in parallel, so prep estimate = busiest
   station's load; within a station extra portions batch
   (`prep × (1 + 0.5×(qty−1))`); station routing; aging/overdue vs target.
4. **Table analytics** — turn time, occupancy (party/seats), revenue per
   table and zone, average party spend.
5. **Inventory** — deduction from recipes on order completion with unit
   conversion (g/kg, ml/l, piece) and waste; negative-stock policy: closing a
   bill is never blocked — stock may go negative, is flagged, audited and
   notified until corrected by a purchase/adjustment.
6. **Menu engineering** — Kasavana–Smith matrix: popular = units share ≥ 70%
   of the equal share (1/n); high margin = contribution ≥ weighted-average
   contribution → stars / plowhorses / puzzles / dogs.

## Quick start

```bash
npm install
npm run dev        # API :4000 + web :5173 (demo data seeded automatically)
```

Production:

```bash
npm run build
npm start          # serves API + built client on :4000
```

Docker: `docker compose up --build`

Environment (see `.env.example`): `PORT`, `DATABASE_PATH`, `JWT_SECRET`
(change in production!), `SEED_DEMO=0` disables the fictional demo seed.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | API + Vite dev server concurrently |
| `npm run build` | TypeScript server build + Vite client build |
| `npm start` | Run the built server (serves the client too) |
| `npm test` | Domain unit tests + API integration tests (`node:test`) |
| `npm run typecheck` | Strict TypeScript check, server + client |
| `npm run seed` | Seed fictional demo data into an empty DB |

## API (selected)

| Method | Path | Description |
|---|---|---|
| POST | `/api/auth/register` · `/login` · `/logout` | Auth (scrypt + HS256 token) |
| GET/PUT | `/api/settings`, GET `/api/settings/qr` | Restaurant settings, menu QR |
| CRUD | `/api/categories`, `/api/items` | Menu with variants/modifiers |
| GET/PUT | `/api/items/:id/recipe`, GET `/api/costing` | Recipes + costing |
| CRUD | `/api/ingredients`, POST `/:id/movement` | Stock + movements |
| CRUD | `/api/zones`, `/api/tables`, POST `/:id/seat|free|status` | Floor |
| CRUD | `/api/orders`, POST `/:id/status|accept|payments|close` | Orders & billing |
| GET | `/api/kitchen?station=` | KDS tickets with aging + station grouping |
| GET | `/api/dashboard` | Today at a glance |
| GET | `/api/reports/z|menu-engineering|tables|stock-valuation` | Reports |
| GET | `/api/reports/sales.csv`, `/api/reports/items.csv` | CSV (UTF-8 BOM) |
| GET | `/api/public/menu/:slug`, POST `.../order` | Public QR menu + order request |

## Tech

React 19 + Vite + TypeScript (strict) · Express 4 · SQLite via `node:sqlite`
(WAL, foreign keys, versioned migrations) · `qrcode` for menu QR codes.
No other runtime dependencies.

## Roadmap

- WhatsApp/SMS notification senders behind the existing channel abstraction
- Multi-branch / multi-user roles (cashier, kitchen, manager)
- Online payment links for delivery orders
- Supplier purchase orders and goods-received costing updates
- Printer integration (ESC/POS kitchen + receipt printers)

## Honest limitations

- One owner account per restaurant; no staff roles yet.
- Notifications are log-only; WhatsApp/SMS are pluggable but not wired.
- KDS refresh is 10-second polling, not websockets.
- Public QR ordering trusts the table number; requests always need staff
  acceptance before reaching the kitchen.
- Stock deduction happens at bill close, not at firing time.
- No fiscal/tax-authority e-invoicing integration; tax handling is
  configurable arithmetic, not certified compliance.

## License

MIT © FutureMind Technologies. See [CONTRIBUTING](CONTRIBUTING.md),
[CODE_OF_CONDUCT](CODE_OF_CONDUCT.md), [SECURITY](SECURITY.md).
Arabic README: [README.ar.md](README.ar.md).
