/**
 * Shared harness for the QA end-to-end scenario tests (tests/qaScenarios.*.test.ts).
 * Runs REAL production route handlers in-process against an in-memory Firestore + Cloud
 * Storage (no live reads), with the auth middleware semantics enforced by invokeRouter.
 * Split out of the former tests/qaScenarios.test.ts (600-line limit).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Router } from 'express';

import { adminDb, storageBucket, cleanFirestoreData } from '../../server/lib/firebase';
import { patchFirebaseForTests } from './inMemoryFirestore';
import { qaAdminCookie, seedQaAdminEnrollment } from './qaAdminSession';
import { getCurrentIsraelMonth, rebuildAllSummaries } from '../../server/lib/summaryService';
import { checkSummaryConsistency } from '../../server/lib/summaryConsistency';
import { requireAdminUser, requireBuildingUser, type BuildingUserContext } from '../../server/lib/authMiddleware';
import ledgerRouter from '../../server/routes/ledger';
import dashboardSummaryRouter from '../../server/routes/dashboardSummary';
import ownerRouter from '../../server/routes/owner';
import { ownerSummaryToAllocationResult } from '../../src/domain/summaries';
import { addMonths } from '../../src/domain/allocation';
import type {
  Apartment,
  OwnerAccount,
  OwnerAccountSummary,
  OwnershipHistoryRecord,
  OccupancyHistoryRecord
} from '../../src/types/index';

// ---------------------------------------------------------------------------
// In-process Express router invoker (executes REAL production handlers against
// live Firestore & Cloud Storage while preserving requireBuildingUser/Admin checks)
// ---------------------------------------------------------------------------
export interface InvokeOptions {
  method: 'GET' | 'POST' | 'DELETE' | 'PUT' | 'PATCH';
  urlPath: string;
  query?: Record<string, string>;
  body?: Record<string, any>;
  buildingUser?: BuildingUserContext | null;
}

export interface InvokeResult {
  status: number;
  headers: Record<string, string>;
  body: any;
  rawBuffer?: Buffer;
}

export function matchExpressPath(routePath: string, actualPath: string): Record<string, string> | null {
  const routeParts = routePath.split('/').filter(Boolean);
  const actualParts = actualPath.split('/').filter(Boolean);
  if (routeParts.length !== actualParts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < routeParts.length; i++) {
    if (routeParts[i].startsWith(':')) {
      params[routeParts[i].slice(1)] = decodeURIComponent(actualParts[i]);
    } else if (routeParts[i] !== actualParts[i]) {
      return null;
    }
  }
  return params;
}

export function findMatchingRouteHandlers(
  router: Router,
  method: string,
  actualPath: string
): { handlers: Function[]; params: Record<string, string> } | null {
  const stack: any[] = (router as any).stack || [];
  const lowerMethod = method.toLowerCase();

  for (const layer of stack) {
    if (layer.route && layer.route.methods?.[lowerMethod]) {
      const routePath = typeof layer.route.path === 'string' ? layer.route.path : '';
      const params = matchExpressPath(routePath, actualPath);
      if (params) {
        return {
          handlers: layer.route.stack.map((s: any) => s.handle),
          params
        };
      }
    } else if (layer.name === 'router' && layer.handle?.stack) {
      const nested = findMatchingRouteHandlers(layer.handle, method, actualPath);
      if (nested) return nested;
    }
  }
  return null;
}

export async function invokeRouter(router: Router, opts: InvokeOptions): Promise<InvokeResult> {
  const found = findMatchingRouteHandlers(router, opts.method, opts.urlPath);
  if (!found) {
    throw new Error(`No route matched ${opts.method} ${opts.urlPath}`);
  }

  let statusCode = 200;
  const resHeaders: Record<string, string> = {};
  let jsonBody: any = undefined;
  let rawBuffer: Buffer | undefined;
  let finished = false;

  const req: any = {
    method: opts.method,
    path: opts.urlPath,
    url: opts.urlPath,
    params: found.params,
    query: opts.query || {},
    body: opts.body || {},
    headers: {
      host: 'localhost:3000',
      'x-forwarded-proto': 'http',
      'x-forwarded-host': 'localhost:3000',
      ...(opts.buildingUser?.isAdmin ? { cookie: qaAdminCookie(opts.buildingUser.uid) } : {})
    },
    protocol: 'http',
    ip: '127.0.0.1',
    socket: { remoteAddress: '127.0.0.1' },
    buildingUser: opts.buildingUser ?? undefined
  };

  const res: any = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    append(name: string, value: string) {
      resHeaders[name.toLowerCase()] = String(value);
      return this;
    },
    setHeader(name: string, value: string | number) {
      resHeaders[name.toLowerCase()] = String(value);
      return this;
    },
    getHeader(name: string) {
      return resHeaders[name.toLowerCase()];
    },
    json(data: any) {
      jsonBody = data;
      finished = true;
      return this;
    },
    send(data: any) {
      if (Buffer.isBuffer(data)) rawBuffer = data;
      else jsonBody = data;
      finished = true;
      return this;
    },
    end(data?: any) {
      if (Buffer.isBuffer(data)) rawBuffer = data;
      else if (typeof data === 'string') {
        try {
          jsonBody = JSON.parse(data);
        } catch {
          jsonBody = data;
        }
      }
      finished = true;
      return this;
    }
  };

  for (const handler of found.handlers) {
    if (finished) break;

    // Enforce real auth middleware semantics without hitting external Identity Toolkit API
    if (handler === requireAdminUser) {
      if (!opts.buildingUser) {
        return { status: 401, headers: resHeaders, body: { error: 'unauthenticated' } };
      }
      if (!opts.buildingUser.isAdmin) {
        return { status: 403, headers: resHeaders, body: { error: 'admin_only' } };
      }
      continue;
    }
    if (handler === requireBuildingUser) {
      if (!opts.buildingUser) {
        return { status: 401, headers: resHeaders, body: { error: 'unauthenticated' } };
      }
      continue;
    }

    await new Promise<void>((resolve, reject) => {
      let nextCalled = false;
      const next = (err?: any) => {
        nextCalled = true;
        if (err) reject(err);
        else resolve();
      };
      try {
        const ret = handler(req, res, next);
        if (ret && typeof ret.then === 'function') {
          ret.then(() => {
            if (!nextCalled) resolve();
          }, reject);
        } else if (finished && !nextCalled) {
          resolve();
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  return { status: statusCode, headers: resHeaders, body: jsonBody, rawBuffer };
}

// ---------------------------------------------------------------------------
// Constants & Cleanup Tracking
// ---------------------------------------------------------------------------
export const ADMIN_USER: BuildingUserContext = {
  uid: 'qa-admin-uid',
  email: 'admin@example.com',
  isAdmin: true
};

/**
 * The QA scenarios' expected figures are written for one fixed "today" (e.g. "debt Jan-Nov",
 * "owing Oct & Nov"), so the harness pins the clock to it instead of using the real date
 * (they broke when the real calendar reached December). Only `new Date()` / `Date.now()` with
 * no arguments are pinned; timers are unaffected.
 */
