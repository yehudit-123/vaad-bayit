import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeServerErrorMessage, GENERIC_SERVER_ERROR } from '../server/lib/errorResponses';
import {
  cleanServiceCallPhotoUrl,
  contentTypeForStoredFile,
  detectImageExtension,
  isPdfBuffer,
  setStoredFileHeaders
} from '../server/lib/storageHelpers';
import { productionConfigProblems } from '../server/lib/dataMode';
import { resolvePublicBaseUrl } from '../server/lib/verifiedDocsService';
import { validateImportPayload } from '../server/lib/excelImport';
import { buildPublicVerificationPayload } from '../src/domain/verifiedDocuments';

/** Stage 11b review: pure checks of the hardening helpers (no network). */

describe('server errors never reach the browser as exception text', () => {
  it('keeps the Hebrew sentence and drops the technical detail', () => {
    assert.equal(
      sanitizeServerErrorMessage('שגיאה בקליטת תשלום: 9 FAILED_PRECONDITION: The query requires an index'),
      'שגיאה בקליטת תשלום. נסו שוב בעוד כמה דקות.'
    );
    assert.equal(sanitizeServerErrorMessage('Cannot read properties of undefined'), GENERIC_SERVER_ERROR);
    assert.equal(sanitizeServerErrorMessage(undefined), GENERIC_SERVER_ERROR);
    assert.equal(sanitizeServerErrorMessage('שגיאה ב-bucket demo-vaad-bayit'), GENERIC_SERVER_ERROR);
  });
});

describe('uploaded files', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);

  it('recognises images and PDFs by their bytes, never by the name or the claimed type', () => {
    assert.equal(detectImageExtension(png), '.png');
    assert.equal(detectImageExtension(jpg), '.jpg');
    assert.equal(detectImageExtension(Buffer.from('<svg onload="alert(1)"></svg>')), null);
    assert.equal(detectImageExtension(Buffer.from('<html><script></script></html>')), null);
    assert.equal(isPdfBuffer(Buffer.from('%PDF-1.7\n')), true);
    assert.equal(isPdfBuffer(Buffer.from('<html>')), false);
  });

  it('serves stored files with a fixed type, no sniffing, a sandbox and downloads for non-images', () => {
    const headers: Record<string, string> = {};
    setStoredFileHeaders({ setHeader: (k, v) => (headers[k] = v) }, 'abc.txt');
    assert.equal(headers['Content-Type'], 'text/plain; charset=utf-8');
    assert.equal(headers['X-Content-Type-Options'], 'nosniff');
    assert.match(headers['Content-Security-Policy'], /sandbox/);
    assert.match(headers['Content-Disposition'], /^attachment/);
    const img: Record<string, string> = {};
    setStoredFileHeaders({ setHeader: (k, v) => (img[k] = v) }, 'abc.png');
    assert.equal(img['Content-Type'], 'image/png');
    assert.equal(img['Content-Disposition'], undefined);
    assert.equal(contentTypeForStoredFile('x.html'), 'application/octet-stream');
  });

  it('a service call photo must be one uploaded to this app', () => {
    const good = `/api/storage/service-calls/${'a'.repeat(36)}.jpg`;
    assert.equal(cleanServiceCallPhotoUrl(good), good);
    assert.equal(cleanServiceCallPhotoUrl(''), '');
    assert.equal(cleanServiceCallPhotoUrl(undefined), '');
    assert.equal(cleanServiceCallPhotoUrl('https://evil.example/a.jpg'), null);
    assert.equal(cleanServiceCallPhotoUrl('/api/storage/service-calls/../x.jpg'), null);
    assert.equal(cleanServiceCallPhotoUrl('javascript:alert(1)'), null);
    assert.equal(cleanServiceCallPhotoUrl({ url: good }), null);
  });
});

