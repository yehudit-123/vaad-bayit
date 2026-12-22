import type { DocumentReference } from 'firebase-admin/firestore';
import { adminDb, cleanFirestoreData } from './firebase';
import { apartmentLabel, unitLabel } from '../../src/domain/apartmentLabel';
import { isPhoneType } from '../../src/domain/israeliPhone';
import type { OwnerAccount } from '../../src/types/index';

/**
 * Excel data import (POST /api/ledger/batch-import), SPEC A6.
 *
 * 1. validateImportPayload: the browser's validation is not trusted. Every amount must be whole
 *    agorot, every month and date well formed, every apartment and email valid.
 * 2. planImport: reads the apartments and owners once and builds every write in memory with
 *    deterministic ids, so a corrected file can be imported again without duplicates.
 * 3. commitImportPlan: writes in Firestore transactions of bounded size. Each transaction
 *    carries its own audit entry, so a part that was written is always in the audit log, and
 *    payments are checked for existence inside the same transaction that writes them.
 */

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const MAX_AGOROT = 10_000_000; // ₪100,000 per row
const MAX_ROWS = 5000;

const isApt = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 999;
const isAgorot = (n: unknown) => Number.isInteger(n) && (n as number) > 0 && (n as number) <= MAX_AGOROT;
const isText = (v: unknown, max: number, required = false) =>
  v === undefined || v === null ? !required : typeof v === 'string' && v.length <= max && (!required || v.trim().length > 0);
const isOptionalDate = (v: unknown) => v === undefined || v === null || v === '' || (typeof v === 'string' && DATE_RE.test(v));

