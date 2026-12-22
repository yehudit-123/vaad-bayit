import React, { useState } from 'react';
import { FileCheck2, AlertCircle, CheckCircle2, FileWarning, Download } from 'lucide-react';
import { authApiFetch } from '../../utils/apiClient';
import { formatAgorot } from '../../utils/money';
import { InvoicePreviewModal } from '../admin/expenses/InvoicePreviewModal';
import type { Apartment } from '../../types';
import { plainHebrewError } from '../../utils/errorMessages';
import { apartmentLabel, compareApartments } from '../../domain/apartmentLabel';
import { ApartmentOptions } from '../common/EntranceOptions';

interface IssuedDocument {
  kind: 'NO_DEBT_CERTIFICATE' | 'DEBT_STATEMENT';
  id: string;
  number: string;
  apartmentLabel: string;
  fileName: string;
  totalDebtAgorot?: number;
}

/**
 * Owner portal: "הפקת אישור מצב חוב" for one of the owner's own apartments, dated today.
 * The server decides: no debt -> no-debt certificate; open debt -> debt statement.
 */
export const OwnerDebtDocument: React.FC<{ apartments: Apartment[] }> = ({ apartments }) => {
  const sorted = apartments.slice().sort(compareApartments);
  const [apartmentId, setApartmentId] = useState(sorted[0]?.id || '');
  const [issuing, setIssuing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<IssuedDocument | null>(null);
  const [preview, setPreview] = useState(false);

  if (sorted.length === 0) return null;

  const issue = async () => {
    setIssuing(true);
    setError(null);
    setIssued(null);
    try {
      const res = await authApiFetch<any>('/api/owner/debt-documents', {
        method: 'POST',
        body: JSON.stringify({ apartmentId: apartmentId || sorted[0].id })
      });
      const doc: IssuedDocument =
        res.kind === 'NO_DEBT_CERTIFICATE'
          ? { kind: res.kind, id: res.certificate.id, number: res.certificate.certificateNumber, apartmentLabel: res.certificate.apartmentLabel || apartmentLabel(res.certificate), fileName: res.certificate.fileName }
          : { kind: res.kind, id: res.statement.id, number: res.statement.statementNumber, apartmentLabel: res.statement.apartmentLabel || apartmentLabel(res.statement), fileName: res.statement.fileName, totalDebtAgorot: res.statement.totalDebtAgorot };
      setIssued(doc);
      setPreview(true);
    } catch (err: any) {
      setError(plainHebrewError(err, 'לא ניתן להפיק את המסמך כעת. נסו שוב בעוד רגע.'));
    } finally {
      setIssuing(false);
    }
  };

  const pdfUrl = issued
    ? `/api/owner/documents/${issued.kind === 'NO_DEBT_CERTIFICATE' ? 'certificate' : 'statement'}/${encodeURIComponent(issued.id)}/file`
    : null;
  const title = issued ? `${issued.kind === 'NO_DEBT_CERTIFICATE' ? 'אישור היעדר חובות' : 'מסמך מצב חובות'} ${issued.number}` : '';

  return (
    <section className="@container bg-white rounded-3xl p-5 sm:p-6 border border-sand-200/80 shadow-xs space-y-4" data-testid="owner-debt-document" dir="rtl">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-2xl bg-brand-50 border border-brand-200 flex items-center justify-center shrink-0">
          <FileCheck2 className="w-5 h-5 text-brand-700" />
        </div>
        <div>
          <h3 className="font-heading text-lg font-extrabold text-sand-900">אישור מצב חוב לדירה</h3>
          <p className="text-sm text-sand-600">
            מסמך רשמי עם קוד QR לאימות, נכון להיום. אם אין חוב פתוח יופק אישור היעדר חובות; אם יש חוב פתוח יופק מסמך מצב חובות עם פירוט החודשים ואופן התשלום.
          </p>
        </div>
      </div>

      {/* Side by side when the card is wide enough (not by window width: narrow in the wide home side column). */}
      <div className="flex flex-col @md:flex-row @md:items-end gap-3">
        {sorted.length > 1 && (
          <label className="flex flex-col gap-1.5 text-sm font-bold text-sand-700">
            בחירת דירה
            <select
              value={apartmentId}
              onChange={(e) => setApartmentId(e.target.value)}
              className="min-h-[44px] px-3 rounded-xl border border-sand-300 bg-white text-sm font-semibold text-sand-800 focus:outline-none focus:ring-2 focus:ring-brand-600"
            >
              <ApartmentOptions apartments={sorted} />
            </select>
          </label>
        )}
        <button
          type="button"
          onClick={() => void issue()}
          disabled={issuing}
          className="min-h-[48px] px-6 rounded-full bg-brand-700 hover:bg-brand-600 disabled:opacity-60 text-white font-bold text-base flex items-center justify-center gap-2 cursor-pointer"
        >
          <FileCheck2 className="w-5 h-5" />
          <span>{issuing ? 'מפיק מסמך...' : 'הפקת אישור מצב חוב'}</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="p-3.5 bg-danger-50 border border-danger-200 rounded-2xl flex items-start gap-2.5 text-danger-900 text-sm font-semibold" data-testid="owner-debt-document-error">
          <AlertCircle className="w-5 h-5 text-danger-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {issued && (
        <div
          className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            issued.kind === 'NO_DEBT_CERTIFICATE' ? 'bg-success-50 border-success-200 text-success-950' : 'bg-warning-50 border-warning-300 text-warning-950'
          }`}
          data-testid="owner-debt-document-result"
          data-kind={issued.kind}
        >
          <div className="flex items-start gap-2.5 text-sm font-semibold">
            {issued.kind === 'NO_DEBT_CERTIFICATE' ? (
              <>
                <CheckCircle2 className="w-5 h-5 text-success-600 shrink-0" />
                <span>אין חוב פתוח לדירה <bdi dir="rtl" data-apt-label="">{issued.apartmentLabel}</bdi>. הופק אישור היעדר חובות מס׳ <bdi>{issued.number}</bdi>.</span>
              </>
            ) : (
              <>
                <FileWarning className="w-5 h-5 text-warning-700 shrink-0" />
                <span>
                  לדירה <bdi dir="rtl" data-apt-label="">{issued.apartmentLabel}</bdi> קיים חוב פתוח בסך {formatAgorot(issued.totalDebtAgorot || 0)}. הופק מסמך מצב חובות מס׳ <bdi>{issued.number}</bdi>.
                </span>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={() => setPreview(true)}
            className="min-h-[44px] px-4 rounded-full border border-current font-bold text-sm flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>צפייה / הורדה</span>
          </button>
        </div>
      )}

      <InvoicePreviewModal
        isOpen={preview && Boolean(pdfUrl)}
        onClose={() => setPreview(false)}
        invoiceUrl={pdfUrl}
        invoiceFileName={issued?.fileName}
        title={title}
      />
    </section>
  );
};
