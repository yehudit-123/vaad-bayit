import express from 'express';
import type { RateRecord, LedgerEntry } from '../../src/types/index';
import { isProductionEnv } from './runtimeEnv';
import { refuseOnLiveDatabase } from './dataMode';
import { HISTORY_START_DATE, HISTORY_START_LABEL, HISTORY_START_MONTH, HISTORY_START_YEAR } from '../../src/domain/historyStart';
import { addMonths } from '../../src/domain/allocation';
import { israelTodayIso, notAfter, seedTimestamp } from './seedDates';
import { apartmentLabel } from '../../src/domain/apartmentLabel';

export const SEED_CHUNK_SIZE = 175; // 175 entries * 2 writes = 350 writes per batch (strictly under 500 max limit)

/** Demo seeding: development on the emulators only (never production, never the live database). */
export function checkDevSeedAllowed(res: express.Response): boolean {
  if (isProductionEnv()) {
    res.status(404).json({ error: 'not_found', message: 'נתיב פיתוח אינו זמין בסביבת הייצור' });
    return false;
  }
  return !refuseOnLiveDatabase(res);
}

/**
 * The demo building's rate history. Only the part from the history start is seeded: the rate in
 * effect at the history start becomes the first rate record (one record per month, unique ids).
 */
const SEED_RATE_SCHEDULE: Array<{ from: string; amountAgorot: number; reason: string }> = [
  { from: '2024-01', amountAgorot: 14000, reason: 'תעריף בסיס' }
];

/** The demo rate in effect in a month (the seeded payments use exactly the system's charge). */
export function seedRateFor(month: string): number {
  let amount = SEED_RATE_SCHEDULE[0].amountAgorot;
  for (const r of SEED_RATE_SCHEDULE) if (r.from <= month) amount = r.amountAgorot;
  return amount;
}

function seedRates(adminEmail: string, now: string): RateRecord[] {
  const byMonth = new Map<string, RateRecord>();
  for (const r of SEED_RATE_SCHEDULE) {
    const effectiveMonth = r.from < HISTORY_START_MONTH ? HISTORY_START_MONTH : r.from;
    const reason = effectiveMonth === HISTORY_START_MONTH ? `תעריף בתחילת היסטוריית המערכת (${HISTORY_START_LABEL})` : r.reason;
    byMonth.set(effectiveMonth, { id: `rate-${effectiveMonth}`, effectiveMonth, amountAgorot: seedRateFor(effectiveMonth), reason, approvedByAdmin: adminEmail, createdAt: now });
  }
  return [...byMonth.values()].sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth));
}

/** Demo owners without an email address: they get only the phone channel. */
export const NO_EMAIL_DEMO_APARTMENTS = new Set([13, 19]);

