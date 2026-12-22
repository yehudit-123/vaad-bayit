/**
 * Pure builders for the realistic-volume dataset (scripts/seed-volume.ts). Nothing is written
 * here. Everything is deterministic (a fixed pseudo-random sequence), so two runs on the same day
 * produce the same documents and the same totals: the before/after read measurement compares
 * numbers on identical data.
 *
 * What a building like this produces in about five years: a receipt for every payment, one bank
 * statement a month (every payment and expense as a row, with its fingerprint), invoices, policies
 * and protocols, service calls and announcements, notification events and their per-channel send
 * log, debt documents and the audit log of all of it.
 */
import { formatReceiptNumber } from '../../src/domain/verifiedDocuments';
import { apartmentLabel } from '../../src/domain/apartmentLabel';

export interface VolumeInput {
  adminEmail: string;
  nowIso: string;
  today: string; // YYYY-MM-DD (Asia/Jerusalem)
  ledger: any[]; // seed ledger entries (payments)
  expenses: any[]; // seed expenses
  owners: Array<{ id: string; name: string; apartmentNumbers: number[]; authorizedUsers: Array<{ email: string; fullName: string }>; phones: string[]; phoneType?: string }>;
}

export interface VolumeDocs {
  /** collection -> documents (each with an `id`). */
  collections: Record<string, any[]>;
  /** Fields merged into existing ledger entries (receipt links), by ledger id. */
  ledgerReceiptFields: Map<string, Record<string, any>>;
  receiptsCounter: { lastNumber: number; lastReceiptNumber: string };
}

