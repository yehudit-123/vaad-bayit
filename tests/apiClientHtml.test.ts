import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { apiFetch, htmlInsteadOfJsonMessage } from '../src/utils/apiClient';

/**
 * The client API helper must turn an HTML response (e.g. SPA index.html) into one clear
 * Hebrew error message, whether the HTTP status is 200 or an error.
 */
const realFetch = globalThis.fetch;

function stubFetch(status: number, contentType: string, body: string) {
  globalThis.fetch = (async () =>
    new Response(body, { status, headers: { 'content-type': contentType } })) as typeof fetch;
}

describe('apiFetch HTML-instead-of-JSON handling', () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  for (const status of [200, 404, 502]) {
    it(`shows the single Hebrew HTML message for status ${status}`, async () => {
      stubFetch(status, 'text/html; charset=utf-8', '<!doctype html><html><body>app</body></html>');
      await assert.rejects(apiFetch('/api/bank/categories?x=1'), (err: Error) => {
        assert.equal(err.message, htmlInsteadOfJsonMessage());
        assert.match(err.message, /השרת החזיר דף אינטרנט במקום נתונים/);
        assert.doesNotMatch(err.message, /\/api\/|\b\d{3}\b/, 'no API path or status code (fix/feedback-1 #2)');
        return true;
      });
    });
  }

  it('still returns parsed JSON for a normal response', async () => {
    stubFetch(200, 'application/json', JSON.stringify({ success: true }));
    assert.deepEqual(await apiFetch('/api/health'), { success: true });
  });

  it('still surfaces the server JSON error message', async () => {
    stubFetch(401, 'application/json', JSON.stringify({ error: 'נדרשת התחברות' }));
    await assert.rejects(apiFetch('/api/admin/x'), /נדרשת התחברות/);
  });

  it('an error without a Hebrew message becomes a plain Hebrew sentence', async () => {
    stubFetch(400, 'application/json', JSON.stringify({ error: 'invalid_argument' }));
    await assert.rejects(apiFetch('/api/admin/x'), (err: Error) => {
      assert.match(err.message, /[\u0590-\u05FF]/);
      assert.doesNotMatch(err.message, /שגיאת שרת|\/api\/|400/);
      return true;
    });
  });
});
