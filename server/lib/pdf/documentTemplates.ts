import { HebrewPdfBuilder } from './pdfEngine';
import { formatPdfDate, formatPdfMonth, formatPdfShekels } from '../../../src/domain/hebrewBidi';
import { cardBreakdownText, type CardAmounts } from '../../../src/domain/cardFees';
import { DEBT_ROW_STATUS_LABELS, debtRowMonthLabel, debtStatementTexts } from '../../../src/domain/debtStatement';
import type { DebtStatementRow } from '../../../src/types';
import { apartmentLabel, unitsLabel } from '../../../src/domain/apartmentLabel';

export interface BuildingPdfSettings {
  buildingName: string;
  buildingAddress: string;
  bankName?: string;
}

export interface ReceiptBreakdownRow {
  month: string; // YYYY-MM or label
  apartmentLabel: string; // e.g., "דירה ב׳-3 (ב׳-a3, ב׳-b3)"
  calculationDetail: string; // e.g., "12 x ₪140" or "מכפיל x2 · ₪140.00"
  amountAgorot: number;
}

export interface ReceiptPdfData {
  building: BuildingPdfSettings;
  receiptNumber: string;
  issueDateIso: string; // YYYY-MM-DD
  hebrewDate?: string;
  accountName: string;
  ownerEmail?: string;
  apartmentsSummary: string;
  amountAgorot: number;
  paymentMethodLabel: string;
  paymentReference?: string;
  paymentDateIso: string;
  breakdownRows: ReceiptBreakdownRow[];
  /** Card payment: amountAgorot is the gross; the receipt shows dues (net) + card fee = total. */
  cardBreakdown?: CardAmounts;
  notes?: string;
  verificationUrl: string;
  status?: 'VALID' | 'CANCELLED';
}

/** The label stored on the document, else the shared label (src/domain/apartmentLabel.ts). */
function docAptLabel(data: { apartmentLabel?: string; apartmentNumber: number; entrance: string; entranceNumber?: number }): string {
  return data.apartmentLabel || apartmentLabel(data);
}

export interface NoDebtCertificatePdfData {
  building: BuildingPdfSettings;
  certificateNumber: string;
  issueDateIso: string; // YYYY-MM-DD
  hebrewDate?: string;
  asOfDateIso: string; // YYYY-MM-DD
  apartmentNumber: number;
  entrance: string;
  entranceNumber?: number;
  /** "א׳-1" as stored on the document (older documents: computed). */
  apartmentLabel?: string;
  floor: number;
  unitsLabel?: string; // e.g. "יחידות ב׳-a3, ב׳-b3 (דירה מפוצלת)"
  ownerName: string;
  ownerEmail?: string;
  coveredUntilMonth?: string | null;
  lastPaymentSummary?: string;
  balanceAsOfDateAgorot: number;
  treasurerName?: string;
  verificationUrl: string;
  status?: 'VALID' | 'CANCELLED';
}

/**
 * Renders an official Receipt PDF ("קבלה") via the shared HebrewPdfBuilder engine.
 */
