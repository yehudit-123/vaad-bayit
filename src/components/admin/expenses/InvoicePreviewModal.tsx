import React, { useEffect, useState } from 'react';
import { Download, FileText, AlertCircle, Loader2 } from 'lucide-react';
import { auth } from '../../../firebase';
import { Modal } from '../../common/Modal';
import { Button } from '../../common/Button';
import { apiErrorMessage, plainHebrewError } from '../../../utils/errorMessages';

export interface InvoicePreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  invoiceUrl: string | null;
  invoiceFileName?: string;
  title?: string;
}

function resolveFileTransportUrl(rawUrl: string): { url: string; expectsJsonBase64: boolean } {
  // Receipts, certificates and debt statements use the JSON base64 transport (/file), decoded into a local Blob URL.
  // Debt statements and owner documents are passed as their /file URL directly (they have no /pdf route).
  if (
    /^\/api\/(receipts|certificates)\/[^/?#]+\/pdf(\?.*)?$/i.test(rawUrl) ||
    /^\/api\/(debt-statements|owner\/documents\/(?:certificate|statement))\/[^/?#]+\/file$/i.test(rawUrl)
  ) {
    return {
      url: rawUrl.replace(/\/pdf(\?.*)?$/i, '/file'),
      expectsJsonBase64: true
    };
  }
  return { url: rawUrl, expectsJsonBase64: false };
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binaryStr = window.atob(base64);
  const len = binaryStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/pdf' });
}

export const InvoicePreviewModal: React.FC<InvoicePreviewModalProps> = ({
  isOpen,
  onClose,
  invoiceUrl,
  invoiceFileName,
  title
}) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [resolvedFileName, setResolvedFileName] = useState<string | undefined>(invoiceFileName);
  const [mimeType, setMimeType] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setResolvedFileName(invoiceFileName);
  }, [invoiceFileName]);

  useEffect(() => {
    if (!isOpen || !invoiceUrl) {
      setBlobUrl(null);
      setError(null);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;

    async function fetchProtectedFile() {
      setLoading(true);
      setError(null);
      try {
        const user = auth.currentUser;
        if (!user) {
          throw new Error('נדרשת התחברות למערכת לצפייה והורדת הקובץ.');
        }
        const token = await user.getIdToken();
        const { url: targetUrl, expectsJsonBase64 } = resolveFileTransportUrl(invoiceUrl!);

        const resp = await fetch(targetUrl, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: expectsJsonBase64 ? 'application/json' : '*/*'
          }
        });

        if (!resp.ok) {
          const json = await resp.json().catch(() => null); // non-JSON response (e.g., proxy error)
          throw new Error(`לא ניתן להוריד את הקובץ. ${apiErrorMessage(resp.status, json)}`);
        }

        const contentType = (resp.headers.get('content-type') || '').toLowerCase();
        let blob: Blob;
        let finalMime = contentType;

        if (expectsJsonBase64 || contentType.includes('application/json')) {
          const payload = await resp.json();
          if (!payload?.success || !payload?.base64) {
            throw new Error(
              `לא ניתן להוריד את הקובץ. ${plainHebrewError(payload?.error, 'התשובה מהשרת אינה תקינה. נסו שוב.')}`
            );
          }
          finalMime = String(payload.mimeType || 'application/pdf');
          blob = base64ToBlob(String(payload.base64), finalMime);
          if (!cancelled && payload.fileName && !invoiceFileName) {
            setResolvedFileName(String(payload.fileName));
          }
        } else {
          blob = await resp.blob();
          finalMime = contentType || blob.type || '';
        }

        createdUrl = URL.createObjectURL(blob);
        if (!cancelled) {
          setMimeType(finalMime);
          setBlobUrl(createdUrl);
        } else {
          URL.revokeObjectURL(createdUrl);
        }
      } catch (err: any) {
        if (!cancelled) {
          setError(plainHebrewError(err, 'אירעה שגיאה בלתי צפויה בטעינת הקובץ.'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchProtectedFile();

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [isOpen, invoiceUrl, invoiceFileName]);

  const effectiveFileName = resolvedFileName || invoiceFileName;
  const lowerName = (effectiveFileName || invoiceUrl || '').toLowerCase();
  const isPdf = mimeType.toLowerCase().includes('pdf') || lowerName.endsWith('.pdf');
  const isImage =
    mimeType.toLowerCase().startsWith('image/') ||
    /\.(jpg|jpeg|png|webp|gif|heic)$/i.test(lowerName);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title || 'צפייה במסמך'}
      description={invoiceFileName || 'מסמך מאוחסן באופן מאובטח באחסון הענן'}
      maxWidth="2xl"
    >
      {loading && (
        <div className="flex flex-col items-center justify-center py-16 gap-3 text-sand-500">
          <Loader2 className="w-8 h-8 animate-spin text-brand-700" />
          <p className="text-sm font-medium">טוען קובץ מאובטח מאחסון הענן...</p>
        </div>
      )}

      {!loading && error && (
        <div className="flex items-center gap-3 p-4 rounded-2xl bg-danger-50 border border-danger-200 text-danger-800 text-sm">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!loading && !error && blobUrl && (
        <div className="space-y-4">
          {isPdf ? (
            <iframe
              src={blobUrl}
              title={invoiceFileName || 'מסמך PDF'}
              className="w-full h-[65vh] rounded-2xl border border-sand-200 bg-sand-50"
            />
          ) : isImage ? (
            <div className="flex justify-center bg-sand-50 rounded-2xl border border-sand-200 p-3">
              <img
                src={blobUrl}
                alt={invoiceFileName || 'מסמך'}
                className="max-h-[65vh] max-w-full rounded-xl object-contain"
              />
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center text-center bg-sand-50 rounded-2xl border border-sand-200 p-10 space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-brand-100 text-brand-800 flex items-center justify-center">
                <FileText className="w-7 h-7" />
              </div>
              <p className="text-sm font-bold text-sand-900">
                {invoiceFileName || 'מסמך מצורף'}
              </p>
              <p className="text-xs text-sand-500 max-w-sm">
                סוג קובץ זה אינו מוצג בתצוגה מקדימה בדפדפן. ניתן להוריד את הקובץ המאובטח למחשב לצפייה.
              </p>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-sand-100">
            <div className="flex items-center gap-2 text-xs text-sand-500 truncate">
              <FileText className="w-4 h-4 text-brand-700 shrink-0" />
              <span className="truncate">{invoiceFileName || 'קובץ מצורף'}</span>
            </div>
            <div className="flex items-center gap-2">
              <a
                href={blobUrl}
                download={invoiceFileName || (isPdf ? 'document.pdf' : 'document')}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-brand-700 hover:bg-brand-600 text-white text-sm font-semibold transition"
              >
                <Download className="w-4 h-4" />
                <span>הורדת קובץ</span>
              </a>
              <Button variant="outline" size="sm" onClick={onClose}>
                סגור
              </Button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
};