/** Hebrew errors (empty = valid). At most 20 are returned. */
export function validateImportPayload(data: any): string[] {
  const errors: string[] = [];
  const add = (sheet: string, i: number, what: string) => {
    if (errors.length < 20) errors.push(`גיליון "${sheet}", שורה ${i + 1}: ${what}`);
  };
  if (!data || typeof data !== 'object') return ['נתוני הייבוא חסרים או אינם תקינים. יש לטעון את הקובץ מחדש.'];
  const sections = ['ownerAccounts', 'ownershipPeriods', 'ratesHistory', 'paymentsHistory', 'specialCharges', 'splitOccupancy'];
  let total = 0;
  for (const key of sections) {
    if (data[key] === undefined) continue;
    if (!Array.isArray(data[key])) return ['נתוני הייבוא אינם תקינים. יש לטעון את הקובץ מחדש.'];
    total += data[key].length;
  }
  if (total > MAX_ROWS) return [`הקובץ גדול מדי (${total} שורות). אפשר לייבא עד ${MAX_ROWS} שורות בפעם אחת.`];

  (data.ratesHistory || []).forEach((r: any, i: number) => {
    if (!MONTH_RE.test(String(r?.effectiveMonth))) add('היסטוריית תעריפים', i, 'חודש לא תקין');
    if (!isAgorot(r?.amountAgorot)) add('היסטוריית תעריפים', i, 'סכום לא תקין');
    if (!isText(r?.reason, 200)) add('היסטוריית תעריפים', i, 'סיבה ארוכה מדי');
  });
  (data.splitOccupancy || []).forEach((s: any, i: number) => {
    if (!isApt(s?.apartmentNumber)) add('דירות מפוצלות', i, 'דירה לא תקינה');
    if (!/^[a-zA-Z0-9_\-]{1,40}$/.test(String(s?.unitId))) add('דירות מפוצלות', i, 'יחידה לא תקינה');
    if (s?.status !== 'OCCUPIED' && s?.status !== 'EMPTY') add('דירות מפוצלות', i, 'מצב אכלוס לא תקין');
    if (!DATE_RE.test(String(s?.startDate)) || !isOptionalDate(s?.endDate)) add('דירות מפוצלות', i, 'תאריך לא תקין');
    if (!isText(s?.unitName, 40) || !isText(s?.notes, 500)) add('דירות מפוצלות', i, 'טקסט ארוך מדי');
  });
  (data.ownerAccounts || []).forEach((o: any, i: number) => {
    if (!isText(o?.name, 100, true)) add('חשבונות דיירים', i, 'שם חסר או ארוך מדי');
    if (!Array.isArray(o?.apartmentNumbers) || o.apartmentNumbers.length > 25 || !o.apartmentNumbers.every(isApt)) {
      add('חשבונות דיירים', i, 'רשימת דירות לא תקינה');
    }
    const users = o?.authorizedUsers ?? [];
    if (!Array.isArray(users) || users.length > 10 || users.some((u: any) => u?.email && !EMAIL_RE.test(String(u.email).trim().toLowerCase()))) {
      add('חשבונות דיירים', i, 'כתובת דוא״ל לא תקינה');
    }
    const phones = o?.phones ?? [];
    if (!Array.isArray(phones) || phones.length > 5 || phones.some((p: any) => !isText(p, 20, true))) add('חשבונות דיירים', i, 'טלפון לא תקין');
    if (o?.phoneType !== undefined && !isPhoneType(o.phoneType)) add('חשבונות דיירים', i, 'סוג טלפון לא תקין');
    const so = o?.standingOrder;
    if (so && (!Number.isInteger(so.amountAgorot) || so.amountAgorot < 0 || so.amountAgorot > MAX_AGOROT || !Number.isInteger(so.dayOfMonth) || so.dayOfMonth < 1 || so.dayOfMonth > 31)) {
      add('חשבונות דיירים', i, 'הוראת קבע לא תקינה');
    }
  });
  (data.ownershipPeriods || []).forEach((p: any, i: number) => {
    if (!isApt(p?.apartmentNumber)) add('תקופות בעלות', i, 'דירה לא תקינה');
    if (!isText(p?.ownerName, 100, true)) add('תקופות בעלות', i, 'שם בעלים חסר');
    if (!DATE_RE.test(String(p?.startDate)) || !isOptionalDate(p?.endDate)) add('תקופות בעלות', i, 'תאריך לא תקין');
    if (!isText(p?.notes, 500)) add('תקופות בעלות', i, 'הערה ארוכה מדי');
  });
  (data.specialCharges || []).forEach((c: any, i: number) => {
    if (!isText(c?.name, 100, true)) add('חיובים מיוחדים', i, 'שם חסר או ארוך מדי');
    if (!MONTH_RE.test(String(c?.effectiveMonth))) add('חיובים מיוחדים', i, 'חודש לא תקין');
    if (!isAgorot(c?.amountAgorotPerApartment)) add('חיובים מיוחדים', i, 'סכום לא תקין');
    if (c?.targetApartments !== undefined && (!Array.isArray(c.targetApartments) || !c.targetApartments.every(isApt))) {
      add('חיובים מיוחדים', i, 'רשימת דירות לא תקינה');
    }
  });
  (data.paymentsHistory || []).forEach((p: any, i: number) => {
    if (!isApt(p?.apartmentNumber)) add('היסטוריית תשלומים', i, 'דירה לא תקינה');
    if (!MONTH_RE.test(String(p?.effectiveMonth))) add('היסטוריית תשלומים', i, 'חודש לא תקין');
    if (!isAgorot(p?.amountAgorot)) add('היסטוריית תשלומים', i, 'סכום לא תקין (נדרש סכום חיובי באגורות שלמות)');
    if (!isOptionalDate(p?.paymentDate)) add('היסטוריית תשלומים', i, 'תאריך תשלום לא תקין');
    if (p?.paymentMethod !== undefined && !['BANK_TRANSFER', 'STANDING_ORDER', 'CREDIT_CARD'].includes(p.paymentMethod)) {
      add('היסטוריית תשלומים', i, 'אמצעי תשלום לא תקין');
    }
    if (!isText(p?.reference, 100) || !isText(p?.notes, 500) || !isText(p?.ownerName, 100)) add('היסטוריית תשלומים', i, 'טקסט ארוך מדי');
  });
  return errors;
}

export interface ImportCounts {
  ownerAccounts: number;
  ownershipPeriods: number;
  ratesHistory: number;
  paymentsHistory: number;
  specialCharges: number;
  splitOccupancy: number;
}