export async function renderReceiptPdf(data: ReceiptPdfData): Promise<Buffer> {
  const pdf = new HebrewPdfBuilder({
    title: `קבלה ${data.receiptNumber} - ${data.building.buildingName}`,
    author: data.building.buildingName,
    subject: 'קבלת תשלום דמי ועד בית'
  });

  const isCancelled = data.status === 'CANCELLED';
  const card = data.cardBreakdown;

  pdf.drawHeader({
    buildingName: data.building.buildingName,
    buildingAddress: data.building.buildingAddress,
    bankLabel: data.building.bankName ? `חשבון ועד הבית: ${data.building.bankName}` : undefined,
    documentTitle: 'קבלה',
    documentNumber: data.receiptNumber,
    issueDate: formatPdfDate(data.issueDateIso),
    hebrewDate: data.hebrewDate,
    statusBadge: isCancelled
      ? { text: 'קבלה מבוטלת', tone: 'danger' }
      : { text: 'תשלום מאושר', tone: 'success' }
  });

  if (isCancelled) {
    pdf.drawNoticeBox(
      'לידיעתך: תשלום זה בוטל במערכת וסטטוס האימות של קבלה זו הינו "מבוטל".',
      'danger'
    );
  }

  pdf.drawInfoGrid(
    [
      { label: 'התקבל מאת (שם חשבון)', value: data.accountName, highlight: true },
      { label: 'דירות משויכות', value: data.apartmentsSummary },
      { label: 'תאריך תשלום', value: formatPdfDate(data.paymentDateIso) },
      {
        label: 'אמצעי תשלום ואסמכתא',
        value: data.paymentReference
          ? `${data.paymentMethodLabel} (אסמכתא ${data.paymentReference})`
          : data.paymentMethodLabel
      },
      ...(data.ownerEmail
        ? [{ label: 'דוא״ל לקבלת קבלות', value: data.ownerEmail }]
        : []),
      {
        label: 'סכום שהתקבל',
        value: formatPdfShekels(data.amountAgorot),
        highlight: true
      }
    ],
    2
  );

  pdf.drawSectionTitle('פירוט חודשים ודירות שנסגרו בתשלום זה');

  pdf.drawTable({
    columns: [
      { key: 'month', label: 'תקופה / חודש', widthRatio: 0.23, align: 'right', bold: true },
      { key: 'apartment', label: 'דירה ויחידות', widthRatio: 0.25, align: 'right' },
      { key: 'detail', label: 'פירוט חישוב', widthRatio: 0.34, align: 'right' },
      { key: 'amount', label: 'סכום (₪)', widthRatio: 0.18, align: 'left', bold: true, font: 'Rubik' }
    ],
    rows: [
      ...data.breakdownRows.map((r) => ({
        month: /^\d{4}-\d{2}$/.test(r.month) ? formatPdfMonth(r.month) : r.month,
        apartment: r.apartmentLabel,
        detail: r.calculationDetail,
        amount: formatPdfShekels(r.amountAgorot)
      })),
      ...(card ? [{ month: 'עמלת סליקה', apartment: '', detail: 'עמלת סליקה בכרטיס אשראי (נוספה לתשלום)', amount: formatPdfShekels(card.feeAgorot) }] : [])
    ]
  });

  pdf.drawTotalsBox(
    card
      ? [
          { label: 'דמי ועד:', value: formatPdfShekels(card.netAgorot) },
          { label: 'עמלת סליקה:', value: formatPdfShekels(card.feeAgorot) },
          { label: 'סה״כ שולם בקבלה זו:', value: formatPdfShekels(card.grossAgorot), emphasized: true }
        ]
      : [{ label: 'סה״כ שולם בקבלה זו:', value: formatPdfShekels(data.amountAgorot), emphasized: true }]
  );
  if (card) pdf.drawParagraph(cardBreakdownText(card, formatPdfShekels), { size: 10, spaceAfter: 8 });

  if (data.notes) {
    pdf.drawParagraph(`הערות: ${data.notes}`, { size: 9.5, spaceAfter: 8 });
  }

  // Mandatory legal line per Spec A10
  pdf.drawNoticeBox(
    'קבלה זו אינה חשבונית מס — ועד הבית אינו עוסק מורשה ומסמך זה מהווה אישור רשמי על תשלום דמי ועד בית בלבד.',
    'accent'
  );

  await pdf.drawVerificationQrBlock({
    verificationUrl: data.verificationUrl,
    title: 'אימות דיגיטלי של הקבלה (QR)',
    subtitle:
      'לצורך אימות מקוריות המסמך, סרקו את קוד ה-QR במצלמת הטלפון. דף האימות מציג סטטוס (תקף / מבוטל), מספר מסמך, סכום ותאריך בלבד ללא פרטים אישיים.',
    documentCodeLabel: `קבלה מספר: ${data.receiptNumber} · סכום מאומת: ${formatPdfShekels(data.amountAgorot)}`,
    note: 'מסמך ממוחשב רשמי — אינו דורש חתימה ידנית.'
  });

  return pdf.finalize();
}

/**
 * Renders an official No-Debt Certificate PDF ("אישור היעדר חובות") via HebrewPdfBuilder.
 */
