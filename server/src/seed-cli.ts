import { openDb } from './db.js';
import { seedDemo } from './seed.js';
const db = openDb(process.env.DATABASE_PATH || 'data/sufra.db');
console.log(seedDemo(db) ? '[sufra] demo seeded (demo@sufra.app / demo1234 — demo only)' : '[sufra] database not empty — seed skipped');