interface PlannedWrite {
  ref: DocumentReference;
  data: Record<string, unknown>;
}

interface PlannedPayment {
  ref: DocumentReference;
  data: Record<string, any>;
  ownerId: string;
  amountAgorot: number;
}

export interface ImportPlan {
  writes: PlannedWrite[];
  payments: PlannedPayment[];
  counts: ImportCounts;
}

/** Reads the apartments and owners once and builds every write of the import in memory. */
export async function planImport(data: any, actorEmail: string, now: string): Promise<ImportPlan> {
  const writes: PlannedWrite[] = [];
  const payments: PlannedPayment[] = [];
  const counts: ImportCounts = { ownerAccounts: 0, ownershipPeriods: 0, ratesHistory: 0, paymentsHistory: 0, specialCharges: 0, splitOccupancy: 0 };
  const set = (ref: DocumentReference, doc: Record<string, unknown>) => writes.push({ ref, data: cleanFirestoreData(doc) });

  const [aptsSnap, ownersSnap] = await Promise.all([
    adminDb.collection('apartments').get(),
    adminDb.collection('owner_accounts').get()
  ]);
  const apartments = new Map<string, any>(aptsSnap.docs.map((d) => [d.id, d.data()]));
  const aptOwner = new Map<string, string>();
  apartments.forEach((a, id) => {
    if (a?.currentOwnerAccountId) aptOwner.set(id, String(a.currentOwnerAccountId));
  });
  const ownerNameToId = new Map<string, string>();
  ownersSnap.docs.forEach((d) => {
    const o = d.data() as OwnerAccount;
    if (o.name) ownerNameToId.set(o.name.trim(), d.id);
  });

  // Rates (the last row in the file becomes the building's active rate, as before).
  const rates: any[] = data.ratesHistory || [];
  for (const r of rates) {
    const id = `rate-${r.effectiveMonth}`;
    set(adminDb.collection('rates').doc(id), {
      id, effectiveMonth: r.effectiveMonth, amountAgorot: r.amountAgorot, reason: r.reason || 'ייבוא מאקסל', approvedByAdmin: actorEmail, createdAt: now
    });
    counts.ratesHistory++;
  }
  if (rates.length > 0) {
    const last = rates[rates.length - 1];
    set(adminDb.collection('buildings').doc('building_main'), { activeRateAgorot: last.amountAgorot, effectiveRateFrom: last.effectiveMonth, updatedAt: now });
  }

  // Split units and their occupancy
  for (const s of data.splitOccupancy || []) {
    const aptId = `apt-${s.apartmentNumber}`;
    const occId = `occ_${s.apartmentNumber}_${s.unitId}_${s.startDate}`;
    set(adminDb.collection('occupancy_history').doc(occId), {
      id: occId, apartmentId: aptId, unitId: s.unitId, unitName: s.unitName, status: s.status, startDate: s.startDate,
      endDate: s.endDate || null, notes: s.notes || 'ייבוא מאקסל', createdAdminEmail: actorEmail, createdAt: now
    });
    const aptDoc = apartments.get(aptId) || { apartmentNumber: s.apartmentNumber };
    set(adminDb.collection('apartments').doc(aptId), {
      isSplit: true,
      units: [
        { id: 'unit-1', letter: 'a', name: unitLabel(aptDoc, { letter: 'a' }) },
        { id: 'unit-2', letter: 'b', name: unitLabel(aptDoc, { letter: 'b' }) }
      ],
      updatedAt: now
    });
    counts.splitOccupancy++;
  }

  // Owner accounts, their apartments and authorized users
  for (const o of data.ownerAccounts || []) {
    const cleanName = String(o.name).trim();
    let ownerId = ownerNameToId.get(cleanName);
    if (!ownerId) {
      const slug = cleanName.replace(/[^a-zA-Z0-9\u0590-\u05FF]/g, '_').substring(0, 30);
      ownerId = `owner_${slug}_${Math.random().toString(36).substring(2, 6)}`;
      ownerNameToId.set(cleanName, ownerId);
    }
    const aptIds = (o.apartmentNumbers || []).map((n: number) => `apt-${n}`);
    const users = (o.authorizedUsers || [])
      .filter((u: any) => u?.email)
      .map((u: any) => ({ email: String(u.email).trim().toLowerCase(), fullName: String(u.fullName || cleanName), relationship: String(u.relationship || 'בעל/ת הדירה') }));
    set(adminDb.collection('owner_accounts').doc(ownerId), {
      id: ownerId, name: cleanName, apartmentIds: aptIds, isMultipleApartments: aptIds.length > 1, authorizedUsers: users,
      phones: o.phones || [], phoneType: o.phoneType === 'kosher_or_landline' ? 'kosher_or_landline' : 'smartphone',
      standingOrder: o.standingOrder || null, updatedAt: now
    });
    for (const aptId of aptIds) {
      set(adminDb.collection('apartments').doc(aptId), { currentOwnerAccountId: ownerId, updatedAt: now });
      aptOwner.set(aptId, ownerId);
    }
    for (const u of users) {
      set(adminDb.collection('authorized_users').doc(u.email), { email: u.email, role: 'OWNER', ownerAccountId: ownerId, fullName: u.fullName, updatedAt: now });
    }
    counts.ownerAccounts++;
  }

  // Ownership periods
  for (const p of data.ownershipPeriods || []) {
    const ownerName = String(p.ownerName).trim();
    const id = `own_${p.apartmentNumber}_${p.startDate}`;
    set(adminDb.collection('ownership_history').doc(id), {
      id, apartmentId: `apt-${p.apartmentNumber}`, ownerAccountId: ownerNameToId.get(ownerName) || `owner_${ownerName}`, ownerName,
      startDate: p.startDate, endDate: p.endDate || null, transitionReason: p.notes || 'ייבוא תקופת בעלות מאקסל',
      createdAdminEmail: actorEmail, createdAt: now
    });
    counts.ownershipPeriods++;
  }

  // Special charges (one ledger entry per target apartment)
  for (const sc of data.specialCharges || []) {
    const slug = String(sc.name).replace(/[^a-zA-Z0-9\u0590-\u05FF]/g, '_').substring(0, 20);
    const chargeId = `sc_${slug}_${sc.effectiveMonth}`;
    set(adminDb.collection('special_charges').doc(chargeId), {
      id: chargeId, name: sc.name, effectiveMonth: sc.effectiveMonth, amountAgorotPerApartment: sc.amountAgorotPerApartment,
      reason: sc.reason || 'חיוב מיוחד מאקסל', approvedByAdmin: actorEmail, createdAt: now
    });
    const targets: number[] = sc.targetApartments && sc.targetApartments.length > 0 ? sc.targetApartments : Array.from({ length: 21 }, (_, i) => i + 1);
    for (const aptNum of targets) {
      const aptId = `apt-${aptNum}`;
      const ledgerId = `sc-${chargeId}-${aptId}`;
      set(adminDb.collection('ledger').doc(ledgerId), {
        id: ledgerId, type: 'SPECIAL_CHARGE', apartmentId: aptId, ownerAccountId: aptOwner.get(aptId) || 'unknown',
        effectiveMonth: sc.effectiveMonth, amountAgorot: sc.amountAgorotPerApartment, description: `חיוב מיוחד: ${sc.name}`,
        createdAt: now, createdByAdmin: actorEmail
      });
    }
    counts.specialCharges++;
  }

  // Payments (existence is checked again inside the transaction that writes them)
  for (const p of data.paymentsHistory || []) {
    const aptId = `apt-${p.apartmentNumber}`;
    const ownerId = aptOwner.get(aptId) || (p.ownerName ? ownerNameToId.get(String(p.ownerName).trim()) : undefined) || `owner_apt_${p.apartmentNumber}`;
    const refSlug = String(p.reference || p.paymentDate || 'ref').replace(/[^a-zA-Z0-9]/g, '_');
    const paymentId = `pay_imp_${p.apartmentNumber}_${p.effectiveMonth}_${p.amountAgorot}_${refSlug}`;
    payments.push({
      ref: adminDb.collection('ledger').doc(paymentId),
      ownerId,
      amountAgorot: p.amountAgorot,
      data: cleanFirestoreData({
        id: paymentId, type: 'PAYMENT', paymentStatus: 'CONFIRMED', ownerAccountId: ownerId, apartmentId: aptId,
        effectiveMonth: p.effectiveMonth, amountAgorot: p.amountAgorot, paymentDate: p.paymentDate,
        paymentMethod: p.paymentMethod || 'BANK_TRANSFER', paymentReference: p.reference || '',
        description: p.notes || `תשלום מיובא מאקסל (דירה ${apartmentLabel((apartments.get(aptId) || p) as any)})`,
        createdAt: now, createdByAdmin: actorEmail
      })
    });
  }

  return { writes, payments, counts };
}

