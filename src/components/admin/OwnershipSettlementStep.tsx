import React from 'react';
import { Button } from '../common/Button';
import { OwnerAccount } from '../../types';
import {
  OwnershipSettlementPreview,
  CreditSettlementAction
} from '../../domain/ownershipSettlement';
import { apartmentLabel } from '../../domain/apartmentLabel';
import { formatAgorot } from '../../utils/money';
import { AlertCircle, CheckCircle2, DollarSign } from 'lucide-react';
import { ApartmentOptions } from '../common/EntranceOptions';

export interface OwnershipSettlementStepProps {
  departingOwner: OwnerAccount | null;
  preview: OwnershipSettlementPreview;
  creditAction: CreditSettlementAction;
  onChangeCreditAction: (action: CreditSettlementAction) => void;
  creditTransferApartmentId: string;
  onChangeTransferApartmentId: (aptId: string) => void;
  refundBankDetails: string;
  onChangeRefundBankDetails: (val: string) => void;
  onBack: () => void;
  onNext: () => void;
}

export const OwnershipSettlementStep: React.FC<OwnershipSettlementStepProps> = ({
  departingOwner,
  preview,
  creditAction,
  onChangeCreditAction,
  creditTransferApartmentId,
  onChangeTransferApartmentId,
  refundBankDetails,
  onChangeRefundBankDetails,
  onBack,
  onNext
}) => {
  return (
    <div className="space-y-4">
      <h4 className="font-heading font-extrabold text-base text-sand-900 flex items-center gap-2">
        <DollarSign className="w-5 h-5 text-brand-800" />
        <span>שלב 2: הסדרת כספים עבור הבעלים היוצא ({departingOwner?.name || 'ללא בעלים'})</span>
      </h4>

      {/* Status 1: Open Debt */}
      {preview.openDebtAgorot > 0 && (
        <div className="p-4 bg-danger-50 border border-danger-300 rounded-2xl space-y-2">
          <div className="flex items-center gap-2 text-danger-900 font-bold text-sm">
            <AlertCircle className="w-4 h-4 text-danger-700 shrink-0" />
            <span className="tabular-nums">
              קיימת יתרת חוב פתוחה: {formatAgorot(preview.openDebtAgorot)}
              {preview.apartmentDebtAgorot > 0 && preview.apartmentDebtAgorot !== preview.openDebtAgorot
                ? ` (מתוכם ${formatAgorot(preview.apartmentDebtAgorot)} על דירה זו)`
                : ''}
            </span>
          </div>
          <p className="text-xs text-danger-800 leading-relaxed">
            על פי מפרט המערכת (סעיף A4), <span className="font-bold">החוב הפתוח נשאר רשום על שם הבעלים היוצא</span>{' '}
            ({departingOwner?.name}) בארכיון לצורך המשך גבייה. הבעלים החדש יתחיל ממועד הכניסה עם דף חלק וללא חובות עבר.
          </p>
        </div>
      )}

      {/* Status 2: Credit Balance */}
      {preview.creditAgorot > 0 ? (
        <div className="p-4 bg-success-50 border border-success-300 rounded-2xl space-y-3">
          <div className="flex items-center gap-2 text-success-900 font-bold text-sm">
            <CheckCircle2 className="w-4 h-4 text-success-700 shrink-0" />
            <span className="tabular-nums">
              קיימת יתרת זכות לטובת הבעלים: {formatAgorot(preview.creditAgorot)}
            </span>
          </div>
          <p className="text-xs text-success-800">
            בחרו כיצד להסדיר את יתרת הזכות בסיום הבעלות בדירה זו:
          </p>

          <div className="space-y-2 pt-1 text-xs">
            {preview.isMultiApartmentOwner && (
              <label className="flex items-start gap-2.5 p-3 bg-white rounded-xl border border-success-200 cursor-pointer">
                <input
                  type="radio"
                  name="creditAction"
                  value="TRANSFER_TO_REMAINING_APARTMENT"
                  checked={creditAction === 'TRANSFER_TO_REMAINING_APARTMENT'}
                  onChange={() => onChangeCreditAction('TRANSFER_TO_REMAINING_APARTMENT')}
                  className="mt-0.5 text-brand-800 focus:ring-brand-700"
                />
                <div className="flex-1 space-y-2">
                  <span className="font-bold text-sand-900 block">
                    העברת יתרת הזכות ({formatAgorot(preview.creditAgorot)}) לדירה הנותרת של הבעלים בבניין
                  </span>
                  <span className="text-sand-600 block">
                    הזכות תישאר ביתרת החשבון המשותפת של הבעלים ותוקצה אוטומטית לחודשים הבאים בדירתו הנוספת.
                  </span>
                  {creditAction === 'TRANSFER_TO_REMAINING_APARTMENT' &&
                    preview.remainingApartments.length > 1 && (
                      <select
                        value={creditTransferApartmentId}
                        onChange={(e) => onChangeTransferApartmentId(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-sand-300 bg-white text-sm font-semibold text-sand-800"
                      >
                        <ApartmentOptions apartments={preview.remainingApartments} />
                      </select>
                    )}
                </div>
              </label>
            )}

            <label className="flex items-start gap-2.5 p-3 bg-white rounded-xl border border-success-200 cursor-pointer">
              <input
                type="radio"
                name="creditAction"
                value="REFUND"
                checked={creditAction === 'REFUND'}
                onChange={() => onChangeCreditAction('REFUND')}
                className="mt-0.5 text-brand-800 focus:ring-brand-700"
              />
              <div>
                <span className="font-bold text-sand-900 block">
                  רישום החזר כספי לביצוע בהעברה בנקאית
                </span>
                <span className="text-sand-600 block">
                  תירשם תנועת REFUND בכרטסת להפחתת הזכות, ותירשם אוטומטית הוצאת בניין בסעיף ״החזר לדייר״.
                </span>
              </div>
            </label>
          </div>

          {creditAction === 'REFUND' && (
            <div className="pt-2">
              <label className="block text-xs font-bold text-sand-700 mb-1">
                פרטי חשבון בנק להעברת ההחזר / אסמכתא
              </label>
              <input
                aria-label="פרטי חשבון בנק להעברת ההחזר / אסמכתא"
                type="text"
                placeholder="בנק, סניף, מספר חשבון או אסמכתת העברה..."
                value={refundBankDetails}
                onChange={(e) => onChangeRefundBankDetails(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-sand-300 text-base focus:ring-2 focus:ring-brand-700 bg-white"
              />
            </div>
          )}
        </div>
      ) : preview.openDebtAgorot === 0 ? (
        <div className="p-4 bg-sand-50 border border-sand-200 rounded-2xl text-sm text-sand-700 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-success-600 shrink-0" />
          <span>המאזן הכספי של הבעלים היוצא מאוזן לחלוטין (₪0.00). אין חובות ואין יתרת זכות להסדרה.</span>
        </div>
      ) : null}

      <div className="pt-4 flex justify-between gap-2 border-t border-sand-100">
        <Button variant="secondary" onClick={onBack}>
          חזרה
        </Button>
        <Button variant="primary" onClick={onNext}>
          המשך לפרטי הבעלים החדש
        </Button>
      </div>
    </div>
  );
};
