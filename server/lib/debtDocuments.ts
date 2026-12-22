/**
 * Debt-status documents for one apartment as of a date:
 * - no debt -> the no-debt certificate (CERT-YYYY-NNNNN, counters/no_debt_certificates);
 * - open debt -> a debt statement ("מסמך מצב חובות", DEBT-YYYY-NNNNN, counters/debt_statements).
 * Both are decided by evaluateNoDebtEligibility (SPEC A5: debt includes next month).
 * The admin issues either one for any apartment; an owner issues "the right one" for their own
 * apartment, dated today, at most OWNER_DAILY_DOCUMENT_LIMIT per owner account per day.
 * Numbering, the owner's daily count and the audit log are written in one transaction.
 */
import crypto from 'crypto';
import type { Transaction } from 'firebase-admin/firestore';
import { adminDb, cleanFirestoreData } from './firebase';
import { signVerificationToken } from './verifyTokens';
import { renderDebtStatementPdf } from './pdf/documentTemplates';
import { getIsraelTodayIso } from './summaryService';
import { activeProvider, loadPaymentSettings } from './payments/paymentSettings';
import {
  VerifiedDocError,
  formatHebrewDateSafe,
  loadBuildingPdfSettings,
  loadScopedOwnerContext,
  renderAndSaveNoDebtPdf,
  savePrivatePdfToStorage
} from './verifiedDocsService';
import { apartmentLabel, unitsLabel, resolveEntranceNumber } from '../../src/domain/apartmentLabel';
import { evaluateNoDebtEligibility, formatCertificateNumber, type NoDebtEligibilityResult } from '../../src/domain/verifiedDocuments';
import {
  OWNER_DAILY_DOCUMENT_LIMIT,
  OWNER_DAILY_LIMIT_MESSAGE,
  formatDebtStatementNumber
} from '../../src/domain/debtStatement';
import { formatPdfShekels } from '../../src/domain/hebrewBidi';
import type {
  Apartment,
  DebtStatementRecord,
  DocumentIssuerRole,
  NoDebtCertificateRecord,
  OwnerAccount
} from '../../src/types';

export const DEBT_STATEMENTS = 'debt_statements';
/** Server-only: documents issued by each owner account per Israel day ({ownerAccountId}__{YYYY-MM-DD}). */
export const OWNER_DOCUMENT_LIMITS = 'owner_document_limits';

export interface DocumentActor {
  email: string;
  uid: string;
  role: DocumentIssuerRole;
}

interface Evaluated {
  apartment: Apartment;
  owner: OwnerAccount;
  ownerEmail?: string;
  unitsLabel?: string;
  eligibility: NoDebtEligibilityResult;
}

async function evaluateApartment(apartmentId: string, asOfDateIso: string): Promise<Evaluated> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDateIso)) {
    throw new VerifiedDocError(400, 'תאריך החתך אינו תקין (נדרש פורמט YYYY-MM-DD).');
  }
  const aptSnap = await adminDb.collection('apartments').doc(apartmentId).get();
  if (!aptSnap.exists) throw new VerifiedDocError(404, 'הדירה המבוקשת לא נמצאה.');
  const apartment = { id: aptSnap.id, ...aptSnap.data() } as Apartment;
  const ownerAccountId = apartment.currentOwnerAccountId || apartment.ownerAccountId;
  if (!ownerAccountId) throw new VerifiedDocError(400, 'לדירה זו לא משויך חשבון בעלים פעיל.');

  const ctx = await loadScopedOwnerContext(ownerAccountId, apartment.id);
  const eligibility = evaluateNoDebtEligibility({
    apartment,
    owner: ctx.owner,
    ownerApartments: ctx.ownerApartments,
    rates: ctx.rates,
    ownerLedger: ctx.ownerLedger,
    occupancyRecords: ctx.occupancyRecords,
    ownershipRecords: ctx.ownershipRecords,
    asOfDateIso
  });
  return {
    apartment,
    owner: ctx.owner,
    ownerEmail: ctx.owner.authorizedUsers?.[0]?.email || undefined,
    unitsLabel:
      apartment.isSplit && apartment.units && apartment.units.length > 0
        ? `יחידות ${unitsLabel(apartment)} (דירה מפוצלת)`
        : undefined,
    eligibility
  };
}

