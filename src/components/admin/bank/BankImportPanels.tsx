import React from 'react';
import { AlertTriangle, CheckCircle2, FileText, Upload } from 'lucide-react';
import type { BankStatementMetadata } from '../../../domain/bankParser';
import { formatAgorot } from '../../../utils/money';
import { Button } from '../../common/Button';

/** Bank import (BankImportReviewScreen) panels: commit result, upload zone and the parsed statement header. */

export interface BankCommitResult {
  incomes: number;
  expenses: number;
  standingOrders: number;
  closingBalance: number | null;
}

export const BankCommitSuccess: React.FC<{ result: BankCommitResult; onDone: () => void }> = ({ result, onDone }) => (
    <div className="p-6 bg-success-50 border border-success-300 rounded-3xl space-y-3 shadow-xs">
      <div className="flex items-center gap-2 text-success-900 font-extrabold text-lg">
        <CheckCircle2 className="w-6 h-6 text-success-600 shrink-0" />
        <span>ייבוא דף הבנק הושלם בהצלחה ונרשם במערכת!</span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm pt-2">
        <div className="bg-white p-3 rounded-xl border border-success-200">
          <div className="text-xs text-sand-500">תקבולי דיירים שנרשמו</div>
          <div className="text-lg font-black text-success-950 font-mono mt-0.5">{result.incomes}</div>
        </div>
        <div className="bg-white p-3 rounded-xl border border-success-200">
          <div className="text-xs text-sand-500">הוראות קבע שאומתו</div>
          <div className="text-lg font-black text-brand-950 font-mono mt-0.5">{result.standingOrders}</div>
        </div>
        <div className="bg-white p-3 rounded-xl border border-success-200">
          <div className="text-xs text-sand-500">הוצאות ועד שנרשמו</div>
          <div className="text-lg font-black text-accent-950 font-mono mt-0.5">{result.expenses}</div>
        </div>
        <div className="bg-white p-3 rounded-xl border border-success-200">
          <div className="text-xs text-sand-500">יתרת סגירה שנשמרה להתאמה</div>
          <div className="text-lg font-black text-sand-900 font-mono mt-0.5">
            {result.closingBalance === null ? 'לא צוינה בדף החשבון' : formatAgorot(result.closingBalance)}
          </div>
        </div>
      </div>
      <div className="pt-2 flex gap-3">
        <Button
          variant="primary"
          size="sm"
          onClick={onDone}
        >
          חזרה ללוח הבקרה
        </Button>
      </div>
    </div>
);

export const BankUploadZone: React.FC<{
  isUploading: boolean;
  uploadError: string | null;
  onFileUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onLoadSample: () => void;
}> = ({ isUploading, uploadError, onFileUpload, onLoadSample }) => (
    <div className="bg-white rounded-3xl p-8 sm:p-12 border-2 border-dashed border-brand-300/80 text-center space-y-6 hover:border-brand-500 transition-all">
      <div className="w-16 h-16 rounded-3xl bg-brand-50 text-brand-800 flex items-center justify-center mx-auto border border-brand-200">
        <Upload className="w-8 h-8" />
      </div>

      <div className="space-y-2 max-w-lg mx-auto">
        <h3 className="text-xl font-bold text-sand-900">
          העלאת דף תנועות חשבון בנק
        </h3>
        <p className="text-sm text-sand-500 leading-relaxed">
          המערכת מותאמת ישירות לפלט חשבון בנק מזרחי-טפחות (קובץ PDF מודפס או קובץ Excel/CSV).
          כל שורה תפוענח ותסווג אוטומטית לפני אישורך.
        </p>
      </div>

      <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
        <label className="min-h-[46px] px-6 rounded-full bg-brand-700 hover:bg-brand-800 text-white font-bold text-sm inline-flex items-center justify-center gap-2 shadow-md shadow-brand-700/20 cursor-pointer transition-all">
          <Upload className="w-4 h-4" />
          <span>בחירת קובץ PDF או Excel</span>
          <input
            type="file"
            accept=".pdf,.xlsx,.xls,.csv"
            onChange={onFileUpload}
            disabled={isUploading}
            className="hidden"
          />
        </label>

        {import.meta.env.DEV && (
          <Button
            variant="outline"
            onClick={onLoadSample}
            isLoading={isUploading}
            className="text-brand-900 border-brand-300 hover:bg-brand-50 font-bold"
          >
            <FileText className="w-4 h-4 text-brand-700" />
            <span>טעינת פלט לדוגמה (Mizrahi PDF)</span>
          </Button>
        )}
      </div>

      {uploadError && (
        <div className="p-4 bg-danger-50 border border-danger-200 rounded-2xl text-danger-900 text-sm max-w-md mx-auto">
          <AlertTriangle className="w-4 h-4 text-danger-600 inline mr-1" />
          <span>{uploadError}</span>
        </div>
      )}
    </div>
);

