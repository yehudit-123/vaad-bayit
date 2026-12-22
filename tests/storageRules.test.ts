import { describe, it, before, after } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  initializeTestEnvironment,
  assertFails,
  type RulesTestEnvironment
} from '@firebase/rules-unit-testing';

/**
 * The REAL storage.rules on the Storage emulator: Cloud Storage is private. No browser (admin,
 * owner, stranger or anonymous) reads, lists or writes any file directly; every file goes
 * through the authenticated server endpoints (Admin SDK).
 */
const PROJECT_ID = 'demo-vaad-bayit';
const BUCKET = `${PROJECT_ID}.firebasestorage.app`;
const PATHS = ['service-calls/photo.jpg', 'invoices/inv.pdf', 'documents/doc.pdf', 'receipts/2026/r.pdf', 'certificates/c.pdf', 'backups/x'];

let env: RulesTestEnvironment;

describe('storage.rules on the emulator', () => {
  before(async () => {
    const [host, port] = String(process.env.FIREBASE_STORAGE_EMULATOR_HOST).split(':');
    env = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      storage: {
        rules: fs.readFileSync(path.resolve(import.meta.dirname, '..', 'storage.rules'), 'utf8'),
        host,
        port: Number(port)
      }
    });
    await env.withSecurityRulesDisabled(async (ctx) => {
      for (const p of PATHS) await ctx.storage(`gs://${BUCKET}`).ref(p).putString('private');
    });
  });

  after(async () => {
    await env?.cleanup();
  });

  const contexts = () => [
    ['admin', env.authenticatedContext('admin-uid', { email: 'admin@example.com', email_verified: true })],
    ['owner', env.authenticatedContext('owner-uid', { email: 'owner@example.com', email_verified: true })],
    ['anonymous', env.unauthenticatedContext()]
  ] as const;

  for (const p of PATHS) {
    it(`${p}: no client can read, overwrite or delete it`, async () => {
      for (const [, ctx] of contexts()) {
        const ref = ctx.storage(`gs://${BUCKET}`).ref(p);
        await assertFails(ref.getDownloadURL());
        await assertFails(ref.getMetadata());
        await assertFails(ref.putString('overwritten').then((s) => s));
        await assertFails(ref.delete());
      }
    });
  }

  it('no client can upload a new file or list a folder', async () => {
    for (const [, ctx] of contexts()) {
      const storage = ctx.storage(`gs://${BUCKET}`);
      await assertFails(storage.ref('service-calls/new.jpg').putString('x').then((s) => s));
      await assertFails(storage.ref('index.html').putString('<script>alert(1)</script>').then((s) => s));
      await assertFails(storage.ref('documents').listAll());
    }
  });
});
