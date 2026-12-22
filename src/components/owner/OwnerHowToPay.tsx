import React, { useState } from 'react';
import { Landmark, Copy, Check, CreditCard } from 'lucide-react';
import type { BankDetails } from '../../domain/bankDetails';
import { sortApartments, type ApartmentLabelSource } from '../../domain/apartmentLabel';
import { AptLabel } from '../common/AptLabel';

/** Owner payments screen: "איך משלמים", the committee's bank details with a copy button. */
export const OwnerHowToPay: React.FC<{
  bank: BankDetails;
  onlinePaymentEnabled: boolean;
  apartments: ApartmentLabelSource[];
  /** Outer spacing (default: space below the card on the payments screen). */
  className?: string;
}> = ({ bank, onlinePaymentEnabled, apartments, className = 'mb-6' }) => {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

  const copyAccount = async () => {
    if (!bank.bankAccountNumber) return;
    try {
      await navigator.clipboard.writeText(bank.bankAccountNumber);
      setCopied(true);
      setCopyError(false);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopyError(true);
    }
  };

  const rows: Array<[string, string]> = [
    ['בנק', bank.bankName],
    ...(bank.bankBranch ? ([['סניף', bank.bankBranch]] as Array<[string, string]>) : []),
    ...(bank.bankAccountName ? ([['שם החשבון', bank.bankAccountName]] as Array<[string, string]>) : [])
  ];

  return (
    <section className={`@container bg-white rounded-3xl p-5 sm:p-6 border border-sand-200/80 shadow-xs space-y-4 ${className}`} data-testid="owner-how-to-pay" dir="rtl">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-2xl bg-brand-50 border border-brand-200 flex items-center justify-center shrink-0">
          <Landmark className="w-5 h-5 text-brand-700" />
        </div>
        <div>
          <h3 className="font-heading text-lg font-extrabold text-sand-900">איך משלמים</h3>
          <p className="text-sm text-sand-600">
            העברה בנקאית לחשבון ועד הבית. נא לציין בהעברה את מספר הדירה
            {apartments.length ? (
              <>
                {' ('}
                {sortApartments(apartments).map((a, i) => (
                  <React.Fragment key={i}>{i > 0 ? ', ' : ''}דירה <AptLabel apt={a} /></React.Fragment>
                ))}
                {')'}
              </>
            ) : null}.
          </p>
        </div>
      </div>

      {/* Columns follow the card's own width (not the window): one in the home side column, two on
          a tablet, all details in one row on a wide screen. */}
      <dl className="grid grid-cols-1 @lg:grid-cols-2 @5xl:grid-cols-5 gap-3 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="p-3 rounded-2xl bg-sand-50 border border-sand-200">
            <dt className="text-xs font-bold text-sand-500">{label}</dt>
            <dd className="font-bold text-sand-900">{value}</dd>
          </div>
        ))}
        {bank.bankAccountNumber ? (
          <div className="p-3 rounded-2xl bg-brand-50 border border-brand-200 flex flex-wrap items-center justify-between gap-3 @lg:col-span-2 @5xl:col-span-2">
            <div>
              <dt className="text-xs font-bold text-brand-800">מספר חשבון</dt>
              <dd className="font-heading font-extrabold text-lg text-sand-900" dir="ltr" data-testid="owner-bank-account">
                {bank.bankAccountNumber}
              </dd>
            </div>
            <button
              type="button"
              onClick={() => void copyAccount()}
              className="min-h-[44px] px-4 rounded-full border border-brand-700 text-brand-800 font-bold text-sm flex items-center gap-1.5 cursor-pointer hover:bg-white"
              data-testid="copy-bank-account"
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copied ? 'הועתק' : 'העתקת מספר החשבון'}</span>
            </button>
          </div>
        ) : (
          <div className="p-3 rounded-2xl bg-accent-50 border border-accent-200 text-accent-900 text-sm @lg:col-span-2 @5xl:col-span-2">
            מספר החשבון עדיין לא הוזן במערכת. לפרטי החשבון אפשר לפנות לניהול הוועד.
          </div>
        )}
      </dl>
      {copyError && <p className="text-xs font-semibold text-danger-800">לא ניתן להעתיק אוטומטית. אפשר לסמן את המספר ולהעתיק ידנית.</p>}
      {onlinePaymentEnabled && (
        <p className="text-sm text-sand-700 flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-brand-700" />
          אפשר לשלם גם בתשלום מקוון בכרטיס אשראי, מכפתור ״תשלום מקוון״ במסך הבית.
        </p>
      )}
    </section>
  );
};