const WRITES_PER_TRANSACTION = 400;
const PAYMENTS_PER_TRANSACTION = 150;

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Writes the plan in transactions of bounded size, each with its own audit entry.
 * Returns the number of payments written and skipped (already imported).
 */
export async function commitImportPlan(
  plan: ImportPlan,
  actor: { email: string; uid: string },
  importId: string,
  now: string
): Promise<{ written: number; skipped: number }> {
  const writeChunks = chunk(plan.writes, WRITES_PER_TRANSACTION);
  const paymentChunks = chunk(plan.payments, PAYMENTS_PER_TRANSACTION);
  const parts = writeChunks.length + paymentChunks.length;
  let part = 0;
  const audit = (tx: FirebaseFirestore.Transaction, details: string, afterValue: Record<string, unknown>) =>
    tx.set(adminDb.collection('audit_logs').doc(), cleanFirestoreData({
      timestamp: now, adminEmail: actor.email, adminUid: actor.uid, action: 'EXCEL_DATA_IMPORT_PART',
      entityType: 'import', entityId: importId, details, afterValue
    }));

  for (const writes of writeChunks) {
    part++;
    await adminDb.runTransaction(async (tx) => {
      for (const w of writes) tx.set(w.ref, w.data, { merge: true });
      audit(tx, `ייבוא אקסל, חלק ${part} מתוך ${parts}: ${writes.length} רשומות מבנה, בעלים, תעריפים וחיובים.`, { part, parts, records: writes.length });
    });
  }

  let written = 0;
  let skipped = 0;
  for (const payments of paymentChunks) {
    part++;
    const result = await adminDb.runTransaction(async (tx) => {
      const ownerIds = [...new Set(payments.map((p) => p.ownerId))];
      const [paymentSnaps, ownerSnaps] = await Promise.all([
        Promise.all(payments.map((p) => tx.get(p.ref))),
        Promise.all(ownerIds.map((id) => tx.get(adminDb.collection('owner_accounts').doc(id))))
      ]);
      const fresh = payments.filter((_, i) => !paymentSnaps[i].exists);
      const delta = new Map<string, number>();
      for (const p of fresh) {
        tx.set(p.ref, p.data);
        delta.set(p.ownerId, (delta.get(p.ownerId) || 0) + p.amountAgorot);
      }
      ownerIds.forEach((id, i) => {
        const add = delta.get(id) || 0;
        if (add === 0) return;
        const current = ownerSnaps[i].exists ? Number(ownerSnaps[i].data()?.sharedCreditBalanceAgorot || 0) : 0;
        tx.set(adminDb.collection('owner_accounts').doc(id), { sharedCreditBalanceAgorot: current + add, updatedAt: now }, { merge: true });
      });
      const total = fresh.reduce((sum, p) => sum + p.amountAgorot, 0);
      audit(tx, `ייבוא אקסל, חלק ${part} מתוך ${parts}: נקלטו ${fresh.length} תשלומים בסך ₪${(total / 100).toFixed(2)}; דולגו ${payments.length - fresh.length} שכבר קיימים.`, {
        part, parts, paymentIds: fresh.map((p) => p.ref.id), totalAgorot: total
      });
      return { written: fresh.length, skipped: payments.length - fresh.length };
    });
    written += result.written;
    skipped += result.skipped;
  }
  return { written, skipped };
}