/** mulberry32: a small fixed pseudo-random sequence. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const entranceOf = (aptNum: number) => (aptNum <= 6 ? 'א' : aptNum <= 12 ? 'ב' : 'ג');
const iso = (date: string, time: string, nowIso: string) => {
  const v = `${date}T${time}.000Z`;
  return v <= nowIso ? v : nowIso;
};
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function lastDayOf(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
}

const SERVICE_ISSUES = [
  'נורה שרופה בחדר המדרגות', 'דלת הכניסה לא נסגרת עד הסוף', 'נזילה מהתקרה בחניון', 'האינטרקום לא עובד',
  'רעש חריג מהמעלית', 'ריח של ביוב ליד המחסנים', 'תיבת הדואר שבורה', 'השער החשמלי נתקע',
  'עשבים בגינה הקדמית', 'כתם רטיבות בקיר הלובי', 'מנורת חירום מהבהבת', 'ידית דלת הגג רופפת'
];
const ANNOUNCEMENT_TOPICS = [
  ['ניקוי מאגרי המים', 'ביום ראשון הקרוב ינוקו מאגרי המים על הגג. ייתכנו הפסקות מים קצרות בין 9:00 ל-12:00.'],
  ['אסיפת דיירים', 'אסיפת הדיירים הקרובה תתקיים בלובי כניסה ב׳. על סדר היום: תקציב השנה ושיפוץ חדר האשפה.'],
  ['בדיקת מעליות תקופתית', 'טכנאי המעליות יבצע בדיקה תקופתית. המעלית בכניסה א׳ תושבת לשעתיים.'],
  ['ריסוס נגד מזיקים', 'ריסוס בחדרי המדרגות ובחניון. נא להרחיק ילדים ובעלי חיים מהאזורים המרוססים.'],
  ['החלפת נורות בחניון', 'כל גופי התאורה בחניון יוחלפו לנורות חסכוניות במהלך השבוע.'],
  ['תזכורת פינוי חפצים', 'נא לפנות חפצים אישיים מחדרי המדרגות עד סוף החודש, לפי הנחיות הבטיחות.']
];

export function buildVolumeDocs(input: VolumeInput): VolumeDocs {
  const { adminEmail, nowIso, today, owners } = input;
  const rand = rng(20260101);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const ownerById = new Map(owners.map((o) => [o.id, o]));
  const collections: Record<string, any[]> = {
    receipts: [], bank_imports: [], bank_fingerprints: [], documents: [], service_calls: [], announcements: [],
    notification_queue: [], notification_send_log: [], audit_logs: [], no_debt_certificates: [], debt_statements: []
  };
  const ledgerReceiptFields = new Map<string, Record<string, any>>();
  const audit = (timestamp: string, action: string, entityType: string, entityId: string, details: string) =>
    collections.audit_logs.push({ id: `vol_audit_${collections.audit_logs.length + 1}`, timestamp, adminEmail, adminUid: 'volume-seed', action, entityType, entityId, details });

  // 1. A receipt for every confirmed payment (sequential numbers per issue order), its audit entry
  //    and its "receipt issued" notification event with one send-log entry per channel.
  const payments = input.ledger
    .filter((e) => e.type === 'PAYMENT' && e.paymentStatus === 'CONFIRMED')
    .sort((a, b) => `${a.date}${a.id}`.localeCompare(`${b.date}${b.id}`));
  let seq = 0;
  let lastReceiptNumber = '';
  for (const p of payments) {
    const owner = ownerById.get(p.ownerAccountId);
    const year = Number(String(p.date).slice(0, 4));
    seq++;
    const receiptNumber = formatReceiptNumber(seq, year);
    lastReceiptNumber = receiptNumber;
    const id = `vol_rcpt_${p.id}`;
    const issuedAt = iso(p.date, '13:00:00', nowIso);
    const aptNum = Number(String(p.apartmentId).replace('apt-', ''));
    collections.receipts.push({
      id, receiptNumber, sequenceNumber: seq, year, paymentId: p.id, ownerAccountId: p.ownerAccountId,
      accountName: owner?.name || '', ownerEmail: owner?.authorizedUsers?.[0]?.email,
      apartmentIds: (owner?.apartmentNumbers || [aptNum]).map((n) => `apt-${n}`),
      apartmentsSummary: `דירה ${apartmentLabel({ apartmentNumber: aptNum })}`,
      amountAgorot: p.amountAgorot, paymentDate: p.date, issueDate: p.date, paymentMethod: p.paymentMethod,
      paymentMethodLabel: p.paymentMethod === 'STANDING_ORDER' ? 'הוראת קבע' : 'העברה בנקאית',
      paymentReference: p.paymentReference,
      breakdownRows: [{ month: p.effectiveMonth, apartmentLabel: apartmentLabel({ apartmentNumber: aptNum }), calculationDetail: 'דמי ועד חודשיים', amountAgorot: p.amountAgorot }],
      status: 'VALID', verificationTokenId: `vtok_${id}`, storagePath: `receipts/volume/${id}.pdf`,
      fileName: `receipt-${receiptNumber}.pdf`, createdBy: adminEmail, createdAt: issuedAt, updatedAt: issuedAt
    });
    ledgerReceiptFields.set(p.id, { receiptId: id, receiptNumber, receiptStatus: 'VALID' });
    audit(issuedAt, 'RECORD_PAYMENT', 'ledger', p.id, `תשלום ${p.amountAgorot / 100} ₪ לדירה ${aptNum} (${p.effectiveMonth})`);
    pushNotification(collections, owner, `receipt_${p.id}`, 'receipt-issued', `קבלה ${receiptNumber}`, `התקבל תשלום של ${(p.amountAgorot / 100).toLocaleString('he-IL')} ₪. מספר קבלה ${receiptNumber}.`, issuedAt, [aptNum]);
  }

  // 2. Monthly: bank statement (every payment and expense of the month as a row) with its
  //    fingerprints, invoices, a reminder to every owner, service calls and announcements.
  const months = [...new Set([...input.ledger.map((e) => String(e.date).slice(0, 7)), ...input.expenses.map((e) => e.month)])]
    .filter((m) => `${m}-01` <= today)
    .sort();
  let running = 0;
  for (const month of months) {
    const monthEnd = lastDayOf(month) <= today ? lastDayOf(month) : today;
    const rows: any[] = [];
    for (const p of payments.filter((x) => String(x.date).slice(0, 7) === month)) {
      rows.push({ date: p.date, amountAgorot: p.amountAgorot, description: p.paymentMethod === 'STANDING_ORDER' ? 'הוראת קבע' : `העברה מ${ownerById.get(p.ownerAccountId)?.name || ''}`, reference: p.paymentReference, outcome: 'INCOME' });
    }
    for (const e of input.expenses.filter((x) => x.month === month)) {
      rows.push({ date: e.date, amountAgorot: -e.amountAgorot, description: e.description, reference: e.id, outcome: 'EXPENSE' });
    }
    rows.sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));
    const importId = `vol_import_${month.replace('-', '')}`;
    const importedAt = iso(addDays(monthEnd, 2) <= today ? addDays(monthEnd, 2) : today, '09:30:00', nowIso);
    const statementRows = rows.map((r, i) => {
      running += r.amountAgorot;
      const fingerprint = `vol_fp_${month.replace('-', '')}_${pad(i, 3)}`;
      collections.bank_fingerprints.push({ id: fingerprint, importId, outcome: r.outcome, createdAt: importedAt });
      return { date: r.date, amountAgorot: r.amountAgorot, description: r.description, reference: r.reference, fingerprint, runningBalanceAgorot: running };
    });
    collections.bank_imports.push({
      id: importId, bankName: 'מזרחי-טפחות', accountName: 'ועד הבית בניין לדוגמה', dateRangeStart: `${month}-01`, dateRangeEnd: monthEnd,
      closingBalanceAgorot: running, totalRowsApproved: rows.length, statementRows, status: 'COMPLETED', importedBy: adminEmail,
      committedRowCount: rows.length, committedIncomes: rows.filter((r) => r.outcome === 'INCOME').length,
      committedExpenses: rows.filter((r) => r.outcome === 'EXPENSE').length, convertedStandingOrders: 0,
      createdAt: importedAt, completedAt: importedAt, updatedAt: importedAt
    });
    audit(importedAt, 'BANK_IMPORT_COMMIT', 'bank_imports', importId, `ייבוא דף בנק ${month}: ${rows.length} שורות`);

    // Invoices (one per expense) and, every quarter, a committee protocol shared with the owners.
    for (const e of input.expenses.filter((x) => x.month === month)) {
      const createdAt = iso(e.date, '15:00:00', nowIso);
      collections.documents.push({
        id: `vol_doc_${e.id}`, title: `חשבונית: ${e.description}`, folder: e.category === 'ביטוח' ? 'insurance' : 'invoices', date: e.date,
        fileUrl: 'volume-placeholder', fileStoragePath: 'documents/volume/placeholder.pdf', fileName: `${e.id}.pdf`, fileSize: 48213,
        mimeType: 'application/pdf', isExpenseInvoice: true, expenseId: e.id, sharedWithOwners: false, uploadedByAdmin: adminEmail, createdAt, updatedAt: createdAt
      });
    }
    if (['03', '06', '09', '12'].includes(month.slice(5))) {
      const date = `${month}-20` <= today ? `${month}-20` : today;
      collections.documents.push({
        id: `vol_doc_protocol_${month}`, title: `פרוטוקול ישיבת ועד ${month.slice(5)}/${month.slice(0, 4)}`, folder: 'protocols', date,
        fileUrl: 'volume-placeholder', fileStoragePath: 'documents/volume/placeholder.pdf', fileName: `protocol-${month}.pdf`, fileSize: 91544,
        mimeType: 'application/pdf', isExpenseInvoice: false, sharedWithOwners: true, uploadedByAdmin: adminEmail, createdAt: iso(date, '20:00:00', nowIso), updatedAt: iso(date, '20:00:00', nowIso)
      });
    }

    // Monthly reminder to every owner (rule "תזכורת חודשית").
    const reminderAt = iso(`${month}-01` <= today ? `${month}-01` : today, '10:00:00', nowIso);
    for (const owner of owners) {
      pushNotification(collections, owner, `rule_monthly_${month}_${owner.id}`, 'rule-scheduled', 'תזכורת תשלום דמי ועד', `תזכורת: דמי הוועד לחודש ${month.slice(5)}/${month.slice(0, 4)} עומדים לתשלום.`, reminderAt, owner.apartmentNumbers, 'rule_monthly_reminder');
    }

    // Two or three service calls a month; all but the last few are done.
    const calls = 2 + Math.floor(rand() * 2);
    for (let c = 0; c < calls; c++) {
      const owner = pick(owners);
      const aptNum = owner.apartmentNumbers[0];
      const day = pad(1 + Math.floor(rand() * 27));
      const created = `${month}-${day}` <= today ? `${month}-${day}` : today;
      const open = month >= months[months.length - 1];
      const status = open ? (c === 0 ? 'NEW' : 'IN_PROGRESS') : 'DONE';
      const createdAt = iso(created, '08:15:00', nowIso);
      collections.service_calls.push({
        id: `vol_call_${month.replace('-', '')}_${c}`, description: pick(SERVICE_ISSUES), entrance: entranceOf(aptNum), location: 'חדר המדרגות',
        openedByEmail: owner.authorizedUsers?.[0]?.email || '', openedByName: owner.authorizedUsers?.[0]?.fullName || owner.name,
        ownerAccountId: owner.id, apartmentNumber: aptNum, apartmentLabel: apartmentLabel({ apartmentNumber: aptNum }), status,
        statusHistory: status === 'DONE' ? [{ status: 'DONE', changedAt: iso(addDays(created, 3) <= today ? addDays(created, 3) : today, '12:00:00', nowIso), changedBy: adminEmail }] : [],
        meTooCount: Math.floor(rand() * 3), meTooUserIds: [], createdAt, updatedAt: createdAt
      });
    }

    // Two announcements a month.
    for (let a = 0; a < 2; a++) {
      const [title, content] = pick(ANNOUNCEMENT_TOPICS);
      const date = `${month}-${a === 0 ? '03' : '17'}` <= today ? `${month}-${a === 0 ? '03' : '17'}` : today;
      const at = iso(date, '18:00:00', nowIso);
      collections.announcements.push({ id: `vol_ann_${month.replace('-', '')}_${a}`, title, content, priority: 'NORMAL', pinned: false, authorName: 'ועד הבית', publishedAt: at, createdAt: at });
    }

    // About two debt documents a month (no-debt certificates for sales, debt statements).
    for (let d = 0; d < 2; d++) {
      const owner = pick(owners);
      const aptNum = owner.apartmentNumbers[0];
      const date = `${month}-${pad(5 + d * 10)}` <= today ? `${month}-${pad(5 + d * 10)}` : today;
      const at = iso(date, '11:00:00', nowIso);
      const n = collections.no_debt_certificates.length + collections.debt_statements.length + 1;
      const base = {
        apartmentId: `apt-${aptNum}`, apartmentNumber: aptNum, entrance: entranceOf(aptNum), apartmentLabel: apartmentLabel({ apartmentNumber: aptNum }),
        floor: 1, ownerAccountId: owner.id, ownerName: owner.name, asOfDate: date, issueDate: date, status: 'VALID',
        verificationTokenId: `vtok_vol_${n}`, createdBy: adminEmail, issuedByRole: 'ADMIN', createdAt: at, updatedAt: at, year: Number(date.slice(0, 4)), sequenceNumber: n
      };
      if (d === 0) {
        collections.no_debt_certificates.push({ ...base, id: `vol_cert_${n}`, certificateNumber: `CERT-${date.slice(0, 4)}-${pad(n, 5)}`, balanceAsOfDateAgorot: 0, storagePath: `certificates/volume/${n}.pdf`, fileName: `cert-${n}.pdf` });
      } else {
        collections.debt_statements.push({ ...base, id: `vol_debt_${n}`, statementNumber: `DEBT-${date.slice(0, 4)}-${pad(n, 5)}`, totalDebtAgorot: 0, rows: [], bankName: 'מזרחי-טפחות', onlinePaymentAvailable: false, storagePath: `debt-statements/volume/${n}.pdf`, fileName: `debt-${n}.pdf` });
      }
    }
  }

  return { collections, ledgerReceiptFields, receiptsCounter: { lastNumber: seq, lastReceiptNumber } };
}

/** A processed notification event and one send-log entry per channel (email + the phone channel). */
function pushNotification(
  collections: Record<string, any[]>,
  owner: VolumeInput['owners'][number] | undefined,
  eventId: string,
  type: string,
  title: string,
  message: string,
  at: string,
  apartmentNumbers: number[],
  ruleId?: string
) {
  if (!owner) return;
  const safeEventId = eventId.replace(/[^a-zA-Z0-9_-]/g, '_');
  collections.notification_queue.push({
    id: safeEventId, type, ownerAccountId: owner.id, payload: { title, body: message, periodKey: safeEventId, ...(ruleId ? { ruleId } : {}) },
    status: 'PROCESSED', createdAt: at, updatedAt: at, processedAt: at
  });
  const email = owner.authorizedUsers?.[0]?.email;
  const phoneChannel = owner.phoneType === 'kosher_or_landline' ? 'voice' : 'whatsapp';
  const channels: Array<[string, string | undefined]> = [['email', email], [phoneChannel, owner.phones?.[0]]];
  for (const [channel, address] of channels) {
    const skipped = !address;
    collections.notification_send_log.push({
      id: `log_${safeEventId}_${owner.id}_${channel}`, queueEventId: safeEventId, eventType: type, ownerAccountId: owner.id,
      recipientName: owner.name, recipientAddress: address || (channel === 'email' ? 'חסרה כתובת מייל' : 'חסר מספר טלפון'),
      apartmentNumbers, apartmentLabels: apartmentNumbers.map((n) => apartmentLabel({ apartmentNumber: n })),
      channel, requestedChannel: channel, provider: skipped ? 'none' : 'mock', status: skipped ? 'skipped' : 'delivered',
      title, message, templateName: type === 'receipt-issued' ? 'vaad_receipt' : 'vaad_reminder', templateVariables: [], periodKey: safeEventId,
      dedupKey: `${owner.id}__${type}__${safeEventId}__${channel}`, ...(ruleId ? { ruleId } : {}), attempts: skipped ? 0 : 1,
      ...(skipped ? { skipReason: channel === 'email' ? 'missing_email' : 'missing_phone' } : { sentAt: at, deliveredAt: at }),
      createdAt: at, updatedAt: at
    });
  }
}
