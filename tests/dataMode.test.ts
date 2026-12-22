import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app';
import { dataMode, LIVE_DATA_REFUSAL, startupSafetyProblems } from '../server/lib/dataMode';
import { runFullDemoSeed, ensureEmulatorDemoSeed } from '../server/lib/demoSeed';
import { getEmulatorIdToken } from './helpers/emulatorAuth';
import { enrollAndVerifyAdmin } from './helpers/adminTotpSession';

/**
 * Development vs live database separation. The Admin SDK in this process is bound to the
 * emulators at start-up; "live" below only removes FIRESTORE_EMULATOR_HOST from the environment
 * the mode checks read, so nothing here can ever reach the live project.
 */
const KEYS = ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST', 'NODE_ENV', 'VAAD_ALLOW_LIVE_DB'] as const;

function withEnv<T>(values: Partial<Record<(typeof KEYS)[number], string | undefined>>, fn: () => T): T {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  try {
    for (const k of KEYS) {
      if (k in values) {
        const v = values[k];
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    return fn();
  } finally {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k] as string;
    }
  }
}

const EMU = { FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099', FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199' };
const NO_EMU = { FIRESTORE_EMULATOR_HOST: undefined, FIREBASE_AUTH_EMULATOR_HOST: undefined, FIREBASE_STORAGE_EMULATOR_HOST: undefined };

describe('Development on the emulators, live database guarded', () => {
  it('startup: development on the emulators is fine', () => {
    withEnv({ ...EMU, NODE_ENV: 'development', VAAD_ALLOW_LIVE_DB: undefined }, () => {
      assert.equal(dataMode(), 'emulators');
      assert.deepEqual(startupSafetyProblems(), []);
    });
  });

  it('startup: development on live needs the explicit command; with it it starts', () => {
    withEnv({ ...NO_EMU, NODE_ENV: 'development', VAAD_ALLOW_LIVE_DB: undefined }, () => {
      assert.equal(dataMode(), 'live');
      assert.ok(startupSafetyProblems().some((p) => /npm run dev:live/.test(p)));
    });
    withEnv({ ...NO_EMU, NODE_ENV: 'development', VAAD_ALLOW_LIVE_DB: 'true' }, () => {
      assert.deepEqual(startupSafetyProblems(), []);
    });
  });

  it('startup: refuses a partial emulator setup and production on the emulators; production on live is fine', () => {
    withEnv({ ...NO_EMU, FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', NODE_ENV: 'development' }, () => {
      assert.ok(startupSafetyProblems().some((p) => /Partial emulator configuration/.test(p)));
    });
    withEnv({ ...EMU, NODE_ENV: 'production' }, () => {
      assert.ok(startupSafetyProblems().some((p) => /must not run on the Firebase emulators/.test(p)));
    });
    withEnv({ ...NO_EMU, NODE_ENV: 'production', VAAD_ALLOW_LIVE_DB: undefined }, () => {
      assert.deepEqual(startupSafetyProblems(), []);
    });
  });

  it('the seed refuses to run when the server is on the live database', async () => {
    const saved = process.env.FIRESTORE_EMULATOR_HOST;
    delete process.env.FIRESTORE_EMULATOR_HOST;
    try {
      await assert.rejects(runFullDemoSeed('x@example.com', 'x'), /refused: the server is connected to the live database/);
      assert.equal(await ensureEmulatorDemoSeed(), 'skipped');
    } finally {
      process.env.FIRESTORE_EMULATOR_HOST = saved;
    }
  });

  it('the browser connects to the emulators only in a development build on the emulators', () => {
    const src = fs.readFileSync('src/firebase.ts', 'utf8');
    assert.match(src, /USING_EMULATORS = Boolean\(import\.meta\.env\.DEV && import\.meta\.env\.VITE_DATA_MODE === 'emulators'\)/);
    assert.match(src, /if \(USING_EMULATORS\) \{\s*\n\s*const \[fsHost/);
    assert.equal((src.match(/connectFirestoreEmulator\(db/g) || []).length, 1);
    assert.equal((src.match(/connectAuthEmulator\(auth/g) || []).length, 1);
    // The production connection settings are unchanged.
    assert.match(src, /experimentalAutoDetectLongPolling: true/);
    assert.match(src, /initializeApp\(firebaseConfig\)/);
  });

  describe('demo and seed endpoints on the live database', () => {
    let server: http.Server;
    let baseUrl = '';
    let token = '';
    let cookie = '';

    before(async () => {
      token = await getEmulatorIdToken('admin-datamode@example.com');
      server = http.createServer(createApp());
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      cookie = (await enrollAndVerifyAdmin(baseUrl, token)).cookie;
    });

    after(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it('every demo / seed action answers 403 with a Hebrew message', async () => {
      const saved = { host: process.env.FIRESTORE_EMULATOR_HOST };
      delete process.env.FIRESTORE_EMULATOR_HOST; // the mode check now says "live"
      try {
        const calls: Array<[string, string, unknown]> = [
          ['POST', '/api/admin/seed-building-data', {}],
          ['POST', '/api/admin/seed/prepare', {}],
          ['POST', '/api/admin/seed/chunk', { chunkIndex: 0 }],
          ['POST', '/api/admin/seed/finalize', {}],
          ['GET', '/api/admin/demo-data', undefined]
        ];
        for (const [method, path, body] of calls) {
          const resp = await fetch(baseUrl + path, {
            method,
            headers: { Authorization: `Bearer ${token}`, Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined
          });
          const json: any = await resp.json();
          assert.equal(resp.status, 403, `${method} ${path}: ${JSON.stringify(json)}`);
          assert.equal(json.error, LIVE_DATA_REFUSAL, `${method} ${path}`);
        }
      } finally {
        process.env.FIRESTORE_EMULATOR_HOST = saved.host;
      }
    });
  });
});
