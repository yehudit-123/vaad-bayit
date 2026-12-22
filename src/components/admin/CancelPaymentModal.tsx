import React, { useState } from 'react';
import { AlertTriangle, Ban } from 'lucide-react';
import { Modal } from '../common/Modal';
import { Button } from '../common/Button';
import { useAuth } from '../../context/AuthContext';
import { formatAgorot } from '../../utils/money';
import type { LedgerEntry } from '../../types';
import { plainHebrewError } from '../../utils/errorMessages';

interface CancelPaymentModalProps {
  payment: LedgerEntry | null;
  onClose: () => void;
  onCancelled: () => void;
}

export const CancelPaymentModal: React.FC<CancelPaymentModalProps> = ({
  payment,
  onClose,
  onCancelled
}) => {
  const { triggerReAuth } = useAuth();
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payment) return;
    if (!reason.trim()) {
      setError('יש להזין סיבת ביטול.');
      return;
    }

    // Payment cancellation requires TOTP re-authentication (verified on the server).
    triggerReAuth('ביטול תשלום מאושר', () => {
      void submitCancellation();
    });
  };

  const submitCancellation = async () => {
    if (!payment) return;
    setSubmitting(true);
    setError(null);
    try {
      const resp = await fetch('/api/ledger/cancel-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentEntryId: payment.id,
          reason: reason.trim()
        })
      });
      const data = await resp.json();
      if (!resp.ok || !data.success) {
        throw new Error(data.error || 'שגיאה בביטול התשלום');
      }
      setReason('');
      window.dispatchEvent(new Event('app:data-refreshed'));
      onCancelled();
      onClose();
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בביטול התשלום'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={Boolean(payment)}
      onClose={() => {
        setError(null);
        setReason('');
        onClose();
      }}
      title="ביטול תשלום מאושר"
      description="פעולה זו רושמת פקודת ביטול נגדית בכרטסת ומעדכנת את יתרת הדייר ואת סטטוס הקבלה."
      maxWidth="md"
    >
      {payment && (
        <form onSubmit={handleSubmit} className="space-y-4" dir="rtl">
          <div className="p-3.5 bg-warning-50 border border-warning-200 rounded-2xl text-xs text-warning-950 space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-warning-600 shrink-0" />
              <span>פרטי התשלום המבוטל</span>
            </div>
            <p>
              סכום: <span className="font-mono font-bold">{formatAgorot(payment.amountAgorot)}</span> • חודש{' '}
              <span className="font-mono font-bold">{payment.effectiveMonth}</span>
            </p>
            {payment.receiptNumber && (
              <p className="text-danger-800 font-semibold">
                לתשלום זה הופקה קבלה מס׳ {payment.receiptNumber}: קובץ ה-PDF יישמר בארכיון אך סטטוס האימות שלה ב-QR ישתנה מיידית ל״מבוטל״.
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-sand-700 mb-1.5">
              סיבת הביטול (שדה חובה)
            </label>
            <textarea
              aria-label="סיבת הביטול (שדה חובה)"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="לדוגמה: שיק חוזר / רישום כפול / טעות בסכום..."
              className="w-full p-3 bg-white border border-sand-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-danger-500"
              required
            />
          </div>

          {error && (
            <div className="p-3 bg-danger-50 border border-danger-200 rounded-xl text-xs text-danger-800 font-semibold">
              {error}
            </div>
          )}

          <div className="dialog-actions flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              חזרה
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              isLoading={submitting}
              icon={<Ban className="w-4 h-4" />}
            >
              אישור ביטול תשלום
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
};
