import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';
import {
  generateUnguessablePhotoFilename,
  isValidStorageFilename
} from '../server/lib/storageHelpers';
import storageRouter from '../server/routes/storage';

test('Storage & Photo Access Hardening Tests', async (t) => {
  await t.test('1. generates random, unguessable photo filenames with safe extensions', () => {
    const a = generateUnguessablePhotoFilename('leak.jpg');
    const b = generateUnguessablePhotoFilename('leak.jpg');
    const c = generateUnguessablePhotoFilename('photo.PNG');
    const fallback = generateUnguessablePhotoFilename('weird.exe');

    assert.notEqual(a, b);
    assert.ok(a.length >= 64, `Expected unguessable length >= 64, got ${a.length}`);
    assert.ok(a.endsWith('.jpg'));
    assert.ok(c.endsWith('.png'));
    assert.ok(fallback.endsWith('.jpg'));
    assert.ok(isValidStorageFilename(a));
    assert.ok(isValidStorageFilename(c));
    assert.ok(!a.startsWith('call_'));
  });

  await t.test('2. rejects path traversal and invalid filenames', () => {
    assert.equal(isValidStorageFilename('../secret.jpg'), false);
    assert.equal(isValidStorageFilename('a/b.jpg'), false);
    assert.equal(isValidStorageFilename('test.svg'), false);
    assert.equal(isValidStorageFilename('test.html'), false);
    assert.equal(isValidStorageFilename(''), false);
  });

  await t.test('3. GET and POST storage endpoints reject unauthenticated requests with 401', async () => {
    const app = express();
    app.use('/', storageRouter);

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const sampleName = generateUnguessablePhotoFilename('photo.jpg');

      const getRes = await fetch(`http://127.0.0.1:${port}/api/storage/service-calls/${sampleName}`);
      assert.equal(getRes.status, 401);
      assert.notEqual(getRes.headers.get('cache-control'), 'public');

      const postRes = await fetch(`http://127.0.0.1:${port}/api/uploads/service-call-photo`, {
        method: 'POST'
      });
      assert.equal(postRes.status, 401);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  await t.test('4. storage modules do not write to Firestore storage_files or send Cache-Control: public', () => {
    const helperSrc = fs.readFileSync('server/lib/storageHelpers.ts', 'utf8');
    const routeSrc = fs.readFileSync('server/routes/storage.ts', 'utf8');

    assert.equal(helperSrc.includes('storage_files'), false);
    assert.equal(routeSrc.includes('storage_files'), false);
    assert.equal(helperSrc.includes('Cache-Control: public') || helperSrc.includes("'public"), false);
    assert.equal(routeSrc.includes('Cache-Control: public') || routeSrc.includes("'public"), false);
  });
});
