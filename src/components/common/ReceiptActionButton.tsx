import React, { useState } from 'react';
import { Receipt, Loader2, FileCheck2, Ban } from 'lucide-react';
import { authApiFetch } from '../../utils/apiClient';
import type { PaymentStatus } from '../../types';
import { plainHebrewError } from '../../utils/errorMessages';

export interface IssuedReceiptSummary {
  id: string;
  receiptNumber: string;
  status: 'VALID' | 'CANCELLED';
  fileName?: string;
}

interface ReceiptActionButtonProps {
  paymentId: string;
  paymentStatus?: PaymentStatus;
  receiptId?: string;
  receiptNumber?: string;
  receiptStatus?: 'VALID' | 'CANCELLED';
  onOpenPdf: (url: string, fileName: string, title: string) => void;
  onReceiptIssued?: (paymentId: string, receipt: IssuedReceiptSummary) => void;
  compact?: boolean;
}

export const ReceiptActionButton: React.FC<ReceiptActionButtonProps> = ({
  paymentId,
  paymentStatus,
  receiptId,
  receiptNumber,
  receiptStatus,
  onOpenPdf,
  onReceiptIssued,
  compact = false
}) => {
  const [localReceipt, setLocalReceipt] = useState<IssuedReceiptSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const effectiveId = localReceipt?.id || receiptId;
  const effectiveNum = localReceipt?.receiptNumber || receiptNumber;
  const effectiveStatus = localReceipt?.status || receiptStatus || 'VALID';

  const handleOpenExisting = () => {
    if (!effectiveId) return;
    const fileName = `receipt-${effectiveNum || effectiveId}.pdf`;
    const title = effectiveNum ? `קבלה מס׳ ${effectiveNum}` : 'קבלה רשמית';
    onOpenPdf(`/api/receipts/${encodeURIComponent(effectiveId)}/pdf`, fileName, title);
  };

  const handleGenerate = async () => {
    setLoading(true);
    setErrMsg(null);
    try {
      const res = await authApiFetch<{
        success: boolean;
        receipt: IssuedReceiptSummary;
      }>('/api/receipts/generate-for-payment', {
        method: 'POST',
        body: JSON.stringify({ paymentId })
      });
      if (res?.success && res.receipt) {
        setLocalReceipt(res.receipt);
        onReceiptIssued?.(paymentId, res.receipt);
        const fileName = res.receipt.fileName || `receipt-${res.receipt.receiptNumber}.pdf`;
        onOpenPdf(
          `/api/receipts/${encodeURIComponent(res.receipt.id)}/pdf`,
          fileName,
          `קבלה מס׳ ${res.receipt.receiptNumber}`
        );
      }
    } catch (err: any) {
      setErrMsg(plainHebrewError(err, 'שגיאה בהפקת הקבלה'));
    } finally {
      setLoading(false);
    }
  };

  if (effectiveId) {
    const isCancelled = effectiveStatus === 'CANCELLED' || paymentStatus === 'CANCELLED';
    return (
      <button
        type="button"
        onClick={handleOpenExisting}
        title={isCancelled ? 'צפייה בקבלה שבוטלה (PDF בארכיון)' : 'צפייה והורדת קבלה רשמית'}
        className={`inline-flex items-center gap-1.5 rounded-xl font-bold transition cursor-pointer border ${
          compact ? 'px-2.5 py-1 text-[12px]' : 'px-3 py-1.5 text-xs'
        } ${
          isCancelled
            ? 'bg-danger-50 text-danger-800 border-danger-200 hover:bg-danger-100'
            : 'bg-brand-50 text-brand-800 border-brand-200 hover:bg-brand-100'
        }`}
      >
        {isCancelled ? (
          <Ban className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
        )}
        <span>
          {isCancelled
            ? `מבוטלת${effectiveNum ? ` (${effectiveNum})` : ''}`
            : effectiveNum
            ? `קבלה ${effectiveNum}`
            : 'צפייה בקבלה'}
        </span>
      </button>
    );
  }

  if (paymentStatus && paymentStatus !== 'CONFIRMED') {
    return null;
  }

  return (
    <div className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={handleGenerate}
        disabled={loading}
        className={`inline-flex items-center gap-1.5 rounded-xl font-bold transition cursor-pointer border bg-white text-sand-700 border-sand-300 hover:border-brand-600 hover:text-brand-800 disabled:opacity-50 ${
          compact ? 'px-2.5 py-1 text-[12px]' : 'px-3 py-1.5 text-xs'
        }`}
      >
        {loading ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        ) : (
          <Receipt className="w-3.5 h-3.5 shrink-0" />
        )}
        <span>{loading ? 'מפיק...' : 'הפק קבלה'}</span>
      </button>
      {errMsg && <span className="text-[12px] text-danger-600 font-semibold">{errMsg}</span>}
    </div>
  );
};
