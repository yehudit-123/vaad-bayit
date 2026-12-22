import React from 'react';
import { FileText, Receipt, ShieldCheck } from 'lucide-react';

/** Admin-only PDF samples (Hebrew and layout check) shown on the documents screen. */

interface PdfSamplesStripProps {
  setPreviewTarget: (target: { url: string; fileName: string; title: string }) => void;
}

export const PdfSamplesStrip: React.FC<PdfSamplesStripProps> = ({ setPreviewTarget }) => (
  <>
    {/* Admin-Only PDF Engine Sample Preview Strip (Stage 7 visual verification) */}
    <div className="bg-accent-50/70 rounded-2xl p-4 border border-accent-200/90 flex flex-col md:flex-row md:items-center justify-between gap-3">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-accent-100 border border-accent-200 text-accent-900 flex items-center justify-center shrink-0 mt-0.5">
          <FileText className="w-4 h-4" />
        </div>
        <div>
          <div className="text-sm font-bold text-sand-900 flex items-center gap-2">
            <span>דוגמאות PDF לבדיקת עברית ועיצוב (למנהל בלבד)</span>
          </div>
          <p className="text-xs text-sand-600 mt-0.5">
            כוללות טקסט מעורב לבדיקה: ₪1,680.00, 12 x ₪140, תאריך 09/03/2026, דירות 9א ו-20ב, אסמכתא 88231, סוגריים וכתובת דוא״ל באנגלית.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() =>
            setPreviewTarget({
              url: '/api/admin/pdf-samples/receipt',
              fileName: 'sample-receipt.pdf',
              title: 'דוגמת קבלה (PDF)'
            })
          }
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-800 hover:bg-brand-700 text-white text-xs font-bold shadow-2xs cursor-pointer transition"
        >
          <Receipt className="w-3.5 h-3.5" />
          <span>דוגמת קבלה (PDF)</span>
        </button>
        <button
          type="button"
          onClick={() =>
            setPreviewTarget({
              url: '/api/admin/pdf-samples/no-debt-certificate',
              fileName: 'sample-no-debt-certificate.pdf',
              title: 'דוגמת אישור היעדר חובות (PDF)'
            })
          }
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-brand-50 text-brand-900 text-xs font-bold border border-brand-300 shadow-2xs cursor-pointer transition"
        >
          <ShieldCheck className="w-3.5 h-3.5 text-brand-700" />
          <span>דוגמת אישור היעדר חובות (PDF)</span>
        </button>
      </div>
    </div>
  </>
);
