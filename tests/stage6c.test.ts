import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOwnershipSettlementPreview,
  getPreviousCalendarDate,
  computeBankReconciliationDiff
} from '../src/domain/ownershipSettlement';
import { buildApartmentXRayTimeline } from '../src/domain/apartmentXRay';
import { buildServiceCallStatusNotificationEvent } from '../src/domain/serviceCallEvents';
import {
  generateUnguessableDocumentFilename,
  isValidDocumentFilename
} from '../server/lib/storageHelpers';
import type {
  Apartment,
  OwnerAccount,
  RateRecord,
  LedgerEntry,
  OwnershipHistoryRecord,
  OccupancyHistoryRecord,
  AuditLogEntry,
  ServiceCall
} from '../src/types';

test('Stage 6c: Ownership Settlement, Apartment X-Ray, Service Calls, Documents & Dual Balance', async (t) => {
  const rates: RateRecord[] = [
    {
      id: 'r-2026',
      effectiveMonth: '2026-01',
      amountAgorot: 14000,
      reason: 'תעריף בסיס',
      approvedByAdmin: 'admin@test',
      createdAt: '2026-01-01T00:00:00Z'
    }
  ];

  await t.test('1. ownership settlement: open debt stays on departing owner; single-apt credit defaults to REFUND; multi-apt credit defaults to TRANSFER', () => {
    assert.equal(getPreviousCalendarDate('2026-05-01'), '2026-04-30');

    const apt1: Apartment = {
      id: 'apt-1',
      apartmentNumber: 1,
      entrance: 'א',
      floor: 1,
      currentOwnerAccountId: 'own-single-debt',
      isSplit: false,
      currentMultiplier: 1
    };

    const debtOwner: OwnerAccount = {
      id: 'own-single-debt',
      name: 'ישראל ישראלי',
      apartmentIds: ['apt-1'],
      phones: [],
      preferredChannel: 'whatsapp',
      kosherPhone: false,
      authorizedUsers: [],
      isMultipleApartments: false,
      sharedCreditBalanceAgorot: 0
    };

    const debtOwnership: OwnershipHistoryRecord[] = [
      {
        id: 'oh-1',
        apartmentId: 'apt-1',
        ownerAccountId: 'own-single-debt',
        ownerName: 'ישראל ישראלי',
        startDate: '2026-01-01',
        endDate: null,
        createdAdminEmail: 'admin@test'
      }
    ];

    const debtEntries: LedgerEntry[] = [
      {
        id: 'ch-1',
        type: 'MONTHLY_CHARGE',
        apartmentId: 'apt-1',
        ownerAccountId: 'own-single-debt',
        effectiveMonth: '2026-01',
        amountAgorot: 14000,
        createdAt: '2026-01-01'
      },
      {
        id: 'ch-2',
        type: 'MONTHLY_CHARGE',
        apartmentId: 'apt-1',
        ownerAccountId: 'own-single-debt',
        effectiveMonth: '2026-02',
        amountAgorot: 14000,
        createdAt: '2026-02-01'
      },
      {
        id: 'pay-1',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        apartmentId: 'apt-1',
        ownerAccountId: 'own-single-debt',
        effectiveMonth: '2026-01',
        amountAgorot: 14000,
        createdAt: '2026-01-05'
      }
    ];

    const debtPreview = computeOwnershipSettlementPreview({
      apartment: apt1,
      departingOwner: debtOwner,
      allApartments: [apt1],
      rates,
      ledgerEntries: debtEntries,
      occupancyRecords: [],
      ownershipRecords: debtOwnership,
      transitionDate: '2026-03-01'
    });

    assert.ok(debtPreview.openDebtAgorot > 0);
    assert.equal(debtPreview.creditAgorot, 0);
    assert.equal(debtPreview.defaultCreditAction, 'NONE');
    assert.equal(debtPreview.departingEndDate, '2026-02-28');

    // Single-apartment owner with prepaid credit -> REFUND only
    const singleCreditEntries: LedgerEntry[] = [
      {
        id: 'ch-sc1',
        type: 'MONTHLY_CHARGE',
        apartmentId: 'apt-1',
        ownerAccountId: 'own-single-debt',
        effectiveMonth: '2026-01',
        amountAgorot: 14000,
        createdAt: '2026-01-01'
      },
      {
        id: 'pay-sc1',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        apartmentId: 'apt-1',
        ownerAccountId: 'own-single-debt',
        effectiveMonth: '2026-01',
        amountAgorot: 56000,
        createdAt: '2026-01-05'
      }
    ];

    const singleCreditPreview = computeOwnershipSettlementPreview({
      apartment: apt1,
      departingOwner: debtOwner,
      allApartments: [apt1],
      rates,
      ledgerEntries: singleCreditEntries,
      occupancyRecords: [],
      ownershipRecords: debtOwnership,
      transitionDate: '2026-02-01'
    });

    assert.ok(singleCreditPreview.creditAgorot > 0);
    assert.equal(singleCreditPreview.isMultiApartmentOwner, false);
    assert.equal(singleCreditPreview.defaultCreditAction, 'REFUND');
    assert.deepEqual(singleCreditPreview.allowedCreditActions, ['REFUND']);

    // Multi-apartment owner with credit -> defaults to TRANSFER_TO_REMAINING_APARTMENT, also allows REFUND
    const apt2: Apartment = {
      id: 'apt-2',
      apartmentNumber: 2,
      entrance: 'א',
      floor: 1,
      currentOwnerAccountId: 'own-multi',
      isSplit: false,
      currentMultiplier: 1
    };
    const apt3: Apartment = {
      id: 'apt-3',
      apartmentNumber: 3,
      entrance: 'א',
      floor: 2,
      currentOwnerAccountId: 'own-multi',
      isSplit: false,
      currentMultiplier: 1
    };
    const multiOwner: OwnerAccount = {
      id: 'own-multi',
      name: 'משפחת כהן',
      apartmentIds: ['apt-2', 'apt-3'],
      phones: [],
      preferredChannel: 'whatsapp',
      kosherPhone: false,
      authorizedUsers: [],
      isMultipleApartments: true,
      sharedCreditBalanceAgorot: 0
    };
    const multiOwnership: OwnershipHistoryRecord[] = [
      {
        id: 'oh-m1',
        apartmentId: 'apt-2',
        ownerAccountId: 'own-multi',
        ownerName: 'משפחת כהן',
        startDate: '2026-01-01',
        endDate: null,
        createdAdminEmail: 'admin@test'
      },
      {
        id: 'oh-m2',
        apartmentId: 'apt-3',
        ownerAccountId: 'own-multi',
        ownerName: 'משפחת כהן',
        startDate: '2026-01-01',
        endDate: null,
        createdAdminEmail: 'admin@test'
      }
    ];
    const multiEntries: LedgerEntry[] = [
      {
        id: 'pay-m1',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        apartmentId: 'apt-2',
        ownerAccountId: 'own-multi',
        effectiveMonth: '2026-01',
        amountAgorot: 100000,
        createdAt: '2026-01-02'
      }
    ];

    const multiPreview = computeOwnershipSettlementPreview({
      apartment: apt2,
      departingOwner: multiOwner,
      allApartments: [apt2, apt3],
      rates,
      ledgerEntries: multiEntries,
      occupancyRecords: [],
      ownershipRecords: multiOwnership,
      transitionDate: '2026-02-01'
    });

    assert.equal(multiPreview.isMultiApartmentOwner, true);
    assert.equal(multiPreview.remainingApartments.length, 1);
    assert.equal(multiPreview.remainingApartments[0].id, 'apt-3');
    assert.ok(multiPreview.creditAgorot > 0);
    assert.equal(multiPreview.defaultCreditAction, 'TRANSFER_TO_REMAINING_APARTMENT');
    assert.deepEqual(multiPreview.allowedCreditActions, ['TRANSFER_TO_REMAINING_APARTMENT', 'REFUND']);
  });

  await t.test('2. apartment X-ray combines ownership, charges, payments, cancellations, refunds, split/cancel-split, occupancy and service calls', () => {
    const apt9: Apartment = {
      id: 'apt-9',
      apartmentNumber: 9,
      entrance: 'ב',
      floor: 2,
      currentOwnerAccountId: 'own-9',
      isSplit: true,
      units: [
        { id: 'u1', name: '9א' },
        { id: 'u2', name: '9ב' }
      ],
      currentMultiplier: 2
    };

    const ownersById: Record<string, OwnerAccount> = {
      'own-9': {
        id: 'own-9',
        name: 'דוד כהן',
        apartmentIds: ['apt-9'],
        phones: [],
        preferredChannel: 'whatsapp',
        kosherPhone: false,
        authorizedUsers: [],
        isMultipleApartments: false,
        sharedCreditBalanceAgorot: 0
      }
    };

    const ledgerEntries: LedgerEntry[] = [
      {
        id: 'l1',
        type: 'MONTHLY_CHARGE',
        apartmentId: 'apt-9',
        ownerAccountId: 'own-9',
        effectiveMonth: '2026-01',
        amountAgorot: 28000,
        date: '2026-01-01',
        createdAt: '2026-01-01'
      },
      {
        id: 'l2',
        type: 'SPECIAL_CHARGE',
        apartmentId: 'apt-9',
        ownerAccountId: 'own-9',
        effectiveMonth: '2026-02',
        amountAgorot: 50000,
        description: 'זיפות גג',
        date: '2026-02-01',
        createdAt: '2026-02-01'
      },
      {
        id: 'l3',
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        apartmentId: 'apt-9',
        ownerAccountId: 'own-9',
        effectiveMonth: '2026-01',
        amountAgorot: 100000,
        date: '2026-02-05',
        createdAt: '2026-02-05'
      },
      {
        id: 'l4',
        type: 'PAYMENT_CANCELLATION',
        apartmentId: 'apt-9',
        ownerAccountId: 'own-9',
        effectiveMonth: '2026-01',
        amountAgorot: 10000,
        cancellationReason: 'שגיאת הקלדה',
        createdAt: '2026-02-06'
      },
      {
        id: 'l5',
        type: 'REFUND',
        apartmentId: 'apt-9',
        ownerAccountId: 'own-9',
        effectiveMonth: '2026-03',
        amountAgorot: 12000,
        description: 'החזר יתרת זכות',
        createdAt: '2026-03-01'
      }
    ];

    const ownershipRecords: OwnershipHistoryRecord[] = [
      {
        id: 'own-h1',
        apartmentId: 'apt-9',
        ownerAccountId: 'own-9',
        ownerName: 'דוד כהן',
        startDate: '2020-01-01',
        endDate: null,
        createdAdminEmail: 'admin@test'
      }
    ];

    const occupancyRecords: OccupancyHistoryRecord[] = [
      {
        id: 'occ-1',
        apartmentId: 'apt-9',
        unitId: 'u2',
        unitName: '9ב',
        status: 'EMPTY',
        startDate: '2025-06-01',
        endDate: '2025-09-30',
        createdAdminEmail: 'admin@test'
      }
    ];

    const auditLogs: AuditLogEntry[] = [
      {
        id: 'aud-1',
        adminEmail: 'admin@test',
        adminUid: 'u-admin',
        action: 'SPLIT_APARTMENT',
        entityType: 'apartments',
        entityId: 'apt-9',
        details: 'פיצול דירה 9 ליחידות 9א ו-9ב',
        timestamp: '2024-03-01T10:00:00Z'
      },
      {
        id: 'aud-2',
        adminEmail: 'admin@test',
        adminUid: 'u-admin',
        action: 'CANCEL_SPLIT_APARTMENT',
        entityType: 'apartments',
        entityId: 'apt-9',
        details: 'ביטול פיצול זמני',
        timestamp: '2024-09-01T10:00:00Z'
      }
    ];

    const serviceCalls: ServiceCall[] = [
      {
        id: 'sc-1',
        description: 'נזילה בחדר מדרגות',
        entrance: 'ב',
        location: 'קומה 2',
        status: 'IN_PROGRESS',
        openedByEmail: 'cohen@test',
        openedByName: 'דוד כהן',
        ownerAccountId: 'own-9',
        apartmentNumber: 9,
        meTooUserIds: [],
        meTooCount: 0,
        createdAt: '2026-03-10T09:00:00Z',
        updatedAt: '2026-03-10T09:00:00Z'
      }
    ];

    const result = buildApartmentXRayTimeline({
      apartment: apt9,
      ownersById,
      ledgerEntries,
      ownershipRecords,
      occupancyRecords,
      auditLogs,
      serviceCalls
    });

    const types = new Set(result.timeline.map((e) => e.type));
    assert.ok(types.has('OWNERSHIP'));
    assert.ok(types.has('CHARGE'));
    assert.ok(types.has('SPECIAL_CHARGE'));
    assert.ok(types.has('PAYMENT'));
    assert.ok(types.has('CANCELLATION'));
    assert.ok(types.has('REFUND'));
    assert.ok(types.has('SPLIT_EVENT'));
    assert.ok(types.has('OCCUPANCY'));
    assert.ok(types.has('SERVICE_CALL'));

    assert.equal(result.stats.totalChargedAgorot, 78000);
    assert.equal(result.stats.totalPaidAgorot, 100000);
    assert.equal(result.stats.totalRefundedAgorot, 12000);
    assert.equal(result.stats.balanceAgorot, 10000);
    assert.equal(result.stats.splitEventsCount, 2);
    assert.equal(result.stats.occupancyPeriodsCount, 1);
    assert.equal(result.stats.totalServiceCalls, 1);

    // Reverse chronological order check (newest first)
    assert.ok(result.timeline[0].date >= result.timeline[result.timeline.length - 1].date);
  });

  await t.test('3. service call status change builds deduplicated notification event for opener + me-too users and returns null if status unchanged', () => {
    const call: ServiceCall = {
      id: 'sc-42',
      description: 'נורה שרופה בלובי',
      entrance: 'א',
      location: 'לובי כניסה',
      status: 'IN_PROGRESS',
      openedByEmail: 'opener@example.com',
      openedByName: 'משה',
      ownerAccountId: 'own-1',
      meTooUserIds: ['OPENER@example.com', 'neighbor1@example.com', 'neighbor2@example.com', 'neighbor1@example.com'],
      meTooCount: 2,
      createdAt: '2026-10-01T10:00:00Z',
      updatedAt: '2026-10-02T10:00:00Z'
    };

    // No status change -> no notification event
    const noChange = buildServiceCallStatusNotificationEvent({
      serviceCall: call,
      previousStatus: 'IN_PROGRESS',
      newStatus: 'IN_PROGRESS',
      updatedBy: 'admin@test',
      updatedAt: '2026-10-03T12:00:00Z'
    });
    assert.equal(noChange, null);

    // Status change IN_PROGRESS -> DONE -> deduplicated 3 recipients (1 OPENER + 2 ME_TOO)
    const event = buildServiceCallStatusNotificationEvent({
      serviceCall: { ...call, status: 'DONE' },
      previousStatus: 'IN_PROGRESS',
      newStatus: 'DONE',
      updatedBy: 'admin@test',
      updatedAt: '2026-10-03T12:00:00Z',
      emailToOwnerAccountId: {
        'neighbor1@example.com': 'own-2',
        'neighbor2@example.com': 'own-3'
      }
    });

    assert.ok(event);
    assert.equal(event.type, 'service-call-updated');
    assert.equal(event.status, 'PENDING');
    assert.equal(event.payload.statusHebrew, 'הושלם');
    assert.equal(event.recipients.length, 3);
    assert.equal(event.recipients[0].email, 'opener@example.com');
    assert.equal(event.recipients[0].role, 'OPENER');
    assert.equal(event.recipients[1].email, 'neighbor1@example.com');
    assert.equal(event.recipients[1].ownerAccountId, 'own-2');
    assert.equal(event.recipients[2].email, 'neighbor2@example.com');
  });

  await t.test('4. building document Cloud Storage filenames are unguessable, allow PDF/images/Office and block traversal/scripts', () => {
    const fPdf = generateUnguessableDocumentFilename('protocol-2026.pdf', 'application/pdf');
    const fDocx = generateUnguessableDocumentFilename(
      'insurance.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    const fXlsx = generateUnguessableDocumentFilename(
      'budget.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );

    assert.notEqual(fPdf, fDocx);
    assert.ok(fPdf.endsWith('.pdf'));
    assert.ok(fDocx.endsWith('.docx'));
    assert.ok(fXlsx.endsWith('.xlsx'));
    assert.ok(isValidDocumentFilename(fPdf));
    assert.ok(isValidDocumentFilename(fDocx));
    assert.ok(isValidDocumentFilename(fXlsx));
    assert.equal(isValidDocumentFilename('../etc/passwd.pdf'), false);
    assert.equal(isValidDocumentFilename('payload.html'), false);
    assert.equal(isValidDocumentFilename('script.exe'), false);
  });

  await t.test('5. dashboard dual-balance reconciliation computes exact match, positive/negative discrepancy, and missing bank import', () => {
    const missing = computeBankReconciliationDiff(850000, null);
    assert.equal(missing.hasBankBalance, false);
    assert.equal(missing.isMatched, true);

    const exact = computeBankReconciliationDiff(641235, 641235);
    assert.equal(exact.hasBankBalance, true);
    assert.equal(exact.isMatched, true);
    assert.equal(exact.differenceAgorot, 0);

    const sysHigher = computeBankReconciliationDiff(661235, 641235);
    assert.equal(sysHigher.isMatched, false);
    assert.equal(sysHigher.differenceAgorot, 20000);

    const bankHigher = computeBankReconciliationDiff(621235, 641235);
    assert.equal(bankHigher.isMatched, false);
    assert.equal(bankHigher.differenceAgorot, -20000);
  });
});