/** Inside a transaction (reads before writes): refuses the 6th owner document of the day. */
async function readOwnerQuota(tx: Transaction, ownerAccountId: string, dateIso: string) {
  const ref = adminDb.collection(OWNER_DOCUMENT_LIMITS).doc(`${ownerAccountId}__${dateIso}`);
  const snap = await tx.get(ref);
  const count = Number(snap.data()?.count || 0);
  if (count >= OWNER_DAILY_DOCUMENT_LIMIT) {
    throw new VerifiedDocError(429, OWNER_DAILY_LIMIT_MESSAGE, { limit: OWNER_DAILY_DOCUMENT_LIMIT });
  }
  return { ref, count };
}

function storagePathFor(folder: string): string {
  return `${folder}/${crypto.randomUUID()}-${crypto.randomBytes(12).toString('hex')}.pdf`;
}

const issuerNote = (actor: DocumentActor) => (actor.role === 'OWNER' ? ' (הופק ע״י בעל הדירה בפורטל)' : '');

function auditEntry(now: string, actor: DocumentActor, action: string, entityType: string, entityId: string, details: string, afterValue: Record<string, any>) {
  return cleanFirestoreData({
    timestamp: now,
    adminEmail: actor.email, // the viewer's actor column (owners too, marked by actorRole)
    adminUid: actor.uid,
    actorRole: actor.role,
    action,
    entityType,
    entityId,
    details,
    afterValue
  });
}

async function writeNoDebtCertificate(ev: Evaluated, asOfDateIso: string, actor: DocumentActor, ownerQuota: boolean, baseUrl: string): Promise<NoDebtCertificateRecord> {
  const { apartment, owner, eligibility } = ev;
  const now = new Date().toISOString();
  const issueDate = getIsraelTodayIso();
  const issueYear = Number(issueDate.slice(0, 4));
  const signed = signVerificationToken();
  const storagePath = storagePathFor('certificates');

  const cert = await adminDb.runTransaction(async (tx) => {
    const counterRef = adminDb.collection('counters').doc('no_debt_certificates');
    const counterSnap = await tx.get(counterRef);
    const quota = ownerQuota ? await readOwnerQuota(tx, owner.id, issueDate) : null;
    const nextSeq = Number(counterSnap.data()?.lastNumber || 0) + 1;
    const certificateNumber = formatCertificateNumber(nextSeq, issueYear);
    const certRef = adminDb.collection('no_debt_certificates').doc();

    const record: NoDebtCertificateRecord = {
      id: certRef.id,
      certificateNumber,
      sequenceNumber: nextSeq,
      year: issueYear,
      apartmentId: apartment.id,
      apartmentNumber: apartment.apartmentNumber,
      entrance: apartment.entrance,
      entranceNumber: resolveEntranceNumber(apartment),
      apartmentLabel: apartmentLabel(apartment),
      floor: apartment.floor,
      unitsLabel: ev.unitsLabel,
      ownerAccountId: owner.id,
      ownerName: owner.name,
      ownerEmail: ev.ownerEmail,
      asOfDate: asOfDateIso,
      issueDate,
      balanceAsOfDateAgorot: eligibility.accountBalanceAgorot,
      coveredUntilMonth: eligibility.coveredUntilMonth,
      lastPaymentSummary: eligibility.lastPaymentSummary,
      status: 'VALID',
      verificationTokenId: signed.tokenId,
      verificationToken: signed.token,
      storagePath,
      fileName: `no-debt-${certificateNumber}.pdf`,
      ...(actor.role === 'ADMIN' ? { createdByAdmin: actor.email } : {}),
      createdBy: actor.email,
      issuedByRole: actor.role,
      createdAt: now,
      updatedAt: now
    };

    tx.set(counterRef, cleanFirestoreData({ lastNumber: nextSeq, lastCertificateNumber: certificateNumber, updatedAt: now }), { merge: true });
    tx.set(certRef, cleanFirestoreData(record));
    if (quota) tx.set(quota.ref, { ownerAccountId: owner.id, date: issueDate, count: quota.count + 1, updatedAt: now });
    tx.set(
      adminDb.collection('audit_logs').doc(),
      auditEntry(now, actor, 'ISSUE_NO_DEBT_CERTIFICATE', 'no_debt_certificates', certRef.id,
        `הפקת אישור היעדר חובות מס׳ ${certificateNumber} עבור דירה ${apartmentLabel(apartment)} (${owner.name}) נכון לתאריך ${asOfDateIso}${issuerNote(actor)}`,
        { certificateNumber, apartmentId: apartment.id, apartmentNumber: apartment.apartmentNumber, asOfDate: asOfDateIso })
    );
    return record;
  });

  await renderAndSaveNoDebtPdf(cert, baseUrl);
  return cert;
}

