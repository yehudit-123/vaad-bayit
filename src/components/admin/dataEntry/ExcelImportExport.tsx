import React, { useState } from 'react';
import {
  Download,
  Upload,
  FileSpreadsheet,
  AlertCircle,
  AlertTriangle,
  CheckCircle,
  RotateCcw,
  ShieldCheck,
  ArrowRight,
  Info
} from 'lucide-react';
import { Button } from '../../common/Button';
import { downloadBuildingExcelTemplate, parseUploadedExcelFile } from '../../../domain/excelTemplate';
import { validateImportData, ValidationReport } from '../../../domain/importValidation';
import { useAuth } from '../../../context/AuthContext';
import { announcePrepaymentWarnings } from '../../../utils/prepaymentNotice';
import { plainHebrewError } from '../../../utils/errorMessages';
import type { Apartment } from '../../../types';

interface ExcelImportExportProps {
  onImportComplete?: () => void;
  /** The building's apartments: the template lists them and the import reads "א׳-1" against them. */
  apartments?: Apartment[];
}

export const ExcelImportExport: React.FC<ExcelImportExportProps> = ({ onImportComplete, apartments }) => {
  const { currentUser } = useAuth();

  // State
  const [isDownloading, setIsDownloading] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [validationReport, setValidationReport] = useState<ValidationReport | null>(null);
  const [importResult, setImportResult] = useState<{
    success: boolean;
    importedCounts: any;
    skippedDuplicatesCount: number;
  } | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);

  // Active tab in validation preview: 'errors' | 'warnings' | 'valid'
  const [previewTab, setPreviewTab] = useState<'errors' | 'warnings' | 'valid'>('errors');

  // Handle template download
  const handleDownloadTemplate = async () => {
    try {
      setIsDownloading(true);
      await downloadBuildingExcelTemplate(apartments);
    } catch (err: any) {
      setGeneralError('שגיאה ביצירת קובץ התבנית: ' + plainHebrewError(err, 'נסו שוב.'));
    } finally {
      setIsDownloading(false);
    }
  };

  // Handle file upload & validation
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadedFileName(file.name);
    setIsParsing(true);
    setGeneralError(null);
    setImportResult(null);

    try {
      const buffer = await file.arrayBuffer();
      const rawSheets = await parseUploadedExcelFile(buffer);
      const report = validateImportData(rawSheets, apartments);
      setValidationReport(report);

      // Default to errors tab if errors exist, otherwise warnings or valid
      if (report.errors.length > 0) {
        setPreviewTab('errors');
      } else if (report.warnings.length > 0) {
        setPreviewTab('warnings');
      } else {
        setPreviewTab('valid');
      }
    } catch (err: any) {
      setGeneralError('שגיאה בקריאת קובץ האקסל: ' + plainHebrewError(err, 'בדקו שהקובץ תקין ונסו שוב.'));
    } finally {
      setIsParsing(false);
      // Reset input value so same file can be re-uploaded if edited
      e.target.value = '';
    }
  };

  // Execute Import
  const handleExecuteImport = async () => {
    if (!validationReport || validationReport.hasBlockingErrors) return;

    setIsImporting(true);
    setGeneralError(null);

    try {
      const resp = await fetch('/api/ledger/batch-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          validatedData: validationReport.validatedData,
          adminEmail: currentUser?.email || 'admin',
          adminUid: currentUser?.uid || 'admin'
        })
      });

      const data = await resp.json();
      if (!resp.ok || !data.success) {
        throw new Error(data.error || 'שגיאה בייבוא נתונים');
      }

      setImportResult(data);
      announcePrepaymentWarnings(data.prepaymentWarnings);
      if (onImportComplete) onImportComplete();
    } catch (err: any) {
      setGeneralError('שגיאה בביצוע הייבוא: ' + plainHebrewError(err, 'נסו שוב.'));
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="space-y-6" dir="rtl">
      {/* Top Banner: Template Export & Upload Dropzone */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Step 1: Export Pre-filled Template */}
        <div className="bg-white p-6 rounded-3xl border border-sand-200 shadow-xs flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-brand-100 text-brand-700 flex items-center justify-center">
                <Download className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-sand-900">1. הורדת תבנית אקסל מלאה</h3>
                <span className="text-xs text-brand-700 font-semibold">תבנית מוכנה עם כל הדירות</span>
              </div>
            </div>
            <p className="text-xs text-sand-600 leading-relaxed">
              התבנית מגיעה מוכנה מראש עם 21 הדירות האמיתיות (כניסות א׳, ב׳, ג׳, כולל סימון 4 הדירות המפוצלות),
              8 גיליונות נפרדים, הנחיות שימוש מפורטות בעברית, דוגמאות ואימותי תאים.
            </p>
          </div>

          <Button
            variant="outline"
            size="md"
            onClick={handleDownloadTemplate}
            disabled={isDownloading}
            className="w-full flex items-center justify-center gap-2 border-brand-300 text-brand-700 hover:bg-brand-50"
          >
            <FileSpreadsheet className="w-4 h-4 text-brand-600" />
            {isDownloading ? 'מייצר תבנית...' : 'הורד תבנית אקסל (21 דירות, 25 יחידות)'}
          </Button>
        </div>

        {/* Step 2: Upload Excel File */}
        <div className="bg-white p-6 rounded-3xl border border-sand-200 shadow-xs flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-accent-100 text-accent-700 flex items-center justify-center">
                <Upload className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-sand-900">2. העלאת קובץ אקסל לבדיקה</h3>
                <span className="text-xs text-accent-700 font-semibold">אימות קפדני ותצוגה מקדימה</span>
              </div>
            </div>
            <p className="text-xs text-sand-600 leading-relaxed">
              העלה את קובץ האקסל המלא. המערכת תבדוק כל שורה, תאמת תאריכים וסכומים, תזהה כפילויות, ותציג מסך תצוגה מקדימה
              עם חלוקה לשגיאות חוסמות, אזהרות ושורות תקינות.
            </p>
          </div>

          <label className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border-2 border-dashed border-accent-300 hover:border-accent-500 bg-accent-50/50 hover:bg-accent-50 text-accent-700 font-bold text-sm cursor-pointer transition-all">
            <Upload className="w-4 h-4 text-accent-600" />
            <span>{isParsing ? 'מפענח קובץ...' : 'בחר קובץ אקסל (.xlsx)'}</span>
            <input
              type="file"
              accept=".xlsx,.xls"
              onChange={handleFileUpload}
              disabled={isParsing}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* General Error Banner */}
      {generalError && (
        <div className="p-4 bg-danger-50 border border-danger-200 rounded-2xl flex items-center gap-3 text-danger-800">
          <AlertCircle className="w-5 h-5 text-danger-600 shrink-0" />
          <span className="font-bold text-sm">{generalError}</span>
        </div>
      )}

      {/* Import Success Result Banner */}
      {importResult && (
        <div className="p-6 bg-success-50 border-2 border-success-300 rounded-3xl space-y-3 text-success-950">
          <div className="flex items-center gap-2.5">
            <CheckCircle className="w-6 h-6 text-success-600" />
            <h3 className="text-lg font-black">הייבוא הושלם בהצלחה מלאה!</h3>
          </div>
          <p className="text-sm">
            כל הנתונים נקלטו ישירות בכרטסת החשבונאית, ההקצאות חושבו מחדש, ונוצרה רשומת תיעוד מפורטת ביומן הביקורת.
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
            <div className="bg-white p-3 rounded-2xl border border-success-200 text-center">
              <span className="text-xs text-sand-500 block font-bold">תשלומים שנקלטו</span>
              <span className="text-xl font-black text-success-700">{importResult.importedCounts.paymentsHistory}</span>
            </div>
            <div className="bg-white p-3 rounded-2xl border border-success-200 text-center">
              <span className="text-xs text-sand-500 block font-bold">חשבונות בעלים</span>
              <span className="text-xl font-black text-success-700">{importResult.importedCounts.ownerAccounts}</span>
            </div>
            <div className="bg-white p-3 rounded-2xl border border-success-200 text-center">
              <span className="text-xs text-sand-500 block font-bold">תקופות בעלות</span>
              <span className="text-xl font-black text-success-700">{importResult.importedCounts.ownershipPeriods}</span>
            </div>
            <div className="bg-white p-3 rounded-2xl border border-success-200 text-center">
              <span className="text-xs text-sand-500 block font-bold">כפילויות שדולגו (בטוח)</span>
              <span className="text-xl font-black text-accent-700">{importResult.skippedDuplicatesCount}</span>
            </div>
          </div>
        </div>
      )}

      {/* Validation Preview Screen */}
      {validationReport && !importResult && (
        <div className="bg-white rounded-3xl border border-sand-200 shadow-xs overflow-hidden space-y-6 p-6">
          {/* Header of Preview */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-sand-100 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-accent-600" />
                <h3 className="text-lg font-bold text-sand-900">
                  תצוגה מקדימה ואימות: {uploadedFileName}
                </h3>
              </div>
              <p className="text-xs text-sand-500 mt-0.5">
                נבדקו {validationReport.validCounts.total + validationReport.errors.length} שורות נתונים בכל הגיליונות
              </p>
            </div>

            {/* Import Button */}
            <div className="flex items-center gap-2">
              <Button
                variant="primary"
                size="md"
                disabled={validationReport.hasBlockingErrors || isImporting}
                onClick={handleExecuteImport}
                className="bg-success-600 hover:bg-success-700 border-success-700 text-white font-bold"
              >
                <ShieldCheck className="w-4 h-4 ml-1.5" />
                {isImporting ? 'מבצע ייבוא...' : 'אשר ובצע ייבוא סופי'}
              </Button>
            </div>
          </div>

          {/* Status Counter Tabs */}
          <div className="grid grid-cols-3 gap-3">
            {/* Tab 1: Blocking Errors */}
            <button
              type="button"
              onClick={() => setPreviewTab('errors')}
              className={`p-4 rounded-2xl border text-right transition-all cursor-pointer ${
                previewTab === 'errors'
                  ? 'bg-danger-50 border-danger-400 ring-2 ring-danger-200 shadow-xs'
                  : 'bg-white border-sand-200 hover:bg-sand-50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-sand-500">שגיאות חוסמות</span>
                <AlertCircle className="w-4 h-4 text-danger-600" />
              </div>
              <span className="text-2xl font-black text-danger-600 block mt-1">
                {validationReport.errors.length}
              </span>
              <p className="text-[12px] text-sand-500 mt-0.5">
                {validationReport.errors.length > 0
                  ? 'חוסם ייבוא עד לתיקון בקובץ'
                  : 'אין שגיאות חוסמות!'}
              </p>
            </button>

            {/* Tab 2: Warnings */}
            <button
              type="button"
              onClick={() => setPreviewTab('warnings')}
              className={`p-4 rounded-2xl border text-right transition-all cursor-pointer ${
                previewTab === 'warnings'
                  ? 'bg-warning-50 border-warning-400 ring-2 ring-warning-200 shadow-xs'
                  : 'bg-white border-sand-200 hover:bg-sand-50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-sand-500">אזהרות (אינן חוסמות)</span>
                <AlertTriangle className="w-4 h-4 text-warning-600" />
              </div>
              <span className="text-2xl font-black text-warning-600 block mt-1">
                {validationReport.warnings.length}
              </span>
              <p className="text-[12px] text-sand-500 mt-0.5">
                כפילויות שנדגמו, שדות רשות חסרים
              </p>
            </button>

            {/* Tab 3: Valid Rows */}
            <button
              type="button"
              onClick={() => setPreviewTab('valid')}
              className={`p-4 rounded-2xl border text-right transition-all cursor-pointer ${
                previewTab === 'valid'
                  ? 'bg-success-50 border-success-400 ring-2 ring-success-200 shadow-xs'
                  : 'bg-white border-sand-200 hover:bg-sand-50'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-sand-500">שורות תקינות לייבוא</span>
                <CheckCircle className="w-4 h-4 text-success-600" />
              </div>
              <span className="text-2xl font-black text-success-600 block mt-1">
                {validationReport.validCounts.total}
              </span>
              <p className="text-[12px] text-sand-500 mt-0.5">
                מוכנות להיקלט בעסקה בנקאית
              </p>
            </button>
          </div>

          {/* Group 1 Content: Errors View */}
          {previewTab === 'errors' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-danger-800 text-sm font-bold">
                <AlertCircle className="w-4 h-4 text-danger-600" />
                <span>רשימת שגיאות חוסמות ({validationReport.errors.length})</span>
              </div>
              {validationReport.errors.length === 0 ? (
                <div className="p-6 bg-success-50 rounded-2xl border border-success-200 text-center text-success-800 text-sm font-bold">
                  מעולה! לא נמצאו שגיאות חוסמות בקובץ. ניתן להמשיך לייבוא סופי.
                </div>
              ) : (
                <div className="rounded-2xl border border-danger-200 overflow-hidden">
                  <table className="sticky-first w-full text-right text-xs">
                    <thead className="bg-danger-100 text-danger-900 font-bold">
                      <tr>
                        <th className="p-3">גיליון</th>
                        <th className="p-3">מס׳ שורה</th>
                        <th className="p-3">שדה</th>
                        <th className="p-3">פירוט השגיאה</th>
                        <th className="p-3">ערך שגוי שהוזן</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-danger-100 bg-danger-50/30">
                      {validationReport.errors.map((err, idx) => (
                        <tr key={idx} className="hover:bg-danger-100/50">
                          <td className="p-3 font-bold text-danger-950">{err.sheet}</td>
                          <td className="p-3 font-mono font-bold text-danger-800">{err.rowNumber}</td>
                          <td className="p-3 font-mono text-sand-700">{err.field}</td>
                          <td className="p-3 font-bold text-danger-900">{err.message}</td>
                          <td className="p-3 font-mono text-sand-600">{String(err.value || '—')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Group 2 Content: Warnings View */}
          {previewTab === 'warnings' && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-warning-800 text-sm font-bold">
                <AlertTriangle className="w-4 h-4 text-warning-600" />
                <span>רשימת אזהרות והתראות ({validationReport.warnings.length})</span>
              </div>
              {validationReport.warnings.length === 0 ? (
                <div className="p-6 bg-sand-50 rounded-2xl border border-sand-200 text-center text-sand-500 text-sm">
                  אין אזהרות. הקובץ מובנה בצורה מושלמת.
                </div>
              ) : (
                <div className="rounded-2xl border border-warning-200 overflow-hidden">
                  <table className="sticky-first w-full text-right text-xs">
                    <thead className="bg-warning-100 text-warning-900 font-bold">
                      <tr>
                        <th className="p-3">גיליון</th>
                        <th className="p-3">מס׳ שורה</th>
                        <th className="p-3">שדה</th>
                        <th className="p-3">פירוט האזהרה</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-warning-100 bg-warning-50/30">
                      {validationReport.warnings.map((warn, idx) => (
                        <tr key={idx} className="hover:bg-warning-100/50">
                          <td className="p-3 font-bold text-warning-950">{warn.sheet}</td>
                          <td className="p-3 font-mono font-bold text-warning-800">{warn.rowNumber}</td>
                          <td className="p-3 font-mono text-sand-700">{warn.field}</td>
                          <td className="p-3 text-warning-900 font-medium">{warn.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Group 3 Content: Valid Rows Summary */}
          {previewTab === 'valid' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-success-800 text-sm font-bold">
                <CheckCircle className="w-4 h-4 text-success-600" />
                <span>סיכום נתונים תקינים לקליטה</span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-4 bg-sand-50 rounded-2xl border border-sand-200">
                  <span className="text-xs text-sand-500 font-bold block">חשבונות דיירים ומורשים</span>
                  <span className="text-xl font-black text-sand-900">{validationReport.validCounts.ownerAccounts}</span>
                </div>
                <div className="p-4 bg-sand-50 rounded-2xl border border-sand-200">
                  <span className="text-xs text-sand-500 font-bold block">תקופות בעלות</span>
                  <span className="text-xl font-black text-sand-900">{validationReport.validCounts.ownershipPeriods}</span>
                </div>
                <div className="p-4 bg-sand-50 rounded-2xl border border-sand-200">
                  <span className="text-xs text-sand-500 font-bold block">תעריפים היסטוריים</span>
                  <span className="text-xl font-black text-sand-900">{validationReport.validCounts.ratesHistory}</span>
                </div>
                <div className="p-4 bg-sand-50 rounded-2xl border border-sand-200">
                  <span className="text-xs text-sand-500 font-bold block">תשלומים לקליטה</span>
                  <span className="text-xl font-black text-sand-900">{validationReport.validCounts.paymentsHistory}</span>
                </div>
                <div className="p-4 bg-sand-50 rounded-2xl border border-sand-200">
                  <span className="text-xs text-sand-500 font-bold block">חיובים מיוחדים</span>
                  <span className="text-xl font-black text-sand-900">{validationReport.validCounts.specialCharges}</span>
                </div>
                <div className="p-4 bg-sand-50 rounded-2xl border border-sand-200">
                  <span className="text-xs text-sand-500 font-bold block">רשומות תפוסת יחידות</span>
                  <span className="text-xl font-black text-sand-900">{validationReport.validCounts.splitOccupancy}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