export function getSeedBuildingData(adminEmail: string) {
  const now = new Date().toISOString();

  const ratesData: RateRecord[] = seedRates(adminEmail, now);

  const ownersList: any[] = [
    {
      id: 'owner-admin',
      name: 'רונית כץ (ניהול הוועד)',
      apartmentNumbers: [1],
      isMultipleApartments: false,
      authorizedUsers: [{ email: adminEmail, fullName: 'רונית כץ', relationship: 'בעלים' }],
      phones: ['054-0000001'],
      phoneType: 'smartphone',
      role: 'ADMIN',
      sharedCreditBalanceAgorot: 0
    },
    {
      id: 'owner-cohen-split-multi',
      name: 'ישראל ושרה כהן (בעלי 2 דירות מפוצלות)',
      apartmentNumbers: [9, 20],
      isMultipleApartments: true,
      authorizedUsers: [
        { email: 'israel.cohen.demo@example.com', fullName: 'ישראל כהן', relationship: 'בעל' },
        { email: 'sarah.cohen.demo@example.com', fullName: 'שרה כהן', relationship: 'אישה' }
      ],
      phones: ['050-0000001', '050-0000002'],
      phoneType: 'smartphone',
      role: 'OWNER',
      sharedCreditBalanceAgorot: 0
    },
    {
      id: 'owner-biton-multi',
      name: 'שלמה ומזל ביטון (דירות 3 ו-4)',
      apartmentNumbers: [3, 4],
      isMultipleApartments: true,
      authorizedUsers: [{ email: 'shlomo.biton.demo@example.com', fullName: 'שלמה ביטון', relationship: 'בעלים' }],
      phones: ['050-0000003'],
      phoneType: 'smartphone',
      role: 'OWNER',
      sharedCreditBalanceAgorot: 0
    },
    {
      id: 'owner-levi-kosher',
      name: 'משה ורחל לוי (דירה מפוצלת ב׳-5)',
      apartmentNumbers: [11],
      isMultipleApartments: false,
      authorizedUsers: [{ email: 'moshe.levi.demo@example.com', fullName: 'משה לוי', relationship: 'בעלים' }],
      phones: ['052-0000001'],
      phoneType: 'kosher_or_landline',
      role: 'OWNER',
      sharedCreditBalanceAgorot: 0
    },
    {
      id: 'owner-avraham',
      name: 'דוד אברהם (דירה מפוצלת ג׳-2)',
      apartmentNumbers: [14],
      isMultipleApartments: false,
      authorizedUsers: [{ email: 'david.avraham.demo@example.com', fullName: 'דוד אברהם', relationship: 'בעלים' }],
      phones: ['03-0000001'],
      phoneType: 'kosher_or_landline', // landline: voice messages
      role: 'OWNER',
      sharedCreditBalanceAgorot: 0
    },
    {
      id: 'owner-apt-2',
      name: 'משפחת גולדשטיין (בחוב פיגורים)',
      apartmentNumbers: [2],
      isMultipleApartments: false,
      authorizedUsers: [{ email: 'goldstein2@example.com', fullName: 'אברהם גולדשטיין', relationship: 'בעלים' }],
      phones: ['050-0000004'],
      phoneType: 'smartphone',
      role: 'OWNER',
      sharedCreditBalanceAgorot: 0
    },
    {
      id: 'owner-apt-7',
      name: 'משפחת מזרחי (שולם מראש)',
      apartmentNumbers: [7],
      isMultipleApartments: false,
      authorizedUsers: [{ email: 'mizrahi7@example.com', fullName: 'יצחק מזרחי', relationship: 'בעלים' }],
      phones: ['050-0000005'],
      phoneType: 'smartphone',
      role: 'OWNER',
      sharedCreditBalanceAgorot: 0
    },
    {
      id: 'owner-apt-10',
      name: 'משפחת אשכנזי (בחוב פיגורים)',
      apartmentNumbers: [10],
      isMultipleApartments: false,
      authorizedUsers: [{ email: 'ashkenazi10@example.com', fullName: 'יוסף אשכנזי', relationship: 'בעלים' }],
      phones: ['050-0000006'],
      phoneType: 'smartphone',
      role: 'OWNER',
      sharedCreditBalanceAgorot: 0
    },
    {
      id: 'owner-apt-15',
      name: 'משפחת פרידמן (תשלום חלקי)',
      apartmentNumbers: [15],
      isMultipleApartments: false,
      authorizedUsers: [{ email: 'friedman15@example.com', fullName: 'דני פרידמן', relationship: 'בעלים' }],
      phones: ['055-0000001'],
      phoneType: 'kosher_or_landline', // kosher mobile: voice messages
      role: 'OWNER',
      sharedCreditBalanceAgorot: 0
    },
    {
      id: 'owner-apt-16',
      name: 'משפחת חדד (הוראת קבע)',
      apartmentNumbers: [16],
      isMultipleApartments: false,
      authorizedUsers: [{ email: 'hadad16@example.com', fullName: 'מיכאל חדד', relationship: 'בעלים' }],
      phones: ['050-0000007'],
      phoneType: 'smartphone',
      role: 'OWNER',
      standingOrder: { active: true, amountAgorot: 14000, billingDay: 28 },
      sharedCreditBalanceAgorot: 0
    },
    {
      id: 'owner-apt-18',
      name: 'משפחת רוזנברג (הוראת קבע)',
      apartmentNumbers: [18],
      isMultipleApartments: false,
      authorizedUsers: [{ email: 'rosenberg18@example.com', fullName: 'בנימין רוזנברג', relationship: 'בעלים' }],
      phones: ['050-0000008'],
      phoneType: 'smartphone',
      role: 'OWNER',
      standingOrder: { active: true, amountAgorot: 14000, billingDay: 28 },
      sharedCreditBalanceAgorot: 0
    }
  ];

  const aptToOwnerMap: Record<number, string> = {};
  ownersList.forEach((o) => {
    o.apartmentNumbers.forEach((num: number) => {
      aptToOwnerMap[num] = o.id;
    });
  });

  const otherFamilies = [
    { num: 5, name: 'דהן' },
    { num: 6, name: 'אזולאי' },
    { num: 8, name: 'מלכה' },
    { num: 12, name: 'ברקוביץ' },
    { num: 13, name: 'אוחיון' },
    { num: 17, name: 'שטרן' },
    { num: 19, name: 'סולומון' },
    { num: 21, name: 'אלבז' }
  ];

  for (const f of otherFamilies) {
    const ownerId = `owner-apt-${f.num}`;
    ownersList.push({
      id: ownerId,
      name: `משפחת ${f.name}`,
      apartmentNumbers: [f.num],
      isMultipleApartments: false,
      // Demo mix (SPEC A9): two owners without email (phone channel only), one on a landline.
      authorizedUsers: NO_EMAIL_DEMO_APARTMENTS.has(f.num)
        ? []
        : [{ email: `resident${f.num}@example.com`, fullName: `דייר דירה ${apartmentLabel({ apartmentNumber: f.num })}`, relationship: 'בעלים' }],
      phones: [f.num === 13 ? '03-0000002' : `050-${String(2000000 + f.num).slice(1)}`],
      phoneType: f.num === 13 || f.num === 19 ? 'kosher_or_landline' : 'smartphone',
      role: 'OWNER',
      sharedCreditBalanceAgorot: 0
    });
    aptToOwnerMap[f.num] = ownerId;
  }

  return { now, ratesData, ownersList, aptToOwnerMap };
}