async function writeDebtStatement(ev: Evaluated, asOfDateIso: string, actor: DocumentActor, ownerQuota: boolean, baseUrl: string): Promise<DebtStatementRecord> {
  const { apartment, owner, eligibility } = ev;
  const [building, paymentSettings] = await Promise.all([loadBuildingPdfSettings(), loadPaymentSettings()]);
  const now = new Date().toISOString();
  const issueDate = getIsraelTodayIso();
  const issueYear = Number(issueDate.slice(0, 4));
  const signed = signVerificationToken();
  const storagePath = storagePathFor('debt-statements');

  const statement = await adminDb.runTransaction(async (tx) => {
    const counterRef = adminDb.collection('counters').doc(DEBT_STATEMENTS);
    const counterSnap = await tx.get(counterRef);
    const quota = ownerQuota ? await readOwnerQuota(tx, owner.id, issueDate) : null;
    const nextSeq = Number(counterSnap.data()?.lastNumber || 0) + 1;
    const statementNumber = formatDebtStatementNumber(nextSeq, issueYear);
    const ref = adminDb.collection(DEBT_STATEMENTS).doc();

    const record: DebtStatementRecord = {
      id: ref.id,
      statementNumber,
      sequenceNumber: nextSeq,
      year: issueYear,
      apartmentId: apartment.id,
      apartmentNumber: apartment.apartmentNumber,
      entrance: apartment.entrance,
      entranceNumber: resolveEntranceNumber(apartment),
      apartmentLabel: apartmentLabel(apartment),
      floor: apartment.floor,
      unitsLabel: ev.unitsLabel,
      ownerAccountId: owner.id,
      ownerName: owner.name,
      ownerEmail: ev.ownerEmail,
      asOfDate: asOfDateIso,
      issueDate,
      totalDebtAgorot: eligibility.apartmentDebtAgorot,
      rows: eligibility.debtMonths,
      bankName: building.bankName || 'מזרחי-טפחות',
      onlinePaymentAvailable: Boolean(activeProvider(paymentSettings)),
      status: 'VALID',
      verificationTokenId: signed.tokenId,
      verificationToken: signed.token,
      storagePath,
      fileName: `debt-statement-${statementNumber}.pdf`,
      createdBy: actor.email,
      issuedByRole: actor.role,
      createdAt: now,
      updatedAt: now
    };

    tx.set(counterRef, cleanFirestoreData({ lastNumber: nextSeq, lastStatementNumber: statementNumber, updatedAt: now }), { merge: true });
    tx.set(ref, cleanFirestoreData(record));
    if (quota) tx.set(quota.ref, { ownerAccountId: owner.id, date: issueDate, count: quota.count + 1, updatedAt: now });
    tx.set(
      adminDb.collection('audit_logs').doc(),
      auditEntry(now, actor, 'ISSUE_DEBT_STATEMENT', DEBT_STATEMENTS, ref.id,
        `הפקת מסמך מצב חובות מס׳ ${statementNumber} עבור דירה ${apartmentLabel(apartment)} (${owner.name}) נכון לתאריך ${asOfDateIso}: חוב פתוח ${formatPdfShekels(record.totalDebtAgorot)}${issuerNote(actor)}`,
        { statementNumber, apartmentId: apartment.id, apartmentNumber: apartment.apartmentNumber, asOfDate: asOfDateIso, totalDebtAgorot: record.totalDebtAgorot })
    );
    return record;
  });

  await renderAndSaveDebtStatementPdf(statement, baseUrl);
  return statement;
}

export async function renderAndSaveDebtStatementPdf(st: DebtStatementRecord, baseUrl: string): Promise<Buffer> {
  const building = await loadBuildingPdfSettings();
  const token = st.verificationToken || signVerificationToken(st.verificationTokenId).token;
  const pdfBuffer = await renderDebtStatementPdf({
    building,
    statementNumber: st.statementNumber,
    issueDateIso: st.issueDate,
    hebrewDate: formatHebrewDateSafe(st.issueDate),
    asOfDateIso: st.asOfDate,
    apartmentNumber: st.apartmentNumber,
    entrance: st.entrance,
    entranceNumber: st.entranceNumber,
    apartmentLabel: st.apartmentLabel || apartmentLabel(st),
    floor: st.floor,
    unitsLabel: st.unitsLabel,
    ownerName: st.ownerName,
    ownerEmail: st.ownerEmail,
    totalDebtAgorot: st.totalDebtAgorot,
    rows: st.rows || [],
    bankName: st.bankName,
    onlinePaymentAvailable: st.onlinePaymentAvailable,
    verificationUrl: `${baseUrl.replace(/\/+$/, '')}/verify/${token}`,
    status: st.status
  });
  await savePrivatePdfToStorage(st.storagePath, pdfBuffer);
  return pdfBuffer;
}

