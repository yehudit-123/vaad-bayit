import { HDate } from '@hebcal/core';
import { adminDb, storageBucket } from './firebase';
import {
  renderReceiptPdf,
  renderNoDebtCertificatePdf,
  type BuildingPdfSettings
} from './pdf/documentTemplates';
import { apartmentLabel } from '../../src/domain/apartmentLabel';
import { buildingAddressLine, buildingIdentityFrom, committeeDisplayName } from '../../src/domain/buildingIdentity';
import { signVerificationToken } from './verifyTokens';
import type { NoDebtCertificateRecord, ReceiptRecord } from '../../src/types';

/** Verified documents: building details for the PDFs, rendering, and private Storage (split from verifiedDocsService.ts). */

export async function loadBuildingPdfSettings(): Promise<BuildingPdfSettings> {
  try {
    let snap = await adminDb.collection('building').doc('main').get();
    if (!snap.exists) {
      snap = await adminDb.collection('buildings').doc('building_main').get();
    }
    const data = snap.exists ? snap.data() : null;
    // Name, street and city come only from the building settings (src/domain/buildingIdentity.ts).
    const identity = buildingIdentityFrom(data);
    return {
      buildingName: committeeDisplayName(identity),
      buildingAddress: buildingAddressLine(identity),
      bankName: String(data?.bankName || 'מזרחי-טפחות').trim()
    };
  } catch {
    return { buildingName: committeeDisplayName(null), buildingAddress: '', bankName: 'מזרחי-טפחות' };
  }
}

export function formatHebrewDateSafe(isoDate: string): string | undefined {
  try {
    const parts = isoDate.slice(0, 10).split('-').map(Number);
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return undefined;
    const hd = new HDate(new Date(parts[0], parts[1] - 1, parts[2]));
    return hd.renderGematriya();
  } catch {
    return undefined;
  }
}

export async function savePrivatePdfToStorage(storagePath: string, pdfBuffer: Buffer): Promise<void> {
  const file = storageBucket.file(storagePath);
  await file.save(pdfBuffer, {
    contentType: 'application/pdf',
    metadata: {
      cacheControl: 'private, no-store'
    }
  });
}

export async function renderAndSaveReceiptPdf(
  receipt: ReceiptRecord,
  baseUrl: string
): Promise<Buffer> {
  const building = await loadBuildingPdfSettings();
  const token =
    receipt.verificationToken || signVerificationToken(receipt.verificationTokenId).token;
  const verificationUrl = `${baseUrl.replace(/\/+$/, '')}/verify/${token}`;

  const pdfBuffer = await renderReceiptPdf({
    building,
    receiptNumber: receipt.receiptNumber,
    issueDateIso: receipt.issueDate,
    hebrewDate: formatHebrewDateSafe(receipt.issueDate),
    accountName: receipt.accountName,
    ownerEmail: receipt.ownerEmail,
    apartmentsSummary: receipt.apartmentsSummary,
    amountAgorot: receipt.amountAgorot,
    paymentMethodLabel: receipt.paymentMethodLabel,
    paymentReference: receipt.paymentReference,
    paymentDateIso: receipt.paymentDate,
    breakdownRows: receipt.breakdownRows || [],
    cardBreakdown: receipt.cardBreakdown,
    verificationUrl,
    status: receipt.status
  });

  await savePrivatePdfToStorage(receipt.storagePath, pdfBuffer);
  return pdfBuffer;
}

export async function renderAndSaveNoDebtPdf(
  cert: NoDebtCertificateRecord,
  baseUrl: string
): Promise<Buffer> {
  const building = await loadBuildingPdfSettings();
  const token = cert.verificationToken || signVerificationToken(cert.verificationTokenId).token;
  const verificationUrl = `${baseUrl.replace(/\/+$/, '')}/verify/${token}`;

  const pdfBuffer = await renderNoDebtCertificatePdf({
    building,
    certificateNumber: cert.certificateNumber,
    issueDateIso: cert.issueDate,
    hebrewDate: formatHebrewDateSafe(cert.issueDate),
    asOfDateIso: cert.asOfDate,
    apartmentNumber: cert.apartmentNumber,
    entrance: cert.entrance,
    entranceNumber: cert.entranceNumber,
    apartmentLabel: cert.apartmentLabel || apartmentLabel(cert),
    floor: cert.floor,
    unitsLabel: cert.unitsLabel,
    ownerName: cert.ownerName,
    ownerEmail: cert.ownerEmail,
    coveredUntilMonth: cert.coveredUntilMonth,
    lastPaymentSummary: cert.lastPaymentSummary,
    balanceAsOfDateAgorot: cert.balanceAsOfDateAgorot,
    treasurerName: 'ועד הבית',
    verificationUrl,
    status: cert.status
  });

  await savePrivatePdfToStorage(cert.storagePath, pdfBuffer);
  return pdfBuffer;
}

export async function readOrRegeneratePdfFromStorage(
  storagePath: string,
  regenerate: () => Promise<Buffer>
): Promise<Buffer> {
  try {
    const file = storageBucket.file(storagePath);
    const [exists] = await file.exists();
    if (exists) {
      const [buffer] = await file.download();
      return buffer;
    }
  } catch (err) {
    console.warn('[VerifiedDocs] Storage download fallback to regenerate:', (err as any)?.message);
  }
  return await regenerate();
}