export function getSeedLedgerEntries(adminEmail: string, targetMonthOverride?: string, todayOverride?: string): LedgerEntry[] {
  const { aptToOwnerMap } = getSeedBuildingData(adminEmail);
  const nowParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric',
    month: '2-digit'
  }).formatToParts(new Date());
  const nowY = nowParts.find((p) => p.type === 'year')?.value || '2026';
  const nowM = nowParts.find((p) => p.type === 'month')?.value || '11';
  const targetMonth =
    targetMonthOverride && /^\d{4}-\d{2}$/.test(targetMonthOverride)
      ? targetMonthOverride
      : `${nowY}-${nowM}`;

  // No payment is dated in the future (QA 2026-12-06 #5). "Today" is the real date in Asia/Jerusalem,
  // or the 15th of an overridden target month (tests), or an explicit override.
  const today =
    todayOverride && /^\d{4}-\d{2}-\d{2}$/.test(todayOverride)
      ? todayOverride
      : targetMonthOverride ? `${targetMonth}-15` : israelTodayIso();
  const nowIso = targetMonthOverride || todayOverride ? `${today}T23:59:59.000Z` : new Date().toISOString();
  // A month's fee is paid on the 5th of that month; the fees for the current and next month are
  // paid at the start of the current month (one month ahead). Never after today.
  const paidOn = (month: string, day = '05') => notAfter(`${month < targetMonth ? month : targetMonth}-${day}`, today);
  const stamp = (date: string, time: string) => seedTimestamp(date, time, nowIso);

  // SPEC A5: every owner must be paid one month ahead, so regular payers pay through NEXT month.
  const nextMonth = addMonths(targetMonth, 1);
  const [endY, endM] = nextMonth.split('-').map(Number);
  const months: string[] = [];
  const startM = Number(HISTORY_START_MONTH.slice(5, 7));
  for (let y = HISTORY_START_YEAR; y <= endY; y++) {
    const maxM = y === endY ? endM : 12;
    for (let m = y === HISTORY_START_YEAR ? startM : 1; m <= maxM; m++) {
      months.push(`${y}-${String(m).padStart(2, '0')}`);
    }
  }

  // A realistic picture from the history start (every payment equals the system's charge for
  // that month, so nobody gets accidental credit):
  // - most owners paid every month up to and including NEXT month (one month ahead, SPEC A5);
  // - arrears: apt 2 = 5 months, apt 10 = 3 months, apt 15 = half of the current month + next month;
  // - apts 16 & 18 = standing orders: EXPECTED for the current month, and next month waits for
  //   the standing order ("ממתין להוראת קבע", not arrears);
  // - one small prepayment: apt 7 paid 3 months beyond next month (well under the 12-month limit).
  // Every owner starts with a zero balance at the history start (no opening balances).
  const STANDING_ORDER_APTS = [1, 16, 18];
  const apt2SkipFrom = months[Math.max(0, months.length - 5)];
  const apt10SkipFrom = months[Math.max(0, months.length - 3)];
  const PREPAID_MONTHS_APT_7 = 3;

  const entries: LedgerEntry[] = [];

  for (let aptNum = 1; aptNum <= 21; aptNum++) {
    const aptId = `apt-${aptNum}`;
    const ownerId = aptToOwnerMap[aptNum];
    const isSplitApt = [9, 11, 14, 20].includes(aptNum);

    for (const m of months) {
      const baseRate = seedRateFor(m);
      let multiplier = 1;
      if (isSplitApt) {
        if (aptNum === 11 && m >= '2026-05') {
          multiplier = 1;
        } else {
          multiplier = 2;
        }
      }
      const requiredAmount = baseRate * multiplier;

      if (aptNum === 2 && m >= apt2SkipFrom) continue;
      if (aptNum === 10 && m >= apt10SkipFrom) continue;

      // Not paid yet for next month: apt 15 (in arrears) and the standing-order apartments.
      if ((aptNum === 15 || aptNum === 16 || aptNum === 18) && m === nextMonth) continue;

      if (aptNum === 15 && m === targetMonth) {
        entries.push({
          id: `pay_${aptId}_${m}`,
          type: 'PAYMENT',
          paymentStatus: 'CONFIRMED',
          ownerAccountId: ownerId,
          apartmentId: aptId,
          effectiveMonth: m,
          date: paidOn(m),
          amountAgorot: Math.round(requiredAmount / 2),
          paymentMethod: 'BANK_TRANSFER',
          paymentReference: 'העברה חלקית 5541',
          description: `תשלום חלקי דמי ועד ${m.slice(5)}/${m.slice(0, 4)}`,
          createdAt: stamp(paidOn(m), '10:00:00'),
          createdByAdmin: adminEmail
        });
        continue;
      }

      if ((aptNum === 16 || aptNum === 18) && m === targetMonth) {
        entries.push({
          id: `pay_exp_${aptId}_${m}`,
          type: 'PAYMENT',
          paymentStatus: 'EXPECTED',
          ownerAccountId: ownerId,
          apartmentId: aptId,
          effectiveMonth: m,
          date: notAfter(`${m}-01`, today),
          amountAgorot: requiredAmount,
          paymentMethod: 'STANDING_ORDER',
          paymentReference: 'הוראת קבע צפויה ל-28 לחודש',
          description: 'הוראת קבע שוטפת צפויה',
          createdAt: stamp(notAfter(`${m}-01`, today), '08:00:00'),
          createdByAdmin: adminEmail
        });
        continue;
      }

      entries.push({
        id: `pay_${aptId}_${m}`,
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        ownerAccountId: ownerId,
        apartmentId: aptId,
        effectiveMonth: m,
        date: paidOn(m),
        amountAgorot: requiredAmount,
        paymentMethod: STANDING_ORDER_APTS.includes(aptNum) ? 'STANDING_ORDER' : 'BANK_TRANSFER',
        paymentReference: `אסמכתא-${aptNum}-${m.replace('-', '')}`,
        description: `תשלום דמי ועד חודש ${m}`,
        createdAt: stamp(paidOn(m), '12:00:00'),
        createdByAdmin: adminEmail
      });
    }

    if (aptNum === 7) {
      entries.push({
        id: `pay_advance_${aptId}_${targetMonth}`,
        type: 'PAYMENT',
        paymentStatus: 'CONFIRMED',
        ownerAccountId: ownerId,
        apartmentId: aptId,
        effectiveMonth: targetMonth,
        date: paidOn(targetMonth, '10'),
        amountAgorot: PREPAID_MONTHS_APT_7 * seedRateFor(targetMonth),
        paymentMethod: 'BANK_TRANSFER',
        paymentReference: `מקדמה-7-${targetMonth.replace('-', '')}`,
        description: `תשלום מראש עבור ${PREPAID_MONTHS_APT_7} חודשים`,
        createdAt: stamp(paidOn(targetMonth, '10'), '09:00:00'),
        createdByAdmin: adminEmail
      });
    }
  }

  return entries;
}

