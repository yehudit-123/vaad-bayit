import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../server/app';

/**
 * Guards against the "HTML instead of JSON" class of bugs:
 * 1. Every /api path the client calls must be registered on the real Express app.
 * 2. Unknown /api paths never return HTML: see tests/apiAccess.test.ts.
 */

const ROOT = path.resolve(import.meta.dirname, '..');

// ---------- Collect registered routes from the real app (Express 4 router stack) ----------

function mountPrefix(layer: any): string {
  if (layer.regexp?.fast_slash) return '';
  // Express 4 compiles app.use('/api', router) to /^\/api\/?(?=\/|$)/i
  const src: string = layer.regexp?.source || '';
  return src
    .replace(/^\^/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    .replace(/\\\//g, '/');
}

function collectRoutes(stack: any[], prefix: string, out: string[]) {
  for (const layer of stack) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const p of paths) if (typeof p === 'string') out.push(prefix + p);
    } else if (layer.name === 'router' && layer.handle?.stack) {
      collectRoutes(layer.handle.stack, prefix + mountPrefix(layer), out);
    }
  }
}

function routeToRegex(route: string): RegExp {
  const pattern = route
    .split('/')
    .map((seg) => {
      if (seg === '*') return '.*';
      if (seg.startsWith(':')) return seg.endsWith('?') ? '[^/]*' : '[^/]+';
      return seg.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return new RegExp(`^${pattern}/?$`);
}

// ---------- Collect /api paths referenced by the client source ----------

const PLACEHOLDER = 'PARAM';

function listSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listSourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

interface ClientCall {
  file: string;
  raw: string;
  normalized: string;
}

function collectClientCalls(): ClientCall[] {
  const calls: ClientCall[] = [];
  // String or template literals starting with /api/
  const literal = /(['"`])(\/api\/(?:\\.|(?!\1)[^\\\n])*)\1/g;
  for (const file of listSourceFiles(path.join(ROOT, 'src'))) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(literal)) {
      const raw = m[2];
      let normalized = raw.replace(/\$\{[^}]*\}/g, PLACEHOLDER);
      normalized = normalized.split('?')[0].split('#')[0];
      calls.push({ file: path.relative(ROOT, file).replace(/\\/g, '/'), raw, normalized });
    }
  }
  return calls;
}

function isServed(call: ClientCall, routeRegexes: RegExp[], routes: string[]): boolean {
  const p = call.normalized;
  // A literal ending with "/" is a prefix that the code concatenates with a dynamic suffix.
  if (p.endsWith('/')) {
    return routes.some((r) => r.startsWith(p) || routeToRegex(r).test(p + PLACEHOLDER));
  }
  return routeRegexes.some((rx) => rx.test(p));
}

describe('API route registry', () => {
  const app = createApp();
  const registered: string[] = [];
  collectRoutes((app as any)._router.stack, '', registered);
  // Exclude the JSON 404 catch-all; it must never count as "registered".
  const apiRoutes = registered.filter((r) => r.startsWith('/api/') && r !== '/api/*');
  const regexes = apiRoutes.map(routeToRegex);

  it('collects a realistic number of server routes', () => {
    assert.ok(apiRoutes.length > 50, `only ${apiRoutes.length} /api routes found; route collection is broken`);
    for (const expected of [
      '/api/health',
      '/api/bank/categories',
      '/api/admin/notification-rules',
      '/api/admin/seed/prepare'
    ]) {
      assert.ok(apiRoutes.includes(expected), `expected route ${expected} to be registered`);
    }
  });

  it('every /api path called by the client is registered on the server', () => {
    const calls = collectClientCalls();
    assert.ok(calls.length > 30, `only ${calls.length} client /api calls found; extraction is broken`);
    const missing = calls.filter((c) => !isServed(c, regexes, apiRoutes));
    assert.deepEqual(
      missing.map((c) => `${c.file}: ${c.raw}`),
      [],
      'Client calls /api endpoints that the server does not register'
    );
  });
  // Unknown /api paths (401 without a token, JSON 404 for the admin): tests/apiAccess.test.ts
});
