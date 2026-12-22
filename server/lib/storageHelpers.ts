import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import { storageBucket } from './firebase';

const ALLOWED_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const ALLOWED_INVOICE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.pdf']);
const ALLOWED_DOCUMENT_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.csv',
  '.txt'
]);
const SAFE_FILENAME_REGEX = /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|gif)$/;
const SAFE_INVOICE_FILENAME_REGEX = /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|gif|pdf)$/;
const SAFE_DOCUMENT_FILENAME_REGEX =
  /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|gif|pdf|doc|docx|xls|xlsx|csv|txt)$/;

export const multerUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }
});

export function isValidStorageFilename(filename: string): boolean {
  return SAFE_FILENAME_REGEX.test(filename);
}

export function isValidInvoiceFilename(filename: string): boolean {
  return SAFE_INVOICE_FILENAME_REGEX.test(filename);
}

export function isValidDocumentFilename(filename: string): boolean {
  return SAFE_DOCUMENT_FILENAME_REGEX.test(filename);
}

/**
 * Content type of a stored file, from its (server-generated, whitelisted) extension only.
 * Never from the uploader: a file claimed to be an image could otherwise be served as HTML or
 * SVG from the app's own origin (stored XSS).
 */
const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};
const INLINE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.pdf']);

export function contentTypeForStoredFile(filename: string): string {
  return CONTENT_TYPE_BY_EXTENSION[path.extname(filename).toLowerCase()] || 'application/octet-stream';
}

/** Headers for serving a private stored file: fixed type, no sniffing, no scripts, no caching. */
export function setStoredFileHeaders(res: { setHeader: (k: string, v: string) => unknown }, filename: string): void {
  const ext = path.extname(filename).toLowerCase();
  res.setHeader('Content-Type', contentTypeForStoredFile(filename));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Pragma', 'no-cache');
  if (!INLINE_EXTENSIONS.has(ext)) {
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  }
}

/** The image type of a buffer by its magic bytes (JPEG, PNG, WebP, GIF), or null. */
export function detectImageExtension(buffer: Buffer): '.jpg' | '.png' | '.webp' | '.gif' | null {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return '.jpg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
  const gif = buffer.subarray(0, 6).toString('ascii');
  if (gif === 'GIF87a' || gif === 'GIF89a') return '.gif';
  return null;
}