export const BankStatementHeader: React.FC<{
  metadata: BankStatementMetadata;
  rowCount: number;
  totalApproved: number;
  totalPending: number;
  onApproveAll: () => void;
}> = ({ metadata, rowCount, totalApproved, totalPending, onApproveAll }) => (
    <div className="bg-gradient-to-br from-brand-900 to-brand-900 text-white rounded-3xl p-6 sm:p-7 shadow-md space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-brand-800/80 pb-4">
        <div>
          <span className="text-xs text-brand-300 font-bold block uppercase tracking-wider">
            דף חשבון נקלט בהצלחה
          </span>
          <h3 className="text-xl font-black mt-0.5">
            {metadata.bankName}{metadata.accountName ? ` • ${metadata.accountName}` : ''}
          </h3>
          <p className="text-xs text-brand-200 mt-1">
            חשבון מס׳: {metadata.accountNumber ? <span className="font-mono font-bold">{metadata.accountNumber}</span> : <span className="font-bold">לא צוין</span>}
            {metadata.dateRangeStart && metadata.dateRangeEnd && (
              <span> • תקופת תנועות: {metadata.dateRangeStart} עד {metadata.dateRangeEnd}</span>
            )}
          </p>
        </div>

        <div className="bg-brand-950/80 border border-brand-700/60 rounded-2xl p-4 text-left">
          <div className="text-xs text-brand-300 font-medium text-right">יתרת סגירה בבנק (להתאמה):</div>
          <div className="text-2xl font-black font-mono text-success-400 text-right mt-1">
            {typeof metadata.closingBalanceAgorot === 'number' ? formatAgorot(metadata.closingBalanceAgorot) : 'לא צוינה בדף החשבון'}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-brand-200 pt-1">
        <div className="flex items-center gap-2">
          <span className="font-bold text-white">{rowCount}</span> תנועות זוהו בקובץ
          <span>•</span>
          <span className="text-success-300 font-bold">{totalApproved}</span> מאושרות לרישום
          <span>•</span>
          <span className="text-accent-300 font-bold">{totalPending}</span> ממתינות לשיוך
        </div>

        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={onApproveAll} className="text-xs bg-brand-800/60 text-white border-brand-600 hover:bg-brand-700">
            אשר את כל השורות התקינות בלחיצה
          </Button>
        </div>
      </div>
    </div>
);

export const BankApprovedSummaryBar: React.FC<{
  rowCount: number;
  totalApproved: number;
  totalIncomeAgorot: number;
  totalExpenseAgorot: number;
  closingBalanceAgorot?: number | null;
  isCommitting: boolean;
  onCommit: () => void;
}> = ({ rowCount, totalApproved, totalIncomeAgorot, totalExpenseAgorot, closingBalanceAgorot, isCommitting, onCommit }) => (
    <div className="fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-md border-t border-sand-200 py-4 px-6 shadow-xl z-40">
      <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4 text-sm font-bold text-sand-700">
          <div>
            סה״כ מאושרות: <span className="font-mono text-brand-800 font-extrabold">{totalApproved}</span> מתוך {rowCount}
          </div>
          <span>•</span>
          <div>
            תקבולים מאושרים: <span className="font-mono text-success-700 font-extrabold">₪{(totalIncomeAgorot / 100).toFixed(2)}</span>
          </div>
          <span>•</span>
          <div>
            הוצאות מאושרות: <span className="font-mono text-danger-700 font-extrabold">₪{(totalExpenseAgorot / 100).toFixed(2)}</span>
          </div>
          {closingBalanceAgorot && (
            <>
              <span>•</span>
              <div className="text-sand-500 text-xs">
                יתרת סגירה בבנק: <span className="font-mono font-bold text-sand-900">{formatAgorot(closingBalanceAgorot)}</span>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-3">
          <Button
            variant="primary"
            onClick={onCommit}
            disabled={totalApproved === 0 || isCommitting}
            isLoading={isCommitting}
            className="px-8 shadow-md"
          >
            <span>אישור ורישום {totalApproved} תנועות בנק</span>
          </Button>
        </div>
      </div>
    </div>
);
