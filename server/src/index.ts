import { openDb } from './db.js';
import { createApp } from './app.js';
import { seedDemo } from './seed.js';
const port = Number(process.env.PORT || 4000);
const db = openDb(process.env.DATABASE_PATH || 'data/sufra.db');
if (process.env.SEED_DEMO !== '0' && seedDemo(db)) console.log('[sufra] demo seeded (demo@sufra.app / demo1234 — demo only)');
createApp(db).listen(port, () => console.log(`[sufra] API http://localhost:${port}`));