export async function renderNoDebtCertificatePdf(
  data: NoDebtCertificatePdfData
): Promise<Buffer> {
  const pdf = new HebrewPdfBuilder({
    title: `אישור היעדר חובות ${data.certificateNumber} - ${data.building.buildingName}`,
    author: data.building.buildingName,
    subject: 'אישור היעדר חובות לוועד הבית'
  });

  const asOfFormatted = formatPdfDate(data.asOfDateIso);

  pdf.drawHeader({
    buildingName: data.building.buildingName,
    buildingAddress: data.building.buildingAddress,
    bankLabel: data.building.bankName ? `חשבון ועד הבית: ${data.building.bankName}` : undefined,
    documentTitle: 'אישור היעדר חובות',
    documentNumber: data.certificateNumber,
    issueDate: formatPdfDate(data.issueDateIso),
    hebrewDate: data.hebrewDate,
    statusBadge:
      data.status === 'CANCELLED'
        ? { text: 'אישור מבוטל', tone: 'danger' }
        : { text: 'מאומת — ללא חוב', tone: 'success' }
  });

  pdf.drawInfoGrid(
    [
      { label: 'שם בעל הדירה', value: data.ownerName, highlight: true },
      {
        label: 'פרטי הדירה',
        value: `דירה ${docAptLabel(data)} · קומה ${data.floor}`
      },
      {
        label: 'יחידות דיור',
        value: data.unitsLabel || `דירה ${docAptLabel(data)} (יחידה רגילה)`
      },
      { label: 'נכון לתאריך (תאריך חתך)', value: asOfFormatted, highlight: true },
      ...(data.ownerEmail ? [{ label: 'כתובת דוא״ל רשומה', value: data.ownerEmail }] : []),
      {
        label: 'יתרת חוב נכון לתאריך החתך',
        value: formatPdfShekels(0),
        highlight: true
      }
    ],
    2
  );

  pdf.drawSectionTitle('הצהרת ועד הבית');

  pdf.drawParagraph(
    `הננו מאשרים בזאת כי נכון לתאריך ${asOfFormatted}, לדירה ${docAptLabel(data)} (קומה ${data.floor}${data.unitsLabel ? ` · ${data.unitsLabel}` : ''}) בבעלות ${data.ownerName}, אין כל חוב פתוח בגין דמי ועד בית שוטפים, התאמות תפוסה או חיובים מיוחדים שאושרו עד למועד זה.`,
    { font: 'Assistant-Regular', size: 11, spaceAfter: 10 }
  );

  pdf.drawSectionTitle('סיכום מצב חשבון לדירה');

  const summaryRows = [
    {
      item: 'יתרת חוב לדירה נכון לתאריך החתך',
      detail: `נבדק בכרטסת הרשמית של ${data.building.buildingName} עד ${asOfFormatted}`,
      value: formatPdfShekels(0)
    },
    {
      item: 'יתרת חשבון (זכות / מאוזן)',
      detail: data.coveredUntilMonth
        ? `מכוסה מראש עד חודש ${formatPdfMonth(data.coveredUntilMonth)}`
        : 'כל החיובים השוטפים והמיוחדים שולמו במלואם',
      value: formatPdfShekels(Math.max(0, data.balanceAsOfDateAgorot))
    }
  ];

  if (data.lastPaymentSummary) {
    summaryRows.push({
      item: 'תשלום אחרון שנקלט',
      detail: data.lastPaymentSummary,
      value: 'מאושר'
    });
  }

  pdf.drawTable({
    columns: [
      { key: 'item', label: 'סעיף בדיקה', widthRatio: 0.34, align: 'right', bold: true },
      { key: 'detail', label: 'פירוט', widthRatio: 0.46, align: 'right' },
      { key: 'value', label: 'תוצאה', widthRatio: 0.2, align: 'left', bold: true, font: 'Rubik' }
    ],
    rows: summaryRows
  });

  pdf.drawNoticeBox(
    `אישור זה ניתן לצורכי העברת בעלות / הצגה לצד שלישי ונכון אך ורק לנתונים הרשומים בספרי ועד הבית עד לתאריך ${asOfFormatted}. חיובים שייקבעו לאחר תאריך זה יחולו על בעל הדירה הרשום במועד החיוב.`,
    'brand'
  );

  if (data.treasurerName) {
    pdf.drawParagraph(`הופק ואושר ע״י ניהול הוועד: ${data.treasurerName}`, {
      font: 'Assistant-Bold',
      size: 10,
      spaceAfter: 10
    });
  }

  await pdf.drawVerificationQrBlock({
    verificationUrl: data.verificationUrl,
    title: 'אימות דיגיטלי של אישור היעדר החובות (QR)',
    subtitle:
      'לצורך אימות מקוריות האישור (לעורך דין, קונה או בנק), סרקו את קוד ה-QR. דף האימות מציג סטטוס תקפות, סוג ומספר מסמך ותאריך בלבד ללא פרטים אישיים.',
    documentCodeLabel: `אישור מספר: ${data.certificateNumber} · תאריך חתך: ${asOfFormatted}`,
    note: 'מסמך ממוחשב מאומת — אינו דורש חתימה ידנית.'
  });

  return pdf.finalize();
}

