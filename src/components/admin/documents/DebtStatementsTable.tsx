import React from 'react';
import { Download, FileWarning } from 'lucide-react';
import { formatAgorot } from '../../../utils/money';
import type { DebtStatementRecord } from '../../../types';
import { apartmentLabel } from '../../../domain/apartmentLabel';
import { AptLabel } from '../../common/AptLabel';

/** Admin documents screen: issued debt statements ("מסמכי מצב חובות"), by admin or by owners. */
export const DebtStatementsTable: React.FC<{
  statements: DebtStatementRecord[];
  query: string;
  loading: boolean;
  onOpen: (st: DebtStatementRecord) => void;
}> = ({ statements, query, loading, onOpen }) => {
  const rows = statements.filter((st) => {
    if (!query) return true;
    return `${st.statementNumber} ${st.ownerName} דירה ${apartmentLabel(st)} ${st.asOfDate}`.toLowerCase().includes(query);
  });

  return (
    <div className="bg-white rounded-3xl border border-sand-200/80 shadow-xs overflow-hidden" data-testid="debt-statements-table">
      {loading ? (
        <div className="p-10 text-center text-xs text-sand-500">טוען מסמכי מצב חובות...</div>
      ) : rows.length === 0 ? (
        <div className="p-10 text-center space-y-2">
          <FileWarning className="w-8 h-8 text-sand-300 mx-auto" />
          <p className="text-sm font-bold text-sand-700">טרם הופקו מסמכי מצב חובות</p>
          <p className="text-xs text-sand-500">
            מסמך מצב חובות מופק לדירה שיש לה חוב פתוח: על ידי בעל הדירה בפורטל, או מכרטיס בעל הדירה.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="stack-table w-full text-right text-xs">
            <thead className="bg-sand-100/80 text-sand-700 font-heading border-b border-sand-200">
              <tr>
                <th className="p-3.5 font-bold">מס׳ מסמך</th>
                <th className="p-3.5 font-bold">דירה</th>
                <th className="p-3.5 font-bold">בעל דירה</th>
                <th className="p-3.5 font-bold">נכון לתאריך</th>
                <th className="p-3.5 font-bold">חוב פתוח</th>
                <th className="p-3.5 font-bold">הופק ע״י</th>
                <th className="p-3.5 font-bold text-left">קובץ PDF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sand-100">
              {rows.map((st) => (
                <tr key={st.id} className="hover:bg-sand-50/70">
                  <td data-label="מס׳ מסמך" className="p-3.5 font-heading font-bold text-sand-900" dir="ltr">{st.statementNumber}</td>
                  <td data-label="דירה" className="p-3.5 font-bold text-brand-900">דירה <AptLabel apt={st} /></td>
                  <td data-label="בעל דירה" className="p-3.5 font-semibold text-sand-900">{st.ownerName}</td>
                  <td data-label="נכון לתאריך" className="p-3.5 font-mono text-sand-700">{st.asOfDate}</td>
                  <td data-label="חוב פתוח" className="p-3.5 font-heading font-bold text-danger-800">{formatAgorot(st.totalDebtAgorot || 0)}</td>
                  <td data-label="הופק ע״י" className="p-3.5 text-sand-600">{st.issuedByRole === 'OWNER' ? 'בעל הדירה (פורטל)' : 'מנהל'}</td>
                  <td data-label="קובץ PDF" className="p-3.5 text-left">
                    <button
                      type="button"
                      onClick={() => onOpen(st)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-700 hover:bg-brand-600 text-white font-bold transition cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>צפייה / הורדה</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
