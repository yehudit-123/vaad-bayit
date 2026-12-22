import React, { useEffect, useState } from 'react';
import {
  FileCheck2,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Download,
  Calendar,
  FileWarning
} from 'lucide-react';
import { apartmentLabel } from '../../domain/apartmentLabel';
import { AptLabel } from '../common/AptLabel';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import { authApiFetch } from '../../utils/apiClient';
import { formatAgorot } from '../../utils/money';
import type { Apartment, DebtStatementRecord, NoDebtCertificateRecord } from '../../types';
import { plainHebrewError } from '../../utils/errorMessages';
import { ApartmentOptions } from '../common/EntranceOptions';

interface NoDebtCertificateModalProps {
  isOpen: boolean;
  onClose: () => void;
  ownerAccountId: string;
  ownerName: string;
  apartments: Apartment[];
  onOpenPdf: (url: string, fileName: string, title: string) => void;
}

export const NoDebtCertificateModal: React.FC<NoDebtCertificateModalProps> = ({
  isOpen,
  onClose,
  ownerAccountId,
  ownerName,
  apartments,
  onOpenPdf
}) => {
  const [selectedApartmentId, setSelectedApartmentId] = useState<string>(apartments[0]?.id || '');
  const [asOfDate, setAsOfDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [certificates, setCertificates] = useState<NoDebtCertificateRecord[]>([]);
  const [statements, setStatements] = useState<DebtStatementRecord[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (apartments.length > 0 && !apartments.some((a) => a.id === selectedApartmentId)) {
      setSelectedApartmentId(apartments[0].id);
    }
  }, [apartments, selectedApartmentId]);

  useEffect(() => {
    if (!isOpen || !ownerAccountId) return;
    let active = true;
    setLoadingList(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    Promise.all([
      authApiFetch<{ success: boolean; certificates: NoDebtCertificateRecord[] }>(
        `/api/certificates?ownerAccountId=${encodeURIComponent(ownerAccountId)}`
      ),
      authApiFetch<{ success: boolean; statements: DebtStatementRecord[] }>(
        `/api/debt-statements?ownerAccountId=${encodeURIComponent(ownerAccountId)}`
      )
    ])
      .then(([res, stRes]) => {
        if (active && res?.success) {
          setCertificates(res.certificates || []);
        }
        if (active && stRes?.success) {
          setStatements(stRes.statements || []);
        }
      })
      .catch((err) => {
        if (active) setErrorMsg(plainHebrewError(err, 'שגיאה בטעינת היסטוריית אישורים'));
      })
      .finally(() => {
        if (active) setLoadingList(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, ownerAccountId]);

  // One button, like the owner portal: the server issues the right document for the date
  // (no debt -> no-debt certificate; open debt -> debt statement).
  const handleIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedApartmentId || !asOfDate) return;
    setIssuing(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await authApiFetch<
        | { success: boolean; kind: 'NO_DEBT_CERTIFICATE'; certificate: NoDebtCertificateRecord }
        | { success: boolean; kind: 'DEBT_STATEMENT'; statement: DebtStatementRecord }
      >('/api/debt-documents', {
        method: 'POST',
        body: JSON.stringify({ apartmentId: selectedApartmentId, asOfDate })
      });
      if (res?.success && res.kind === 'NO_DEBT_CERTIFICATE') {
        const cert = res.certificate;
        setCertificates((prev) => [cert, ...prev]);
        setSuccessMsg(`אין חוב פתוח בדירה. הופק אישור היעדר חובות מס׳ ${cert.certificateNumber}.`);
        onOpenPdf(
          `/api/certificates/${encodeURIComponent(cert.id)}/pdf`,
          cert.fileName || `no-debt-${cert.certificateNumber}.pdf`,
          `אישור היעדר חובות ${cert.certificateNumber}`
        );
      } else if (res?.success && res.kind === 'DEBT_STATEMENT') {
        const st = res.statement;
        setStatements((prev) => [st, ...prev]);
        setSuccessMsg(`בדירה קיים חוב פתוח בסך ${formatAgorot(st.totalDebtAgorot)}. הופק מסמך מצב חובות מס׳ ${st.statementNumber}.`);
        onOpenPdf(
          `/api/debt-statements/${encodeURIComponent(st.id)}/file`,
          st.fileName || `debt-statement-${st.statementNumber}.pdf`,
          `מסמך מצב חובות ${st.statementNumber}`
        );
      }
    } catch (err: any) {
      setErrorMsg(plainHebrewError(err, 'לא הצלחנו להפיק את המסמך. נסו שוב בעוד רגע.'));
    } finally {
      setIssuing(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="אישור מצב חוב"
      description={`חשבון בעלים: ${ownerName} • המערכת מפיקה את המסמך המתאים לתאריך החתך: אישור היעדר חובות כשאין חוב פתוח, או מסמך מצב חובות כשיש חוב פתוח`}
      maxWidth="lg"
    >
      <div className="space-y-6" dir="rtl">
        <form onSubmit={handleIssue} className="space-y-4 bg-sand-50 p-4 rounded-2xl border border-sand-200">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-sand-700 mb-1.5">בחירת דירה</label>
              <select
                aria-label="בחירת דירה"
                value={selectedApartmentId}
                onChange={(e) => setSelectedApartmentId(e.target.value)}
                className="w-full px-3 py-2.5 bg-white border border-sand-300 rounded-xl text-sm font-semibold text-sand-800 focus:outline-none focus:ring-2 focus:ring-brand-600"
                required
              >
                <ApartmentOptions apartments={apartments} textOf={(apt) => `דירה ${apartmentLabel(apt)} (קומה ${apt.floor})`} />
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-sand-700 mb-1.5">
                נכון לתאריך (תאריך חתך)
              </label>
              <div className="relative">
                <input
                  aria-label="נכון לתאריך (תאריך חתך)"
                  type="date"
                  value={asOfDate}
                  onChange={(e) => setAsOfDate(e.target.value)}
                  className="w-full px-3 py-2.5 bg-white border border-sand-300 rounded-xl text-sm font-mono font-semibold text-sand-800 focus:outline-none focus:ring-2 focus:ring-brand-600"
                  required
                />
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3.5 bg-danger-50 border border-danger-200 rounded-xl flex items-start gap-2.5 text-danger-900 text-xs font-semibold">
              <AlertCircle className="w-4 h-4 text-danger-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3.5 bg-success-50 border border-success-200 rounded-xl flex items-start gap-2.5 text-success-900 text-xs font-semibold">
              <CheckCircle2 className="w-4 h-4 text-success-600 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="flex justify-end">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              isLoading={issuing}
              disabled={!selectedApartmentId}
              icon={<FileCheck2 className="w-4 h-4" />}
            >
              הפקת אישור מצב חוב (PDF + QR)
            </Button>
          </div>
        </form>

        {/* Previously Issued Certificates */}
        <div className="space-y-2.5">
          <h4 className="text-xs font-bold text-sand-700 flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-brand-700" />
            <span>אישורים שהופקו בעבר לחשבון זה ({certificates.length})</span>
          </h4>

          {loadingList ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-sand-500">
              <Loader2 className="w-4 h-4 animate-spin text-brand-700" />
              <span>טוען אישורים...</span>
            </div>
          ) : certificates.length === 0 ? (
            <div className="p-5 bg-sand-50 border border-sand-200 rounded-2xl text-center text-xs text-sand-500">
              טרם הופקו אישורי היעדר חובות לדירות בחשבון זה.
            </div>
          ) : (
            <div className="divide-y divide-sand-100 border border-sand-200 rounded-2xl overflow-hidden max-h-60 overflow-y-auto">
              {certificates.map((cert) => (
                <div
                  key={cert.id}
                  className="p-3.5 bg-white flex items-center justify-between gap-3 hover:bg-sand-50/70"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-heading font-bold text-sm text-sand-900" dir="ltr">
                        {cert.certificateNumber}
                      </span>
                      <span className="text-xs font-semibold text-brand-800 bg-brand-50 px-2 py-0.5 rounded-full border border-brand-200">
                        דירה <AptLabel apt={cert} />
                      </span>
                    </div>
                    <p className="text-[12px] text-sand-500 mt-1">
                      נכון לתאריך {cert.asOfDate} • הופק ב-{cert.issueDate} • יתרה:{' '}
                      {formatAgorot(cert.balanceAsOfDateAgorot || 0)}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onOpenPdf(
                        `/api/certificates/${encodeURIComponent(cert.id)}/pdf`,
                        cert.fileName || `no-debt-${cert.certificateNumber}.pdf`,
                        `אישור היעדר חובות ${cert.certificateNumber}`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-700 hover:bg-brand-600 text-white text-xs font-bold transition cursor-pointer shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>צפייה / הורדה</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Previously Issued Debt Statements */}
        {statements.length > 0 && (
          <div className="space-y-2.5">
            <h4 className="text-xs font-bold text-sand-700 flex items-center gap-1.5">
              <FileWarning className="w-4 h-4 text-warning-700" />
              <span>מסמכי מצב חובות שהופקו לחשבון זה ({statements.length})</span>
            </h4>
            <div className="divide-y divide-sand-100 border border-sand-200 rounded-2xl overflow-hidden max-h-60 overflow-y-auto">
              {statements.map((st) => (
                <div key={st.id} className="p-3.5 bg-white flex items-center justify-between gap-3 hover:bg-sand-50/70">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-heading font-bold text-sm text-sand-900" dir="ltr">{st.statementNumber}</span>
                      <span className="text-xs font-semibold text-warning-900 bg-warning-50 px-2 py-0.5 rounded-full border border-warning-200">
                        דירה <AptLabel apt={st} />
                      </span>
                      {st.issuedByRole === 'OWNER' && (
                        <span className="text-[12px] font-bold text-sand-600">הופק ע״י בעל הדירה</span>
                      )}
                    </div>
                    <p className="text-[12px] text-sand-500 mt-1">
                      נכון לתאריך {st.asOfDate} • הופק ב-{st.issueDate} • חוב פתוח: {formatAgorot(st.totalDebtAgorot || 0)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenPdf(
                        `/api/debt-statements/${encodeURIComponent(st.id)}/file`,
                        st.fileName || `debt-statement-${st.statementNumber}.pdf`,
                        `מסמך מצב חובות ${st.statementNumber}`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-700 hover:bg-brand-600 text-white text-xs font-bold transition cursor-pointer shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>צפייה / הורדה</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