export interface DebtStatementPdfData {
  building: BuildingPdfSettings;
  statementNumber: string;
  issueDateIso: string; // YYYY-MM-DD
  hebrewDate?: string;
  asOfDateIso: string; // YYYY-MM-DD
  apartmentNumber: number;
  entrance: string;
  entranceNumber?: number;
  /** "א׳-1" as stored on the document (older documents: computed). */
  apartmentLabel?: string;
  floor: number;
  unitsLabel?: string;
  ownerName: string;
  ownerEmail?: string;
  totalDebtAgorot: number;
  rows: DebtStatementRow[];
  bankName: string;
  onlinePaymentAvailable: boolean;
  verificationUrl: string;
  status?: 'VALID' | 'CANCELLED';
}

/**
 * Renders a debt statement PDF ("מסמך מצב חובות"): same engine, header, fonts and QR block as the
 * no-debt certificate, but every part of it says that open debts exist as of the date.
 */
export async function renderDebtStatementPdf(data: DebtStatementPdfData): Promise<Buffer> {
  const texts = debtStatementTexts({
    asOfDateIso: data.asOfDateIso,
    apartmentNumber: data.apartmentNumber,
    entrance: data.entrance,
    entranceNumber: data.entranceNumber,
    apartmentLabel: data.apartmentLabel,
    floor: data.floor,
    unitsLabel: data.unitsLabel,
    ownerName: data.ownerName,
    totalDebtAgorot: data.totalDebtAgorot,
    buildingName: data.building.buildingName,
    bankName: data.bankName,
    onlinePaymentAvailable: data.onlinePaymentAvailable
  });
  const pdf = new HebrewPdfBuilder({
    title: `מסמך מצב חובות ${data.statementNumber} - ${data.building.buildingName}`,
    author: data.building.buildingName,
    subject: 'מסמך מצב חובות לוועד הבית'
  });
  const asOfFormatted = formatPdfDate(data.asOfDateIso);

  pdf.drawHeader({
    buildingName: data.building.buildingName,
    buildingAddress: data.building.buildingAddress,
    bankLabel: data.building.bankName ? `חשבון ועד הבית: ${data.building.bankName}` : undefined,
    documentTitle: 'מסמך מצב חובות',
    documentNumber: data.statementNumber,
    issueDate: formatPdfDate(data.issueDateIso),
    hebrewDate: data.hebrewDate,
    statusBadge:
      data.status === 'CANCELLED'
        ? { text: 'מסמך מבוטל', tone: 'danger' }
        : { text: texts.badge, tone: 'danger' }
  });

  pdf.drawInfoGrid(
    [
      { label: 'שם בעל הדירה', value: data.ownerName, highlight: true },
      { label: 'פרטי הדירה', value: `דירה ${docAptLabel(data)} · קומה ${data.floor}` },
      { label: 'יחידות דיור', value: data.unitsLabel || `דירה ${docAptLabel(data)} (יחידה רגילה)` },
      { label: 'נכון לתאריך', value: asOfFormatted, highlight: true },
      ...(data.ownerEmail ? [{ label: 'כתובת דוא״ל רשומה', value: data.ownerEmail }] : []),
      { label: 'סך החוב הפתוח נכון לתאריך', value: formatPdfShekels(data.totalDebtAgorot), highlight: true }
    ],
    2
  );

  pdf.drawSectionTitle('הצהרת ועד הבית');
  pdf.drawParagraph(texts.declaration, { font: 'Assistant-Regular', size: 11, spaceAfter: 10 });
  pdf.drawNoticeBox(texts.notCertificate, 'danger');

  pdf.drawSectionTitle('פירוט חודשים וחיובים פתוחים');
  pdf.drawTable({
    columns: [
      { key: 'month', label: 'חודש', widthRatio: 0.3, align: 'right', bold: true },
      { key: 'required', label: 'נדרש', widthRatio: 0.15, align: 'left', font: 'Rubik' },
      { key: 'paid', label: 'שולם', widthRatio: 0.15, align: 'left', font: 'Rubik' },
      { key: 'remaining', label: 'יתרה לתשלום', widthRatio: 0.17, align: 'left', bold: true, font: 'Rubik' },
      { key: 'status', label: 'סטטוס', widthRatio: 0.23, align: 'right', bold: true }
    ],
    rows: data.rows.map((r) => ({
      month: debtRowMonthLabel(r),
      required: formatPdfShekels(r.requiredAgorot),
      paid: formatPdfShekels(r.paidAgorot),
      remaining: formatPdfShekels(r.remainingAgorot),
      status: DEBT_ROW_STATUS_LABELS[r.status]
    }))
  });
  pdf.drawTotalsBox([{ label: 'סה״כ חוב פתוח', value: formatPdfShekels(data.totalDebtAgorot), emphasized: true }]);

  pdf.drawSectionTitle('אופן התשלום');
  pdf.drawParagraph(texts.bankTransfer, { font: 'Assistant-Regular', size: 10.5, spaceAfter: 6 });
  if (texts.onlinePayment) {
    pdf.drawParagraph(texts.onlinePayment, { font: 'Assistant-Regular', size: 10.5, spaceAfter: 10 });
  }

  await pdf.drawVerificationQrBlock({
    verificationUrl: data.verificationUrl,
    title: 'אימות דיגיטלי של מסמך מצב החובות (QR)',
    subtitle:
      'לצורך אימות מקוריות המסמך, סרקו את קוד ה-QR. דף האימות מציג סטטוס תקפות, סוג ומספר מסמך, סכום ותאריך בלבד ללא פרטים אישיים.',
    documentCodeLabel: `מסמך מספר: ${data.statementNumber} · נכון לתאריך: ${asOfFormatted}`,
    note: 'מסמך ממוחשב מאומת — אינו דורש חתימה ידנית.'
  });

  return pdf.finalize();
}