export const QA_NOW_ISO = '2026-11-15T10:00:00.000Z';
const RealDate = Date;
let clockPinned = false;

function pinClock(iso: string): void {
  if (clockPinned) return;
  const fixed = RealDate.parse(iso);
  class PinnedDate extends RealDate {
    constructor(...args: any[]) {
      if (args.length === 0) super(fixed);
      else super(...(args as [any]));
    }
    static now(): number {
      return fixed;
    }
  }
  (globalThis as any).Date = PinnedDate;
  clockPinned = true;
}

function unpinClock(): void {
  (globalThis as any).Date = RealDate;
  clockPinned = false;
}

pinClock(QA_NOW_ISO); // before the constants below and before any scenario runs
export const CURRENT_MONTH = getCurrentIsraelMonth(); // '2026-11'
export const CURRENT_YEAR = CURRENT_MONTH.slice(0, 4);
unpinClock(); // pinned again in setupQaHarness, released in teardownQaHarness

let fbHarness: ReturnType<typeof patchFirebaseForTests> | null = null;
let savedBuildingsMain: any = null;

export function trackDoc(_collection: string, _id: string) {
  // No-op under in-memory harness (isolated per test suite)
}

export async function seedSyntheticOwner(params: {
  ownerId: string;
  ownerName: string;
  email: string;
  apartments: Array<{
    aptId: string;
    aptNum: number;
    isSplit?: boolean;
    ownershipStartDate: string;
    units?: Array<{ id: string; name: string; currentOccupancyStatus: 'OCCUPIED' | 'EMPTY' }>;
  }>;
}) {
  const now = new Date().toISOString();
  const ownerDoc: OwnerAccount = {
    id: params.ownerId,
    name: params.ownerName,
    apartmentIds: params.apartments.map((a) => a.aptId),
    isMultipleApartments: params.apartments.length > 1,
    authorizedUsers: [{ email: params.email, fullName: params.ownerName, relationship: 'בעל דירה' }],
    phones: ['050-0000012'],
    preferredChannel: 'email',
    kosherPhone: false,
    sharedCreditBalanceAgorot: 0,
    createdAt: now,
    updatedAt: now
  };
  await adminDb.collection('owner_accounts').doc(params.ownerId).set(cleanFirestoreData(ownerDoc));
  trackDoc('owner_accounts', params.ownerId);
  trackDoc('owner_summaries', params.ownerId);

  await adminDb.collection('authorized_users').doc(params.email).set(
    cleanFirestoreData({
      email: params.email,
      fullName: params.ownerName,
      role: 'OWNER',
      ownerAccountId: params.ownerId,
      createdAt: now,
      updatedAt: now
    })
  );
  trackDoc('authorized_users', params.email);

  for (const a of params.apartments) {
    const isSplit = Boolean(a.isSplit);
    const units = isSplit
      ? a.units || [
          { id: 'unit-1', name: `${a.aptNum}א`, currentOccupancyStatus: 'OCCUPIED' as const },
          { id: 'unit-2', name: `${a.aptNum}ב`, currentOccupancyStatus: 'OCCUPIED' as const }
        ]
      : undefined;

    const aptDoc: Apartment = {
      id: a.aptId,
      apartmentNumber: a.aptNum,
      entrance: 'א',
      floor: 1,
      isSplit,
      splitEffectiveMonth: isSplit ? a.ownershipStartDate.slice(0, 7) : undefined,
      currentMultiplier: isSplit
        ? (units?.filter((u) => u.currentOccupancyStatus === 'OCCUPIED').length || 0) >= 2
          ? 2
          : 1
        : 1,
      currentOwnerAccountId: params.ownerId,
      ownerAccountId: params.ownerId,
      units
    };
    await adminDb.collection('apartments').doc(a.aptId).set(cleanFirestoreData(aptDoc));
    trackDoc('apartments', a.aptId);

    const ownId = `own-${a.aptId}`;
    const ownDoc: OwnershipHistoryRecord = {
      id: ownId,
      apartmentId: a.aptId,
      ownerAccountId: params.ownerId,
      ownerName: params.ownerName,
      startDate: a.ownershipStartDate,
      endDate: null,
      createdAdminEmail: ADMIN_USER.email,
      createdAt: now
    };
    await adminDb.collection('ownership_history').doc(ownId).set(cleanFirestoreData(ownDoc));
    trackDoc('ownership_history', ownId);

    if (isSplit && units) {
      for (const u of units) {
        const occId = `occ-${a.aptId}-${u.id}`;
        const occDoc: OccupancyHistoryRecord = {
          id: occId,
          apartmentId: a.aptId,
          unitId: u.id,
          unitName: u.name,
          status: u.currentOccupancyStatus,
          startDate: a.ownershipStartDate,
          endDate: null,
          notes: 'QA initial occupancy',
          createdAdminEmail: ADMIN_USER.email,
          createdAt: now
        };
        await adminDb.collection('occupancy_history').doc(occId).set(cleanFirestoreData(occDoc));
        trackDoc('occupancy_history', occId);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 5-Screen Consistency Verifier
// Checks: (1) Payments Table, (2) Dashboard, (3) Admin Owner Card,
//         (4) Owner Portal, (5) Month Details
// ---------------------------------------------------------------------------
export interface ExpectedMonthCheck {
  aptId: string;
  month: string;
  status: string;
  allocatedAgorot?: number;
  remainingDebtAgorot?: number;
  requiredAgorot?: number;
}

export async function assertAll5ScreensConsistent(params: {
  ownerId: string;
  ownerEmail: string;
  expectedBalanceAgorot: number;
  expectedDebtAgorot: number;
  expectedCoveredUntil: string | null;
  monthChecks: ExpectedMonthCheck[];
}) {
  const ownerUser: BuildingUserContext = {
    uid: `uid-${params.ownerId}`,
    email: params.ownerEmail,
    isAdmin: false,
    ownerAccountId: params.ownerId
  };

  // 1. Payments Table (/api/admin/payments-overview)
  const payTableRes = await invokeRouter(dashboardSummaryRouter, {
    method: 'GET',
    urlPath: '/admin/payments-overview',
    buildingUser: ADMIN_USER
  });
  assert.equal(payTableRes.status, 200, 'Payments Table overview should return 200');
  const payTableSummary = (payTableRes.body.ownerSummaries as OwnerAccountSummary[]).find(
    (s) => s.ownerAccountId === params.ownerId
  );
  assert.ok(payTableSummary, `Payments Table missing owner_summary for ${params.ownerId}`);

  // 2. Dashboard (/api/admin/overview)
  const dashRes = await invokeRouter(dashboardSummaryRouter, {
    method: 'GET',
    urlPath: '/admin/overview',
    buildingUser: ADMIN_USER
  });
  assert.equal(dashRes.status, 200, 'Dashboard overview should return 200');
  const dashSummary = (dashRes.body.ownerSummaries as OwnerAccountSummary[]).find(
    (s) => s.ownerAccountId === params.ownerId
  );
  assert.ok(dashSummary, `Dashboard missing owner_summary for ${params.ownerId}`);

  // 3. Admin Owner Card (/api/ledger/account-allocation + ownerSummaryToAllocationResult)
  const cardRes = await invokeRouter(ledgerRouter, {
    method: 'POST',
    urlPath: '/ledger/account-allocation',
    body: { ownerAccountId: params.ownerId },
    buildingUser: ADMIN_USER
  });
  assert.equal(cardRes.status, 200, 'Admin Owner Card allocation should return 200');
  const cardAlloc = cardRes.body.allocation;
  const directCardAlloc = ownerSummaryToAllocationResult(payTableSummary);

  // 4. Owner Portal (/api/owner/portal-data as the owning user)
  const portalRes = await invokeRouter(ownerRouter, {
    method: 'GET',
    urlPath: '/owner/portal-data',
    query: { ownerAccountId: params.ownerId },
    buildingUser: ownerUser
  });
  assert.equal(portalRes.status, 200, `Owner Portal failed for ${params.ownerId}: ${JSON.stringify(portalRes.body)}`);
  const portalSummary = portalRes.body.ownerSummary as OwnerAccountSummary;
  const portalAlloc = portalRes.body.allocation;

  // Assert balances, debts, and coveredUntil match across Screens 1-4
  for (const [label, bal, debt, cov] of [
    ['PaymentsTable', payTableSummary.totalBalanceAgorot, payTableSummary.totalDebtAgorot, payTableSummary.coveredUntilMonth],
    ['Dashboard', dashSummary.totalBalanceAgorot, dashSummary.totalDebtAgorot, dashSummary.coveredUntilMonth],
    ['AdminOwnerCard(API)', cardAlloc.totalBalanceAgorot, cardAlloc.totalDebtAgorot, cardAlloc.coveredUntilMonth],
    ['AdminOwnerCard(Direct)', directCardAlloc.totalBalanceAgorot, directCardAlloc.totalDebtAgorot, directCardAlloc.coveredUntilMonth],
    ['OwnerPortal(Summary)', portalSummary.totalBalanceAgorot, portalSummary.totalDebtAgorot, portalSummary.coveredUntilMonth],
    ['OwnerPortal(Alloc)', portalAlloc.totalBalanceAgorot, portalAlloc.totalDebtAgorot, portalAlloc.coveredUntilMonth]
  ] as const) {
    assert.equal(bal, params.expectedBalanceAgorot, `[${label}] balance mismatch for ${params.ownerId}`);
    assert.equal(debt, params.expectedDebtAgorot, `[${label}] debt mismatch for ${params.ownerId}`);
    assert.equal(cov, params.expectedCoveredUntil, `[${label}] coveredUntil mismatch for ${params.ownerId}`);
  }

  // Helper to fetch month status from each screen's data structure
  const findStatusInSummary = (sum: OwnerAccountSummary, aptId: string, month: string) => {
    const yr = month.slice(0, 4);
    const arr = sum.monthStatusesByYear?.[yr]?.[aptId] || [];
    return arr.find((m) => m.month === month);
  };
  const findStatusInAlloc = (alloc: any, aptId: string, month: string) => {
    const arr = alloc.apartmentStatuses?.[aptId] || [];
    return arr.find((m: any) => m.month === month);
  };

  // Deduplicate months to query Month Details (Screen 5)
  const uniqueMonths = Array.from(new Set(params.monthChecks.map((c) => c.month)));
  const monthDetailsByMonth = new Map<string, any>();
  for (const m of uniqueMonths) {
    const mdRes = await invokeRouter(ownerRouter, {
      method: 'GET',
      urlPath: '/owner/month-details',
      query: { ownerAccountId: params.ownerId, month: m },
      buildingUser: ownerUser
    });
    assert.equal(mdRes.status, 200, `Month Details failed for ${params.ownerId} ${m}`);
    assert.equal(
      mdRes.body.ownerBalanceAgorot,
      params.expectedBalanceAgorot,
      `[MonthDetails ${m}] ownerBalanceAgorot mismatch`
    );
    monthDetailsByMonth.set(m, mdRes.body);
  }

  // Verify EVERY month check across ALL 5 screens
  for (const chk of params.monthChecks) {
    const s1 = findStatusInSummary(payTableSummary, chk.aptId, chk.month);
    const s2 = findStatusInSummary(dashSummary, chk.aptId, chk.month);
    const s3 = findStatusInAlloc(cardAlloc, chk.aptId, chk.month);
    const s4 = findStatusInAlloc(portalAlloc, chk.aptId, chk.month);
    const md = monthDetailsByMonth.get(chk.month);
    const s5 = (md?.monthStatuses || []).find(
      (m: any) => m.apartmentId === chk.aptId && m.month === chk.month
    );

    for (const [screenName, st] of [
      ['PaymentsTable', s1],
      ['Dashboard', s2],
      ['AdminOwnerCard', s3],
      ['OwnerPortal', s4],
      ['MonthDetails', s5]
    ] as const) {
      assert.ok(st, `[${screenName}] missing status for ${chk.aptId} ${chk.month}`);
      assert.equal(
        st.status,
        chk.status,
        `[${screenName}] status mismatch for ${chk.aptId} ${chk.month}: expected ${chk.status}, got ${st.status}`
      );
      if (chk.allocatedAgorot !== undefined) {
        assert.equal(
          st.allocatedAmountAgorot,
          chk.allocatedAgorot,
          `[${screenName}] allocated mismatch for ${chk.aptId} ${chk.month}`
        );
      }
      if (chk.remainingDebtAgorot !== undefined) {
        assert.equal(
          st.remainingDebtAgorot,
          chk.remainingDebtAgorot,
          `[${screenName}] remainingDebt mismatch for ${chk.aptId} ${chk.month}`
        );
      }
      if (chk.requiredAgorot !== undefined) {
        assert.equal(
          st.requiredAmountAgorot,
          chk.requiredAgorot,
          `[${screenName}] required mismatch for ${chk.aptId} ${chk.month}`
        );
      }
    }
  }

  return { monthDetailsByMonth, portalRes, dashRes };
}

export function getSavedBuildingsMain(): any {
  return savedBuildingsMain;
}

/** before(): isolated in-memory Firebase with the building config and rate history. */
export async function setupQaHarness(): Promise<void> {
  pinClock(QA_NOW_ISO);
  // Isolate all QA scenarios in an in-memory Firestore + Cloud Storage harness (0 live Firestore reads!)
  fbHarness = patchFirebaseForTests(adminDb, storageBucket);
  // The admin is enrolled and sends a real session cookie (no auth bypass): see qaAdminSession.ts.
  await seedQaAdminEnrollment(ADMIN_USER.uid);
  const now = new Date().toISOString();

  const buildingConfig = {
    name: 'בניין לדוגמה',
    address: 'רחוב לדוגמה 1, עיר לדוגמה',
    city: 'תל אביב',
    entrances: ['א', 'ב', 'ג'],
    activeRateAgorot: 14000,
    effectiveRateFrom: '2024-01',
    historyStartMonth: '2020-01',
    transitionCutoffDay: 15,
    transparencyEnabled: true,
    updatedAt: now
  };
  savedBuildingsMain = buildingConfig;

  await adminDb.collection('building').doc('main').set(buildingConfig);
  await adminDb.collection('buildings').doc('building_main').set(buildingConfig);
  await adminDb.collection('rates').doc('rate-2020-01').set({
    id: 'rate-2020-01',
    effectiveMonth: '2020-01',
    amountAgorot: 12000,
    reason: 'תעריף בסיס 2020',
    approvedByAdmin: ADMIN_USER.email,
    createdAt: now
  });
  await adminDb.collection('rates').doc('rate-2022-01').set({
    id: 'rate-2022-01',
    effectiveMonth: '2022-01',
    amountAgorot: 13000,
    reason: 'עדכון תעריף 2022',
    approvedByAdmin: ADMIN_USER.email,
    createdAt: now
  });
  await adminDb.collection('rates').doc('rate-2024-01').set({
    id: 'rate-2024-01',
    effectiveMonth: '2024-01',
    amountAgorot: 14000,
    reason: 'עדכון תעריף 2024',
    approvedByAdmin: ADMIN_USER.email,
    createdAt: now
  });
}

/** after(): summary consistency across all synthetic accounts, then restore Firebase. */
export async function teardownQaHarness(): Promise<void> {
  // Verify 100% summary consistency across all synthetic accounts before restoring Firebase
  const check = await checkSummaryConsistency();
  assert.equal(check.consistent, true, `Post-QA consistency check failed: ${JSON.stringify(check)}`);
  fbHarness?.restore();
  unpinClock();
}
