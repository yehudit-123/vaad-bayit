import { adminDb, cleanFirestoreData } from './firebase';
import { getCompleteSeedDataset, getSeedBuildingData } from './seedData';
import { HISTORY_START_MONTH } from '../../src/domain/historyStart';
import { getSeedExpenses, SEED_GARDEN_CLEANING } from './seedExpenses';
import { GARDEN_CLEANING_CATEGORY } from '../../src/domain/bankClassification';
import { apartmentLabel } from '../../src/domain/apartmentLabel';
import { DEMO_BUILDING_IDENTITY, committeeDisplayName } from '../../src/domain/buildingIdentity';
import { DEFAULT_CITY_PRESET } from '../../src/domain/sendRules';
import { refreshBuildingIdentityCache } from './buildingIdentity';

export async function commitPrepareBuildingSeedBatch(adminEmail: string) {
  const { now, ratesData, ownersList } = getSeedBuildingData(adminEmail);
  const { apartments, occupancyRecords, ownershipRecords } = getCompleteSeedDataset(adminEmail);
  const batch = adminDb.batch();

  // 1. Building docs
  const buildingPayload = cleanFirestoreData({
    // Neutral demo identity; the real name, street and city are entered only in the live settings.
    name: DEMO_BUILDING_IDENTITY.name,
    address: DEMO_BUILDING_IDENTITY.address,
    city: DEMO_BUILDING_IDENTITY.city,
    cityLat: DEFAULT_CITY_PRESET.lat,
    cityLon: DEFAULT_CITY_PRESET.lon,
    candleLightingMins: DEFAULT_CITY_PRESET.candleLightingMins,
    entrances: ['א', 'ב', 'ג'],
    activeRateAgorot: 14000,
    effectiveRateFrom: HISTORY_START_MONTH,
    historyStartMonth: HISTORY_START_MONTH,
    bankName: 'מזרחי-טפחות',
    // Demo values only (emulator); the real account is entered by the admin in the building settings.
    bankBranch: '123',
    bankAccountNumber: '456789',
    bankAccountName: committeeDisplayName(DEMO_BUILDING_IDENTITY),
    transparencyEnabled: true,
    quietHoursStart: '21:00',
    quietHoursEnd: '08:00',
    standingOrderAlertDays: 5,
    transitionCutoffDay: 15,
    updatedAt: now
  });
  batch.set(adminDb.collection('building').doc('main'), buildingPayload);
  batch.set(adminDb.collection('buildings').doc('building_main'), buildingPayload);
  refreshBuildingIdentityCache(null);

  // 2. Rates
  for (const r of ratesData) {
    batch.set(adminDb.collection('rates').doc(r.id), cleanFirestoreData({
      ...r,
      approvedByAdmin: adminEmail,
      createdAt: now
    }));
  }

  // 3. Owners
  for (const owner of ownersList) {
    const aptIds = owner.apartmentNumbers.map((n: number) => `apt-${n}`);
    batch.set(adminDb.collection('owner_accounts').doc(owner.id), cleanFirestoreData({
      id: owner.id,
      name: owner.name,
      apartmentIds: aptIds,
      isMultipleApartments: owner.isMultipleApartments,
      authorizedUsers: owner.authorizedUsers,
      phones: owner.phones,
      phoneType: owner.phoneType,
      standingOrder: owner.standingOrder || null,
      sharedCreditBalanceAgorot: owner.sharedCreditBalanceAgorot,
      createdAt: now,
      updatedAt: now
    }));

    for (const u of owner.authorizedUsers || []) {
      batch.set(adminDb.collection('authorized_users').doc(u.email.toLowerCase()), cleanFirestoreData({
        email: u.email.toLowerCase(),
        role: owner.role,
        ownerAccountId: owner.id,
        fullName: u.fullName,
        phone: owner.phones[0] || '',
        updatedAt: now
      }));
    }
  }

  // 4. Apartments, Ownership & Occupancy
  for (const apt of apartments) {
    batch.set(adminDb.collection('apartments').doc(apt.id), cleanFirestoreData(apt));
  }

  for (const ownRec of ownershipRecords) {
    const cleanOwn = cleanFirestoreData(ownRec);
    batch.set(adminDb.collection('ownership_history').doc(`own-${ownRec.apartmentId}`), cleanOwn);
    batch.set(adminDb.collection('apartments').doc(ownRec.apartmentId).collection('ownership_history').doc('initial'), cleanOwn);
  }

  for (const occRec of occupancyRecords) {
    const cleanOcc = cleanFirestoreData(occRec);
    batch.set(adminDb.collection('occupancy_history').doc(occRec.id), cleanOcc);
    if (occRec.apartmentId === 'apt-11' && occRec.unitId === 'unit-2') {
      if (occRec.status === 'EMPTY') {
        batch.set(adminDb.collection('apartments').doc('apt-11').collection('occupancy_history').doc('u2'), cleanOcc);
      }
    } else if (occRec.apartmentId === 'apt-11' && occRec.unitId === 'unit-1') {
      batch.set(adminDb.collection('apartments').doc('apt-11').collection('occupancy_history').doc('u1'), cleanOcc);
    } else {
      batch.set(adminDb.collection('apartments').doc(occRec.apartmentId).collection('occupancy_history').doc(occRec.unitId), cleanOcc);
    }
  }

  // 5. Initial Demo Service Calls, Announcements, and Default Bank Mapping Rules in Firestore
  batch.set(adminDb.collection('service_calls').doc('call_demo_1'), cleanFirestoreData({
    id: 'call_demo_1',
    description: 'מנורה שרופה בלובי קומה 2 ליד המעלית',
    entrance: 'ב',
    location: 'קומה 2 ליד המעלית',
    openedByEmail: 'demo.owner@example.com',
    openedByName: 'דוד כהן',
    ownerAccountId: 'owner-cohen-split-multi',
    apartmentNumber: 9,
    apartmentLabel: apartmentLabel({ apartmentNumber: 9 }),
    status: 'IN_PROGRESS',
    meTooCount: 2,
    meTooUserIds: ['user1@example.com', 'user2@example.com'],
    createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    updatedAt: new Date(Date.now() - 86400000).toISOString()
  }));
  batch.set(adminDb.collection('service_calls').doc('call_demo_2'), cleanFirestoreData({
    id: 'call_demo_2',
    description: 'ידית דלת הכניסה הראשית משוחררת מעט ודרוש הידוק ברגים',
    entrance: 'א',
    location: 'דלת כניסה ראשית',
    openedByEmail: 'sarah@example.com',
    openedByName: 'שרה לוי',
    ownerAccountId: 'owner-admin',
    apartmentNumber: 1,
    apartmentLabel: apartmentLabel({ apartmentNumber: 1 }),
    status: 'NEW',
    meTooCount: 1,
    meTooUserIds: ['sarah@example.com'],
    createdAt: new Date(Date.now() - 86400000 * 4).toISOString()
  }));

  batch.set(adminDb.collection('announcements').doc('ann_demo_1'), cleanFirestoreData({
    id: 'ann_demo_1',
    title: 'בדיקת תקינות מערכת כיבוי אש שנתית ביום שלישי הקרוב',
    content: 'דיירים יקרים, ביום שלישי הקרוב בין השעות 10:00 ל-14:00 תתבצע בדיקת תקינות מערכת כיבוי אש וספרינקלרים בבניין על ידי חברה מוסמכת. ייתכן שיישמעו אזעקות קצרות לצורכי כיול. אין צורך להישאר בדירות.',
    priority: 'NORMAL',
    pinned: true,
    authorName: 'ניהול ועד הבית',
    publishedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    createdAt: new Date(Date.now() - 86400000 * 2).toISOString()
  }));
  batch.set(adminDb.collection('announcements').doc('ann_demo_2'), cleanFirestoreData({
    id: 'ann_demo_2',
    title: 'איטום הגג וניקוי המרזבים לחורף הושלמו בהצלחה',
    content: 'שמחים לעדכן כי עבודות זיפות ואיטום הגג, וכן פתיחת וניקוי כל המרזבים בכל שלוש הכניסות (א׳, ב׳, ג׳) הושלמו בהתאם ללוח הזמנים. אנו מודים לכל הדיירים על שיתוף הפעולה.',
    priority: 'NORMAL',
    pinned: false,
    authorName: 'ועד הבית',
    publishedAt: new Date(Date.now() - 86400000 * 10).toISOString(),
    createdAt: new Date(Date.now() - 86400000 * 10).toISOString()
  }));

  batch.set(adminDb.collection('bank_mapping_rules').doc('rule_bank_fee'), cleanFirestoreData({
    id: 'rule_bank_fee',
    pattern: 'עמלת פעולה בערוץ ישיר',
    matchType: 'CONTAINS',
    targetType: 'EXPENSE_CATEGORY',
    targetId: 'עמלות בנק',
    targetLabel: 'עמלות בנק',
    createdAt: now
  }));
  batch.set(adminDb.collection('bank_mapping_rules').doc('rule_bit_cohen'), cleanFirestoreData({
    id: 'rule_bit_cohen',
    pattern: 'ביט',
    matchType: 'CONTAINS',
    targetType: 'APARTMENT',
    targetId: 'apt-9',
    targetLabel: 'דירה 9 (משפחת כהן)',
    createdAt: now
  }));

  // 6. Demo recurring expense (gardening and cleaning: one supplier, ₪2,000 a month) + monthly expenses
  batch.set(adminDb.collection('recurring_expenses').doc(SEED_GARDEN_CLEANING.recurringExpenseId), cleanFirestoreData({
    id: SEED_GARDEN_CLEANING.recurringExpenseId,
    title: SEED_GARDEN_CLEANING.title,
    category: GARDEN_CLEANING_CATEGORY,
    expectedAmountAgorot: SEED_GARDEN_CLEANING.amountAgorot,
    expectedDayOfMonth: SEED_GARDEN_CLEANING.dayOfMonth,
    active: true,
    createdAt: now,
    updatedAt: now
  }));

  await batch.commit();

  // Monthly demo expenses from the history start (several hundred): their own batches, within
  // Firestore's 500 writes per batch.
  const sampleExpenses = getSeedExpenses(adminEmail, now);
  for (let i = 0; i < sampleExpenses.length; i += 400) {
    const expBatch = adminDb.batch();
    for (const exp of sampleExpenses.slice(i, i + 400)) {
      expBatch.set(adminDb.collection('expenses').doc(exp.id), cleanFirestoreData(exp));
    }
    await expBatch.commit();
  }
  return { now, ownersList };
}