/**
 * Sample Receipt covering ALL required Hebrew + mixed-text BiDi edge cases for visual approval.
 */
export function buildSampleReceiptData(
  building: BuildingPdfSettings,
  baseUrl: string
): ReceiptPdfData {
  return {
    building,
    receiptNumber: 'REC-2026-0001',
    issueDateIso: '2026-03-09',
    hebrewDate: 'י״ז בחשוון תשפ״ז',
    accountName: 'משפחת כהן (חשבון מרובה דירות)',
    ownerEmail: 'cohen.family@example.com',
    apartmentsSummary: 'דירה ב׳-3 (ב׳-a3, ב׳-b3) · דירה ג׳-8 (ג׳-a8, ג׳-b8)',
    amountAgorot: 168000, // ₪1,680.00
    paymentMethodLabel: 'העברה בנקאית',
    paymentReference: '88231',
    paymentDateIso: '2026-03-09',
    breakdownRows: [
      {
        month: '2026-10',
        apartmentLabel: 'דירה ב׳-3 (יחידות ב׳-a3, ב׳-b3)',
        calculationDetail: 'חישוב שנתי מרוכז: 12 x ₪140 (מכפיל x2)',
        amountAgorot: 84000
      },
      {
        month: '2026-11',
        apartmentLabel: 'דירה ג׳-8 (יחידות ג׳-a8, ג׳-b8)',
        calculationDetail: 'דמי ועד שוטפים: 6 x ₪140 = ₪840.00',
        amountAgorot: 84000
      }
    ],
    notes:
      'דוגמת בדיקה לעברית ומעורב: סכום ₪1,680.00 (12 x ₪140), תאריך 09/03/2026, דירות ב׳-a3 ו-ג׳-b8, אסמכתא 88231, דוא״ל cohen.family@example.com.',
    verificationUrl: `${baseUrl.replace(/\/$/, '')}/verify/SAMPLE-PREVIEW-RECEIPT`,
    status: 'VALID'
  };
}

/**
 * Sample No-Debt Certificate covering ALL required Hebrew + mixed-text BiDi edge cases.
 */
export function buildSampleNoDebtCertificateData(
  building: BuildingPdfSettings,
  baseUrl: string
): NoDebtCertificatePdfData {
  return {
    building,
    certificateNumber: 'CERT-2026-0001',
    issueDateIso: '2026-03-09',
    hebrewDate: 'י״ז בחשוון תשפ״ז',
    asOfDateIso: '2026-03-09',
    apartmentNumber: 9,
    entrance: 'ב',
    entranceNumber: 3,
    floor: 2,
    unitsLabel: 'יחידות ב׳-a3, ב׳-b3 (דירה מפוצלת · תעריף 2 x ₪140)',
    ownerName: 'דוד ושרה כהן',
    ownerEmail: 'cohen.family@example.com',
    coveredUntilMonth: '2026-12',
    lastPaymentSummary: '₪1,680.00 בתאריך 09/03/2026 (12 x ₪140 · אסמכתא 88231 · כולל דירה ג׳-b8)',
    balanceAsOfDateAgorot: 56000,
    treasurerName: 'ניהול ועד הבית',
    verificationUrl: `${baseUrl.replace(/\/$/, '')}/verify/SAMPLE-PREVIEW-CERTIFICATE`,
    status: 'VALID'
  };
}
