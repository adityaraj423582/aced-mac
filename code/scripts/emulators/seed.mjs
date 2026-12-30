import { createRequire } from 'node:module';
import { seedKeys } from './keys.mjs';
// This helper is deliberately fixed to the local demo database, never a live project.
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8788';
const require = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const app = initializeApp({ projectId: 'demo-aced' });
await getFirestore(app).doc('config/pilot').set({ enabled: true, dailyBudgetMicro: 1_000_000_000 });
await seedKeys(getFirestore(app));
console.log('Local demo pilot enabled. No live project was accessed.');
await getFirestore(app).terminate();
