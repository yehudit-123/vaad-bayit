import React, { useState } from 'react';
import { Database, CheckCircle2, AlertTriangle, RefreshCw, Sparkles, Building2, Users, ShieldAlert, GitFork, FileSpreadsheet, Home } from 'lucide-react';
import { Button } from '../common/Button';
import { runStepByStepSeed, checkDataExists, SeedResult } from '../../utils/seedData';
import { useAuth } from '../../context/AuthContext';
import { Modal } from '../common/Modal';
import { HISTORY_START_LABEL } from '../../domain/historyStart';
import { plainHebrewError } from '../../utils/errorMessages';

export interface DemoSeedRunnerProps {
  onDataRefreshed?: () => void;
}

export const DemoSeedRunner: React.FC<DemoSeedRunnerProps> = ({ onDataRefreshed }) => {
  const { currentUser, refreshUserData } = useAuth();
  const [isRunning, setIsRunning] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [progressCurrent, setProgressCurrent] = useState(0);
  const [progressTotal, setProgressTotal] = useState(1715);
  const [resultSummary, setResultSummary] = useState<SeedResult | null>(null);
  const [error, setError] = useState('');
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);

  // Development builds only (the server also refuses seeding in production and on the live database).
  if (!import.meta.env.DEV) {
    return null;
  }

  const handleInitiateSeed = async () => {
    setError('');
    const exists = await checkDataExists();
    if (exists) {
      setConfirmModalOpen(true);
    } else {
      executeSeed();
    }
  };

  const executeSeed = async () => {
    setConfirmModalOpen(false);
    setResultSummary(null);
    setError('');
    setIsRunning(true);
    setProgressText('מתחיל אכלוס נתונים...');
    setProgressCurrent(0);
    setProgressTotal(1715);

    try {
      const summary = await runStepByStepSeed(
        currentUser?.email || 'admin@example.com',
        currentUser?.uid || 'admin',
        (text, current, total) => {
          setProgressText(text);
          setProgressCurrent(current);
          setProgressTotal(total);
        }
      );

      setResultSummary(summary);
      await refreshUserData();

      // Trigger instant in-memory refresh across layout and child components
      if (onDataRefreshed) {
        onDataRefreshed();
      }
      window.dispatchEvent(new CustomEvent('app:data-refreshed'));
    } catch (err: any) {
      console.error('Error seeding data:', err);
      setError('שגיאה באכלוס נתונים: ' + (plainHebrewError(err, 'בדוק חיבור ושרת')));
    } finally {
      setIsRunning(false);
    }
  };

  const percent = progressTotal > 0 ? Math.min(Math.round((progressCurrent / progressTotal) * 100), 100) : 0;

  return (
    <div className="bg-white rounded-2xl border border-sand-200 p-6 shadow-xs space-y-6" dir="rtl">
      <div className="flex items-start justify-between gap-4 flex-wrap sm:flex-nowrap">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="p-2 bg-brand-100 text-brand-800 rounded-xl">
              <Sparkles className="w-5 h-5" />
            </span>
            <h3 className="text-xl font-bold text-sand-900">
              אתחול מבנה הבניין והדמו (בניין לדוגמה • 21 דירות, 25 יחידות, {HISTORY_START_LABEL})
            </h3>
            <span className="text-xs font-bold text-accent-800 bg-accent-50 px-2 py-0.5 rounded border border-accent-200">
              סביבת פיתוח בלבד
            </span>
          </div>
          <p className="text-sm text-sand-500 leading-relaxed">
            טעינת מבנה בניין לדוגמה (21 דירות כמו בבניין): כניסה א׳ (6 דירות), כניסה ב׳ (6 דירות, 2 מפוצלות = 8 יחידות), כניסה ג׳ (9 דירות, 2 מפוצלות = 11 יחידות). סה״כ 21 דירות ו-25 יחידות. היסטוריית תשלומים מלאה מ{HISTORY_START_LABEL} עד היום בחלוקה למקטעים בטוחים.
          </p>
        </div>

        <Button
          variant="primary"
          size="lg"
          onClick={handleInitiateSeed}
          disabled={isRunning}
          isLoading={isRunning}
          icon={isRunning ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Database className="w-5 h-5" />}
          className="shrink-0 bg-brand-700 hover:bg-brand-800 border-brand-800 text-white min-w-[210px]"
        >
          {isRunning ? (progressText ? progressText : 'טוען נתונים...') : resultSummary ? 'אכלס נתונים מחדש' : 'טען מבנה בניין אמיתי'}
        </Button>
      </div>

      {/* Live Progress Bar when running */}
      {isRunning && (
        <div className="p-4 bg-brand-50/70 border border-brand-200 rounded-2xl space-y-2">
          <div className="flex items-center justify-between text-xs font-bold text-brand-900">
            <span className="flex items-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-brand-700" />
              <span>{progressText || 'נוצרות דירות...'}</span>
            </span>
            <span>{percent}% ({progressCurrent.toLocaleString('he-IL')} / {progressTotal.toLocaleString('he-IL')})</span>
          </div>
          <div className="w-full bg-brand-200 h-2.5 rounded-full overflow-hidden">
            <div
              className="bg-brand-700 h-2.5 rounded-full transition-all duration-300 ease-out"
              style={{ width: `${Math.max(percent, 5)}%` }}
            />
          </div>
        </div>
      )}

      {/* Success Banner & Counts */}
      {resultSummary && !isRunning && (
        <div className="p-5 bg-success-50 border border-success-200 rounded-2xl text-success-900 space-y-3">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-6 h-6 text-success-600 shrink-0" />
            <div>
              <div className="font-bold text-base">מבנה הבניין הוטען בהצלחה!</div>
              <div className="text-xs text-success-700">
                בניין לדוגמה • הנתונים עודכנו בכל חלקי המערכת (לוח הבקרה, כרטסת ותשלומים, פרטי דירות).
              </div>
            </div>
          </div>

          {/* Structured Counts Result */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-1">
            <div className="p-3 bg-white/80 rounded-xl border border-success-200 text-center">
              <div className="text-xs text-sand-500 font-medium">כניסות</div>
              <div className="text-xl font-black text-success-700">{resultSummary.entrancesCount}</div>
            </div>
            <div className="p-3 bg-white/80 rounded-xl border border-success-200 text-center">
              <div className="text-xs text-sand-500 font-medium">דירות</div>
              <div className="text-xl font-black text-success-700">{resultSummary.apartmentsCount}</div>
            </div>
            <div className="p-3 bg-white/80 rounded-xl border border-success-200 text-center">
              <div className="text-xs text-sand-500 font-medium">יחידות דיור</div>
              <div className="text-xl font-black text-success-700">{resultSummary.unitsCount}</div>
            </div>
            <div className="p-3 bg-white/80 rounded-xl border border-success-200 text-center">
              <div className="text-xs text-sand-500 font-medium">חשבונות בעלים</div>
              <div className="text-xl font-black text-success-700">{resultSummary.ownersCount}</div>
            </div>
            <div className="p-3 bg-white/80 rounded-xl border border-success-200 text-center">
              <div className="text-xs text-sand-500 font-medium">תנועות כרטסת</div>
              <div className="text-xl font-black text-success-700">{resultSummary.ledgerEntriesCount.toLocaleString('he-IL')}</div>
            </div>
          </div>
        </div>
      )}

      {/* Clear Hebrew Error Banner */}
      {error && (
        <div className="p-4 bg-danger-50 border border-danger-200 rounded-2xl flex items-center gap-3 text-danger-900">
          <AlertTriangle className="w-6 h-6 text-danger-600 shrink-0" />
          <div className="text-sm font-medium">{error}</div>
        </div>
      )}

      {/* Feature breakdown */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
        <div className="p-4 bg-sand-50 rounded-xl border border-sand-200 space-y-1">
          <div className="flex items-center gap-2 text-sm font-bold text-sand-900">
            <Building2 className="w-4 h-4 text-brand-700" />
            <span>3 כניסות (21 דירות)</span>
          </div>
          <p className="text-xs text-sand-500 leading-relaxed">
            כניסה א׳ (6 דירות), כניסה ב׳ (6 דירות), כניסה ג׳ (9 דירות).
          </p>
        </div>

        <div className="p-4 bg-brand-50 rounded-xl border border-brand-200 space-y-1">
          <div className="flex items-center gap-2 text-sm font-bold text-brand-900">
            <GitFork className="w-4 h-4 text-brand-700" />
            <span>4 דירות מפוצלות (25 יחידות)</span>
          </div>
          <p className="text-xs text-brand-700 leading-relaxed">
            דירות 9 ו-11 (בכניסה ב׳), דירות 14 ו-20 (בכניסה ג׳) מפוצלות לשתי יחידות דיור כל אחת. דירה 11ב ריקה ממאי 2026.
          </p>
        </div>

        <div className="p-4 bg-sand-50 rounded-xl border border-sand-200 space-y-1">
          <div className="flex items-center gap-2 text-sm font-bold text-sand-900">
            <Users className="w-4 h-4 text-success-700" />
            <span>בעלים של שתי דירות מפוצלות</span>
          </div>
          <p className="text-xs text-sand-500 leading-relaxed">
            משפחת כהן (ישראל ושרה) מחזיקה בדירה 9 (כניסה ב׳) ובדירה 20 (כניסה ג׳) - שתיהן מפוצלות!
          </p>
        </div>
      </div>

      {/* Overwrite Confirmation Modal */}
      <Modal
        isOpen={confirmModalOpen}
        onClose={() => setConfirmModalOpen(false)}
        title="אישור דריסת נתונים קיימים"
        description="פעולה בסביבת פיתוח בלבד"
        maxWidth="sm"
      >
        <div className="space-y-4">
          <div className="p-3 bg-warning-50 border border-warning-200 rounded-xl flex items-start gap-2.5 text-xs text-warning-900">
            <ShieldAlert className="w-5 h-5 text-warning-700 shrink-0 mt-0.5" />
            <p>
              כבר קיימים נתונים במערכת. האם אתה בטוח שברצונך לאתחל מחדש את מבנה הבניין (21 דירות, 25 יחידות, {HISTORY_START_LABEL})?
            </p>
          </div>

          <div className="flex gap-2 pt-2">
            <Button
              variant="danger"
              size="md"
              onClick={executeSeed}
              className="flex-1"
            >
              כן, אתחל מחדש
            </Button>
            <Button
              variant="secondary"
              size="md"
              onClick={() => setConfirmModalOpen(false)}
            >
              ביטול
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

