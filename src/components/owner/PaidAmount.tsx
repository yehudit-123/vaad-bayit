import React from 'react';
import { formatAgorot } from '../../utils/money';
import { cardAmountsOf, cardBreakdownText, paidByPayerAgorot } from '../../domain/cardFees';
import type { LedgerEntry } from '../../types';

/**
 * The amount the payer paid, for the owner's payment history: the full card total (gross) with
 * the "דמי ועד + עמלת סליקה = סה״כ" breakdown; the ledger amount for every other payment.
 */
export const PaidAmount: React.FC<{ entry: Pick<LedgerEntry, 'amountAgorot' | 'cardPayment'> }> = ({ entry }) => {
  const card = cardAmountsOf(entry);
  return (
    <>
      {formatAgorot(paidByPayerAgorot(entry))}
      {card && <span className="block font-sans font-normal text-[12px] text-sand-600">{cardBreakdownText(card, formatAgorot)}</span>}
    </>
  );
};