/** Demo numbering per entrance (SPEC A3): א 1-6, ב 1-6, ג 1-9. */
export function seedEntranceNumber(aptNum: number): number {
  if (aptNum <= 6) return aptNum;
  if (aptNum <= 12) return aptNum - 6;
  return aptNum - 12;
}

function seedUnits(entrance: 'א' | 'ב' | 'ג', entranceNumber: number) {
  return (['a', 'b'] as const).map((letter, i) => ({
    id: `unit-${i + 1}`,
    letter,
    name: apartmentLabel({ entrance, entranceNumber }, letter)
  }));
}

export function getCompleteSeedDataset(adminEmail: string) {
  const { now, ratesData, ownersList, aptToOwnerMap } = getSeedBuildingData(adminEmail);
  const apartments: any[] = [];
  const occupancyRecords: any[] = [];
  const ownershipRecords: any[] = [];

  for (let aptNum = 1; aptNum <= 21; aptNum++) {
    let entrance: 'א' | 'ב' | 'ג' = 'א';
    let floor = 1;
    let isSplit = false;
    let units: { id: string; name: string; letter: 'a' | 'b' }[] | null = null;
    let currentMultiplier = 1;

    if (aptNum <= 6) {
      entrance = 'א';
      floor = Math.ceil(aptNum / 2);
    } else if (aptNum <= 12) {
      entrance = 'ב';
      const local = aptNum - 6;
      floor = Math.ceil(local / 2);
      if (aptNum === 9 || aptNum === 11) {
        isSplit = true;
        units = seedUnits(entrance, seedEntranceNumber(aptNum));
        currentMultiplier = aptNum === 11 ? 1 : 2;
      }
    } else {
      entrance = 'ג';
      const local = aptNum - 12;
      floor = Math.ceil(local / 3);
      if (aptNum === 14 || aptNum === 20) {
        isSplit = true;
        units = seedUnits(entrance, seedEntranceNumber(aptNum));
        currentMultiplier = 2;
      }
    }

    const aptId = `apt-${aptNum}`;
    const ownerId = aptToOwnerMap[aptNum];
    const ownerObj = ownersList.find((o) => o.id === ownerId);

    apartments.push({
      id: aptId,
      apartmentNumber: aptNum,
      entrance,
      entranceNumber: seedEntranceNumber(aptNum),
      floor,
      currentOwnerAccountId: ownerId,
      isSplit,
      splitEffectiveMonth: isSplit ? HISTORY_START_MONTH : null,
      units,
      currentMultiplier,
      notes: isSplit ? `דירה מפוצלת לשתי יחידות (${units![0].name}, ${units![1].name})` : '',
      createdAt: now,
      updatedAt: now
    });

    ownershipRecords.push({
      id: `own-${aptId}-${HISTORY_START_YEAR}`,
      apartmentId: aptId,
      ownerAccountId: ownerId,
      ownerName: ownerObj?.name || 'בעלים',
      startDate: `${HISTORY_START_DATE}T00:00:00.000Z`,
      endDate: null,
      transitionReason: `הקמת המערכת - ${HISTORY_START_LABEL}`,
      createdAdminEmail: adminEmail,
      createdAt: now
    });

    if (isSplit && units) {
      if (aptNum === 11) {
        occupancyRecords.push(
          {
            id: `occ-${aptId}-u1`,
            apartmentId: aptId,
            unitId: 'unit-1',
            unitName: units[0].name,
            status: 'OCCUPIED',
            startDate: HISTORY_START_DATE,
            endDate: null,
            notes: 'תפוסה רציפה',
            createdAt: now
          },
          {
            id: `occ-${aptId}-u2-past`,
            apartmentId: aptId,
            unitId: 'unit-2',
            unitName: units[1].name,
            status: 'OCCUPIED',
            startDate: HISTORY_START_DATE,
            endDate: '2026-04-30',
            notes: 'דייר פינה את היחידה בסוף אפריל 2026',
            createdAt: now
          },
          {
            id: `occ-${aptId}-u2-empty`,
            apartmentId: aptId,
            unitId: 'unit-2',
            unitName: units[1].name,
            status: 'EMPTY',
            startDate: '2026-05-01',
            endDate: null,
            notes: 'יחידה ריקה ממאי 2026 (מכפיל דירה ירד ל-1)',
            createdAt: now
          }
        );
      } else {
        for (const u of units) {
          occupancyRecords.push({
            id: `occ-${aptId}-${u.id}`,
            apartmentId: aptId,
            unitId: u.id,
            unitName: u.name,
            status: 'OCCUPIED',
            startDate: HISTORY_START_DATE,
            endDate: null,
            notes: 'תפוסה רציפה',
            createdAt: now
          });
        }
      }
    }
  }

  return {
    apartments,
    owners: ownersList,
    rates: ratesData,
    occupancyRecords,
    ownershipRecords,
    ledgerEntries: getSeedLedgerEntries(adminEmail)
  };
}