describe('production configuration', () => {
  const real = {
    NODE_ENV: 'production',
    ADMIN_EMAILS: 'vaad@example.org', // a non-placeholder domain: production refuses @example.com admins
    ADMIN_SECRET_KEY: 'a1'.repeat(32),
    DOCUMENT_VERIFY_SECRET: 'b2'.repeat(32),
    SCHEDULER_SECRET: 'c3'.repeat(32),
    PUBLIC_APP_URL: 'https://vaad.example.org'
  };

  it('starts with real values and checks nothing in development', () => {
    assert.deepEqual(productionConfigProblems(real as any), []);
    assert.deepEqual(productionConfigProblems({ NODE_ENV: 'development' } as any), []);
  });

  it('refuses the example secrets, missing values and a non-https address, naming only the variables', () => {
    const problems = productionConfigProblems({
      NODE_ENV: 'production',
      ADMIN_EMAILS: 'admin@example.com',
      ADMIN_SECRET_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      DOCUMENT_VERIFY_SECRET: 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
      SCHEDULER_SECRET: 'CHANGE_ME_STRONG_RANDOM_SCHEDULER_SECRET',
      PUBLIC_APP_URL: 'http://localhost:3000'
    } as any);
    assert.equal(problems.length, 5);
    for (const name of ['ADMIN_EMAILS', 'ADMIN_SECRET_KEY', 'DOCUMENT_VERIFY_SECRET', 'SCHEDULER_SECRET', 'PUBLIC_APP_URL']) {
      assert.ok(problems.some((p) => p.startsWith(name)), name);
    }
    assert.ok(!problems.join(' ').includes('0123456789abcdef'), 'values are never printed');
    assert.ok(productionConfigProblems({ ...real, DOCUMENT_VERIFY_SECRET: real.ADMIN_SECRET_KEY } as any).length === 1);
  });

  it('in production the QR and payment links never come from request headers', () => {
    const saved = { env: process.env.NODE_ENV, url: process.env.PUBLIC_APP_URL, app: process.env.APP_URL };
    try {
      delete process.env.PUBLIC_APP_URL;
      delete process.env.APP_URL;
      process.env.NODE_ENV = 'production';
      const req: any = { headers: { host: 'evil.example', 'x-forwarded-host': 'evil.example' }, protocol: 'https' };
      assert.ok(!resolvePublicBaseUrl(req).includes('evil.example'));
      process.env.PUBLIC_APP_URL = 'https://vaad.example.org/';
      assert.equal(resolvePublicBaseUrl(req), 'https://vaad.example.org');
    } finally {
      process.env.NODE_ENV = saved.env;
      if (saved.url === undefined) delete process.env.PUBLIC_APP_URL; else process.env.PUBLIC_APP_URL = saved.url;
      if (saved.app === undefined) delete process.env.APP_URL; else process.env.APP_URL = saved.app;
    }
  });
});

describe('Excel import: the server validates again', () => {
  it('accepts a valid file and refuses broken amounts, months, apartments and emails', () => {
    const valid = {
      ratesHistory: [{ effectiveMonth: '2026-01', amountAgorot: 14000, reason: 'תעריף' }],
      ownerAccounts: [{ name: 'כהן', apartmentNumbers: [1], authorizedUsers: [{ email: 'a@example.com' }], phones: ['050-0000001'], phoneType: 'smartphone' }],
      paymentsHistory: [{ apartmentNumber: 1, effectiveMonth: '2026-01', amountAgorot: 14000, paymentDate: '2026-01-05', paymentMethod: 'BANK_TRANSFER', reference: '', notes: '' }]
    };
    assert.deepEqual(validateImportPayload(valid), []);
    const broken = {
      ratesHistory: [{ effectiveMonth: '2026-1', amountAgorot: -5 }],
      ownerAccounts: [{ name: '', apartmentNumbers: ['1'], authorizedUsers: [{ email: 'x' }] }],
      paymentsHistory: [{ apartmentNumber: 0, effectiveMonth: '2026-01', amountAgorot: 99.9, paymentDate: '5/1/2026' }],
      specialCharges: [{ name: 'מעלית', effectiveMonth: '2026-03', amountAgorotPerApartment: 1e12 }]
    };
    const errors = validateImportPayload(broken);
    assert.ok(errors.length >= 8, errors.join('\n'));
    assert.ok(errors.every((e) => /[\u0590-\u05FF]/.test(e)), 'Hebrew messages');
    assert.equal(validateImportPayload({ paymentsHistory: 'x' }).length, 1);
  });
});

describe('verify page payload: only the allowed fields', () => {
  it('receipt, certificate, statement and not-found carry status, type, number, amount and dates only', () => {
    const receipt = buildPublicVerificationPayload({
      kind: 'RECEIPT', status: 'ISSUED' as any, receiptNumber: 'R-1', amountAgorot: 14000, paymentDate: '2026-01-05', issueDate: '2026-01-06'
    });
    assert.deepEqual(Object.keys(receipt).sort(), ['amountAgorot', 'date', 'documentNumber', 'documentType', 'documentTypeLabel', 'status']);
    const cert = buildPublicVerificationPayload({
      kind: 'NO_DEBT_CERTIFICATE', status: 'ISSUED' as any, certificateNumber: 'C-1', balanceAsOfDateAgorot: 0, asOfDate: '2026-01-31', issueDate: '2026-01-31'
    });
    assert.deepEqual(Object.keys(cert).sort(), ['amountAgorot', 'asOfDate', 'date', 'documentNumber', 'documentType', 'documentTypeLabel', 'status']);
    assert.deepEqual(buildPublicVerificationPayload(null), { status: 'NOT_FOUND' });
    const cancelled = buildPublicVerificationPayload({
      kind: 'RECEIPT', status: 'CANCELLED' as any, receiptNumber: 'R-2', amountAgorot: 1, paymentDate: '2026-01-05', issueDate: '2026-01-06', cancelledAt: '2026-02-01'
    });
    assert.equal(cancelled.status, 'CANCELLED');
  });
});