/** True when the buffer is a PDF (starts with %PDF-). */
export function isPdfBuffer(buffer: Buffer): boolean {
  return Boolean(buffer && buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-');
}

export class UploadRejectedError extends Error {
  status = 400;
}

/** A service-call photo URL as stored by the upload endpoint, or '' (anything else is refused). */
export function cleanServiceCallPhotoUrl(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') return null;
  const m = value.match(/^\/api\/storage\/service-calls\/([^/]+)$/);
  return m && isValidStorageFilename(m[1]) ? value : null;
}

export function generateUnguessablePhotoFilename(originalName: string): string {
  const rawExt = path.extname(originalName || '').toLowerCase();
  const ext = ALLOWED_IMAGE_EXTENSIONS.has(rawExt) ? rawExt : '.jpg';
  return `${crypto.randomUUID()}-${crypto.randomBytes(16).toString('hex')}${ext}`;
}

export function generateUnguessableInvoiceFilename(originalName: string, mimeType?: string): string {
  const rawExt = path.extname(originalName || '').toLowerCase();
  let ext = ALLOWED_INVOICE_EXTENSIONS.has(rawExt) ? rawExt : '';
  if (!ext) {
    ext = (mimeType || '').toLowerCase().includes('pdf') ? '.pdf' : '.jpg';
  }
  return `${crypto.randomUUID()}-${crypto.randomBytes(16).toString('hex')}${ext}`;
}

export function generateUnguessableDocumentFilename(originalName: string, mimeType?: string): string {
  const rawExt = path.extname(originalName || '').toLowerCase();
  let ext = ALLOWED_DOCUMENT_EXTENSIONS.has(rawExt) ? rawExt : '';
  if (!ext) {
    const m = (mimeType || '').toLowerCase();
    if (m.includes('pdf')) ext = '.pdf';
    else if (m.startsWith('image/')) ext = '.jpg';
    else if (m.includes('spreadsheet') || m.includes('excel')) ext = '.xlsx';
    else if (m.includes('word')) ext = '.docx';
    else ext = '.pdf';
  }
  return `${crypto.randomUUID()}-${crypto.randomBytes(16).toString('hex')}${ext}`;
}

export function getStorageErrorDetails(err: any): { status: number; message: string } {
  if (err instanceof UploadRejectedError) return { status: 400, message: err.message };
  console.error('[Storage]', storageBucket.name, err?.code || '', err?.message || err);
  const code = err?.code || err?.status;
  const rawMsg = String(err?.message || err || '');

  if (code === 404 || rawMsg.includes('does not exist')) {
    return {
      status: 503,
      message:
        'אחסון הקבצים אינו זמין כרגע. נסו שוב מאוחר יותר; אם התקלה נמשכת, יש לבדוק את הגדרות האחסון.'
    };
  }
  if (code === 403 || code === 401 || rawMsg.includes('Permission') || rawMsg.includes('PERMISSION_DENIED')) {
    return {
      status: 403,
      message:
        'לשרת אין הרשאה לאחסון הקבצים. יש לבדוק את הרשאות חשבון השירות.'
    };
  }
  if (err instanceof UploadRejectedError) return { status: 400, message: err.message };
  return {
    status: 500,
    message: 'שגיאה בגישה לאחסון הקבצים. נסו שוב בעוד כמה דקות.'
  };
}

// Store service call photo strictly as an object in Firebase Cloud Storage (never in Firestore or local disk)
export async function storeServiceCallPhoto(buffer: Buffer, _originalName: string, _mimeType: string) {
  // The bytes decide: only real JPEG/PNG/WebP/GIF images are stored, under their true extension.
  const ext = detectImageExtension(buffer);
  if (!ext) throw new UploadRejectedError('ניתן לצרף תמונה בלבד (JPG, PNG, WebP או GIF).');
  const filename = generateUnguessablePhotoFilename(`photo${ext}`);
  const storagePath = `service-calls/${filename}`;

  const file = storageBucket.file(storagePath);
  await file.save(buffer, {
    contentType: contentTypeForStoredFile(filename),
    metadata: {
      cacheControl: 'private, no-store'
    }
  });

  const photoUrl = `/api/storage/service-calls/${filename}`;
  return { photoUrl, storagePath, filename };
}

export async function deleteServiceCallPhotoFile(storagePathOrUrl?: string) {
  if (!storagePathOrUrl) return;
  const filename = path.basename(storagePathOrUrl);
  if (!isValidStorageFilename(filename)) return;

  const storagePath = `service-calls/${filename}`;
  const file = storageBucket.file(storagePath);
  const [exists] = await file.exists();
  if (exists) {
    await file.delete();
  }
}

// Store expense invoice (image or PDF) strictly in Firebase Cloud Storage
export async function storeExpenseInvoice(buffer: Buffer, originalName: string, _mimeType: string) {
  // An invoice is a real image or a PDF; its stored type follows the bytes, not the uploader.
  const ext = isPdfBuffer(buffer) ? '.pdf' : detectImageExtension(buffer);
  if (!ext) throw new UploadRejectedError('ניתן לצרף תמונה (JPG/PNG/WebP) או קובץ PDF בלבד.');
  const filename = generateUnguessableInvoiceFilename(`invoice${ext}`);
  const storagePath = `invoices/${filename}`;
  const resolvedMime = contentTypeForStoredFile(filename);

  const file = storageBucket.file(storagePath);
  await file.save(buffer, {
    contentType: resolvedMime,
    metadata: {
      cacheControl: 'private, no-store'
    }
  });

  const invoiceUrl = `/api/storage/invoices/${filename}`;
  return { invoiceUrl, storagePath, filename, originalName: originalName || filename };
}

export async function deleteExpenseInvoiceFile(storagePathOrUrl?: string) {
  if (!storagePathOrUrl) return;
  const filename = path.basename(storagePathOrUrl);
  if (!isValidInvoiceFilename(filename)) return;

  const storagePath = `invoices/${filename}`;
  const file = storageBucket.file(storagePath);
  const [exists] = await file.exists();
  if (exists) {
    await file.delete();
  }
}

// Store general building document (PDF, image, Office) strictly in Firebase Cloud Storage
export async function storeBuildingDocument(buffer: Buffer, originalName: string, mimeType: string) {
  // Images and PDFs are recognised by their bytes; other allowed types keep their extension and
  // are always served as a download (setStoredFileHeaders), never rendered by the browser.
  const sniffed = isPdfBuffer(buffer) ? '.pdf' : detectImageExtension(buffer);
  const filename = sniffed
    ? generateUnguessableDocumentFilename(`document${sniffed}`)
    : generateUnguessableDocumentFilename(originalName, mimeType);
  const ext = path.extname(filename).toLowerCase();
  if (!sniffed && (INLINE_EXTENSIONS.has(ext))) {
    throw new UploadRejectedError('הקובץ אינו תמונה או PDF תקינים. ניתן להעלות PDF, תמונות, Word, Excel או CSV.');
  }
  const storagePath = `documents/${filename}`;
  const resolvedMime = contentTypeForStoredFile(filename);

  const file = storageBucket.file(storagePath);
  await file.save(buffer, {
    contentType: resolvedMime,
    metadata: {
      cacheControl: 'private, no-store'
    }
  });

  const fileUrl = `/api/storage/documents/${filename}`;
  return {
    fileUrl,
    storagePath,
    filename,
    originalName: originalName || filename,
    mimeType: resolvedMime,
    fileSize: buffer.length
  };
}

export async function deleteBuildingDocumentFile(storagePathOrUrl?: string) {
  if (!storagePathOrUrl) return;
  const filename = path.basename(storagePathOrUrl);
  if (!isValidDocumentFilename(filename)) return;

  const storagePath = `documents/${filename}`;
  const file = storageBucket.file(storagePath);
  const [exists] = await file.exists();
  if (exists) {
    await file.delete();
  }
}