/** Admin: no-debt certificate as of a chosen date; refused when the apartment has open debt. */
export async function issueNoDebtCertificate(p: { apartmentId: string; asOfDateIso: string; actor: DocumentActor; baseUrl: string }): Promise<NoDebtCertificateRecord> {
  const ev = await evaluateApartment(p.apartmentId, p.asOfDateIso);
  if (!ev.eligibility.eligible) {
    throw new VerifiedDocError(400, ev.eligibility.reason || 'לדירה קיים חוב פתוח נכון לתאריך שנבחר.', {
      apartmentDebtAgorot: ev.eligibility.apartmentDebtAgorot,
      asOfDate: p.asOfDateIso
    });
  }
  return writeNoDebtCertificate(ev, p.asOfDateIso, p.actor, false, p.baseUrl);
}

/** Admin: debt statement as of a chosen date; refused when the apartment has no open debt. */
export async function issueDebtStatement(p: { apartmentId: string; asOfDateIso: string; actor: DocumentActor; baseUrl: string }): Promise<DebtStatementRecord> {
  const ev = await evaluateApartment(p.apartmentId, p.asOfDateIso);
  if (ev.eligibility.eligible) {
    throw new VerifiedDocError(400, `לדירה ${apartmentLabel(ev.apartment)} אין חוב פתוח נכון לתאריך ${p.asOfDateIso}: יש להפיק אישור היעדר חובות.`);
  }
  return writeDebtStatement(ev, p.asOfDateIso, p.actor, false, p.baseUrl);
}

/**
 * Admin (owner card): the right document for the apartment as of a chosen date, like the owner
 * portal: no debt -> no-debt certificate; open debt -> debt statement. No daily limit for the admin.
 */
export async function issueDebtStatusDocument(p: { apartmentId: string; asOfDateIso: string; actor: DocumentActor; baseUrl: string }): Promise<OwnerDebtDocument> {
  const ev = await evaluateApartment(p.apartmentId, p.asOfDateIso);
  if (ev.eligibility.eligible) {
    return { kind: 'NO_DEBT_CERTIFICATE', certificate: await writeNoDebtCertificate(ev, p.asOfDateIso, p.actor, false, p.baseUrl) };
  }
  return { kind: 'DEBT_STATEMENT', statement: await writeDebtStatement(ev, p.asOfDateIso, p.actor, false, p.baseUrl) };
}

export type OwnerDebtDocument =
  | { kind: 'NO_DEBT_CERTIFICATE'; certificate: NoDebtCertificateRecord }
  | { kind: 'DEBT_STATEMENT'; statement: DebtStatementRecord };

/**
 * Owner portal: today's document for one of the owner's own apartments (checked here, on the
 * server). Another owner's apartment and an unknown apartment get the same 403.
 */
export async function issueOwnerDebtDocument(p: { apartmentId: string; ownerAccountId: string; actor: DocumentActor; baseUrl: string }): Promise<OwnerDebtDocument> {
  const aptSnap = await adminDb.collection('apartments').doc(p.apartmentId).get();
  const aptOwner = aptSnap.exists ? (aptSnap.data()?.currentOwnerAccountId || aptSnap.data()?.ownerAccountId) : undefined;
  if (!p.ownerAccountId || aptOwner !== p.ownerAccountId) {
    throw new VerifiedDocError(403, 'ניתן להפיק מסמך רק עבור דירה בבעלותך.');
  }
  const today = getIsraelTodayIso();
  const ev = await evaluateApartment(p.apartmentId, today);
  if (ev.eligibility.eligible) {
    return { kind: 'NO_DEBT_CERTIFICATE', certificate: await writeNoDebtCertificate(ev, today, p.actor, true, p.baseUrl) };
  }
  return { kind: 'DEBT_STATEMENT', statement: await writeDebtStatement(ev, today, p.actor, true, p.baseUrl) };
}
