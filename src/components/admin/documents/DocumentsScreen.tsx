import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  FolderOpen,
  FileText,
  Receipt,
  ShieldCheck,
  ScrollText,
  Folder,
  Upload,
  Search,
  Eye,
  Lock,
  Trash2,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  X
} from 'lucide-react';
import { BuildingDocument, DocumentFolder } from '../../../types';
import { authApiFetch } from '../../../utils/apiClient';
import { formatGregorianDate } from '../../../utils/date';
import { Button } from '../../common/Button';
import { Modal } from '../../common/Modal';
import { InvoicePreviewModal } from '../expenses/InvoicePreviewModal';
import { DocumentUploadModal } from './DocumentUploadModal';
import { VerifiedDocumentsPanel } from './VerifiedDocumentsPanel';
import { PdfSamplesStrip } from './PdfSamplesStrip';
import { plainHebrewError } from '../../../utils/errorMessages';
import { cachedArchiveDocuments, storeArchiveDocuments } from '../../../utils/documentsArchiveCache';

type FolderFilter = 'all' | DocumentFolder;

const FOLDERS: {
  id: FolderFilter;
  label: string;
  description: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'all', label: 'כל המסמכים', description: 'תצוגה מרוכזת', icon: FolderOpen },
  { id: 'invoices', label: 'חשבוניות', description: 'כולל חשבוניות הוצאות אוטומטית', icon: Receipt },
  { id: 'insurance', label: 'ביטוח', description: 'פוליסות וחידושים', icon: ShieldCheck },
  { id: 'protocols', label: 'פרוטוקולים', description: 'אסיפות דיירים והחלטות', icon: ScrollText },
  { id: 'other', label: 'אחר', description: 'חוזים ומסמכים כלליים', icon: Folder }
];

const FOLDER_LABEL_MAP: Record<DocumentFolder, string> = {
  invoices: 'חשבוניות',
  insurance: 'ביטוח',
  protocols: 'פרוטוקולים',
  other: 'אחר'
};

export const DocumentsScreen: React.FC = () => {
  const [viewSection, setViewSection] = useState<'verified' | 'archive'>('verified');
  const [documents, setDocuments] = useState<BuildingDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Filters
  const [activeFolder, setActiveFolder] = useState<FolderFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Modals
  const [uploadOpen, setUploadOpen] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<{
    url: string;
    fileName: string;
    title: string;
  } | null>(null);
  const [docToDelete, setDocToDelete] = useState<BuildingDocument | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // The archive list is kept for the session (src/utils/documentsArchiveCache.ts); `force` reads it again.
  const [archiveListReady, setArchiveListReady] = useState(false);
  const loadDocuments = useCallback(async (force = false) => {
    const cached = force ? undefined : cachedArchiveDocuments();
    if (cached) {
      setDocuments(cached);
      setArchiveListReady(true);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await authApiFetch<{ success: boolean; documents: BuildingDocument[] }>(
        '/api/documents'
      );
      if (res?.success) {
        setDocuments(res.documents || []);
        setArchiveListReady(true);
      }
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בטעינת המסמכים.'));
    } finally {
      setLoading(false);
    }
  }, []);

  // On open only counts are read (about 5 reads): the archive list is read when the archive is first
  // opened, and the certificates / statements lists when their tab is opened.
  const [sectionCounts, setSectionCounts] = useState<{ documents: number; certificates: number; statements: number } | null>(null);
  const [archiveLoaded, setArchiveLoaded] = useState(false);

  useEffect(() => {
    const loadCounts = () =>
      authApiFetch<{ success: boolean; documents: number; certificates: number; statements: number }>('/api/documents/section-counts')
        .then((res) => {
          if (res?.success) setSectionCounts({ documents: res.documents, certificates: res.certificates, statements: res.statements });
        })
        .catch(() => {
          // Without counts the archive list is read now, as before (the toggle shows its length).
          setArchiveLoaded(true);
        });
    void loadCounts();
    window.addEventListener('app:data-refreshed', loadCounts);
    return () => window.removeEventListener('app:data-refreshed', loadCounts);
  }, []);

  useEffect(() => {
    if (viewSection === 'archive') setArchiveLoaded(true);
  }, [viewSection]);

  useEffect(() => {
    if (archiveLoaded) loadDocuments();
  }, [archiveLoaded, loadDocuments]);

  // Changes made on this screen (upload, share toggle, delete) are kept in the session copy too.
  useEffect(() => {
    if (archiveListReady) storeArchiveDocuments(documents);
  }, [archiveListReady, documents]);

  const archiveCount = archiveLoaded || !sectionCounts ? documents.length : sectionCounts.documents;

  const folderCounts = useMemo(() => {
    return {
      all: documents.length,
      invoices: documents.filter((d) => d.folder === 'invoices').length,
      insurance: documents.filter((d) => d.folder === 'insurance').length,
      protocols: documents.filter((d) => d.folder === 'protocols').length,
      other: documents.filter((d) => d.folder === 'other').length
    };
  }, [documents]);

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return documents.filter((doc) => {
      if (activeFolder !== 'all' && doc.folder !== activeFolder) return false;
      if (startDate && doc.date && doc.date < startDate) return false;
      if (endDate && doc.date && doc.date > endDate) return false;
      if (q) {
        const hay = `${doc.title} ${doc.fileName} ${doc.notes || ''} ${FOLDER_LABEL_MAP[doc.folder]}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [documents, activeFolder, searchQuery, startDate, endDate]);

  const handleToggleShare = async (doc: BuildingDocument) => {
    setTogglingId(doc.id);
    setError(null);
    try {
      const nextShared = !doc.sharedWithOwners;
      const res = await authApiFetch<{ success: boolean; document: BuildingDocument }>(
        `/api/documents/${doc.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ sharedWithOwners: nextShared })
        }
      );
      if (res?.document) {
        setDocuments((prev) => prev.map((d) => (d.id === doc.id ? res.document : d)));
        setFeedback(
          nextShared
            ? `המסמך "${doc.title}" שותף כעת באזור השקיפות לדיירים.`
            : `שיתוף המסמך "${doc.title}" בוטל — המסמך זמין למנהל בלבד.`
        );
        setTimeout(() => setFeedback(null), 4000);
      }
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה בעדכון הרשאת השיתוף.'));
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!docToDelete) return;
    setDeleting(true);
    setError(null);
    try {
      await authApiFetch(`/api/documents/${docToDelete.id}`, { method: 'DELETE' });
      setDocuments((prev) => prev.filter((d) => d.id !== docToDelete.id));
      setFeedback(`המסמך "${docToDelete.title}" נמחק לצמיתות מאחסון הענן.`);
      setTimeout(() => setFeedback(null), 4000);
      setDocToDelete(null);
    } catch (err: any) {
      setError(plainHebrewError(err, 'שגיאה במחיקת המסמך.'));
    } finally {
      setDeleting(false);
    }
  };

  const hasFilters = Boolean(activeFolder !== 'all' || searchQuery.trim() || startDate || endDate);

  return (
    <div className="space-y-6 pb-12" dir="rtl">
      {/* Header */}
      <div className="bg-white rounded-3xl p-6 border border-sand-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 motif-arched bg-brand-800 text-white flex items-center justify-center shadow-xs shrink-0">
            <FolderOpen className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-heading text-2xl font-black text-sand-900">
              מסמכי הבניין וארכיון חשבוניות
            </h2>
            <p className="text-xs text-sand-500 mt-0.5">
              תיקיות מנוהלות בענן (למנהל בלבד כברירת מחדל). חשבוניות שמצורפות להוצאות מופיעות אוטומטית בתיקיית ״חשבוניות״.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadDocuments(true)}
            icon={<RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />}
          >
            רענן
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => setUploadOpen(true)}
            icon={<Upload className="w-4 h-4" />}
          >
            העלאת מסמך
          </Button>
        </div>
      </div>

      {/* Sample PDFs are a development aid; their endpoints do not exist in production. */}
      {import.meta.env.DEV && <PdfSamplesStrip setPreviewTarget={setPreviewTarget} />}

      {/* Section Switcher: Verified Receipts/Certificates vs Building Archive */}
      <div className="flex flex-wrap items-center gap-2 bg-white p-2 rounded-2xl border border-sand-200/80 shadow-2xs">
        <button
          type="button"
          onClick={() => setViewSection('verified')}
          className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
            viewSection === 'verified'
              ? 'bg-brand-800 text-white shadow-xs'
              : 'text-sand-700 hover:bg-sand-100'
          }`}
        >
          <Receipt className="w-4 h-4" />
          <span>קבלות ואישורי היעדר חובות (QR)</span>
        </button>
        <button
          type="button"
          onClick={() => setViewSection('archive')}
          className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition cursor-pointer ${
            viewSection === 'archive'
              ? 'bg-brand-800 text-white shadow-xs'
              : 'text-sand-700 hover:bg-sand-100'
          }`}
        >
          <FolderOpen className="w-4 h-4" />
          <span>תיקיות מסמכי בניין וחשבוניות ({archiveCount})</span>
        </button>
      </div>

      {viewSection === 'verified' ? (
        <VerifiedDocumentsPanel counts={sectionCounts} />
      ) : (
        <>
      {/* Folder Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {FOLDERS.map((f) => {
          const Icon = f.icon;
          const isActive = activeFolder === f.id;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setActiveFolder(f.id)}
              className={`text-right p-4 rounded-2xl border transition cursor-pointer ${
                isActive
                  ? 'bg-brand-900 text-white border-brand-900 shadow-sm'
                  : 'bg-white text-sand-800 border-sand-200 hover:border-brand-400 hover:bg-brand-50/40'
              }`}
            >
              <div className="flex items-center justify-between mb-2">
                <Icon className={`w-5 h-5 ${isActive ? 'text-accent-300' : 'text-brand-700'}`} />
                <span
                  className={`text-xs font-black px-2 py-0.5 rounded-full ${
                    isActive ? 'bg-white/15 text-white' : 'bg-sand-100 text-sand-700'
                  }`}
                >
                  {folderCounts[f.id]}
                </span>
              </div>
              <div className="font-heading font-bold text-sm">{f.label}</div>
              <div className={`text-[12px] mt-0.5 ${isActive ? 'text-brand-100' : 'text-sand-500'}`}>
                {f.description}
              </div>
            </button>
          );
        })}
      </div>

      {/* Search & Date Filter Bar */}
      <div className="bg-white rounded-2xl p-4 border border-sand-200 shadow-2xs flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-sand-500 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="חיפוש לפי שם מסמך, שם קובץ או הערות..."
            aria-label="חיפוש מסמכים"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pr-9 pl-3 py-2 rounded-xl border border-sand-300 text-xs text-sand-800 focus:outline-none focus:ring-2 focus:ring-brand-700"
          />
        </div>

        <div className="flex items-center gap-1.5 text-xs text-sand-600">
          <span>מתאריך:</span>
          <input
            type="date"
            aria-label="מתאריך"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-sand-300 text-xs font-mono focus:ring-2 focus:ring-brand-700"
          />
        </div>

        <div className="flex items-center gap-1.5 text-xs text-sand-600">
          <span>עד:</span>
          <input
            type="date"
            aria-label="עד תאריך"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl border border-sand-300 text-xs font-mono focus:ring-2 focus:ring-brand-700"
          />
        </div>

        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              setActiveFolder('all');
              setSearchQuery('');
              setStartDate('');
              setEndDate('');
            }}
            className="inline-flex items-center gap-1 text-xs font-bold text-brand-800 hover:underline cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            <span>איפוס סינון</span>
          </button>
        )}
      </div>

      {/* Feedback / Error Banners */}
      {feedback && (
        <div className="p-3.5 rounded-2xl bg-success-50 border border-success-200 text-success-900 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-success-600 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-2xl bg-danger-50 border border-danger-200 text-danger-900 text-xs font-semibold flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-danger-600 shrink-0" />
            <span>{error}</span>
          </span>
          <button type="button" onClick={() => setError(null)} className="underline cursor-pointer">
            סגור
          </button>
        </div>
      )}

      {/* Documents List */}
      {loading ? (
        <div className="bg-white rounded-3xl p-12 border border-sand-200 text-center">
          <RefreshCw className="w-8 h-8 text-brand-700 animate-spin mx-auto mb-2" />
          <p className="text-sand-600 text-sm font-medium">טוען מסמכים...</p>
        </div>
      ) : filteredDocuments.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 border border-sand-200 text-center space-y-3">
          <FileText className="w-12 h-12 text-sand-300 mx-auto" />
          <h3 className="text-base font-bold text-sand-700">אין מסמכים בתיקייה זו</h3>
          <p className="text-xs text-sand-500">
            העלה מסמך חדש או צרף חשבונית במסך ההוצאות כדי שתופיע כאן אוטומטית.
          </p>
          <Button variant="primary" size="sm" onClick={() => setUploadOpen(true)}>
            העלה מסמך ראשון
          </Button>
        </div>
      ) : (
        <div className="bg-white rounded-3xl border border-sand-200/80 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="stack-table w-full text-right text-xs">
              <thead className="bg-sand-50 border-b border-sand-200 text-sand-700 font-bold">
                <tr>
                  <th className="p-3.5">מסמך</th>
                  <th className="p-3.5 whitespace-nowrap">תיקייה</th>
                  <th className="p-3.5 whitespace-nowrap">תאריך</th>
                  <th className="p-3.5 whitespace-nowrap">חשיפה לדיירים</th>
                  <th className="p-3.5 text-left whitespace-nowrap">פעולות</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sand-100">
                {filteredDocuments.map((doc) => (
                  <tr key={doc.id} className="hover:bg-sand-50/70 transition-colors">
                    <td data-label="מסמך" className="p-3.5">
                      <div className="flex items-start gap-2.5">
                        <div className="w-8 h-8 rounded-xl bg-brand-50 border border-brand-200 text-brand-800 flex items-center justify-center shrink-0 mt-0.5">
                          {doc.isExpenseInvoice ? (
                            <Receipt className="w-4 h-4" />
                          ) : (
                            <FileText className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-sand-900 text-sm flex flex-wrap items-center gap-1.5">
                            <span>{doc.title}</span>
                            {doc.isExpenseInvoice && (
                              <span className="text-[12px] font-bold px-2 py-0.5 rounded-full bg-accent-100 text-accent-900 border border-accent-200">
                                מקושר מהוצאה
                              </span>
                            )}
                          </div>
                          <div className="text-[12px] text-sand-500 truncate max-w-md">
                            {doc.fileName}
                            {doc.notes ? ` · ${doc.notes}` : ''}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td data-label="תיקייה" className="p-3.5 whitespace-nowrap">
                      <span className="px-2.5 py-1 rounded-full bg-sand-100 text-sand-700 font-bold border border-sand-200">
                        {FOLDER_LABEL_MAP[doc.folder] || doc.folder}
                      </span>
                    </td>

                    <td data-label="תאריך" className="p-3.5 whitespace-nowrap font-mono text-sand-600">
                      {doc.date ? formatGregorianDate(doc.date) : '—'}
                    </td>

                    <td data-label="חשיפה לדיירים" className="p-3.5 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={togglingId === doc.id}
                        onClick={() => handleToggleShare(doc)}
                        title={
                          doc.sharedWithOwners
                            ? 'לחץ להסרה מאזור השקיפות'
                            : 'לחץ לשיתוף המסמך באזור השקיפות לדיירים'
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-bold border transition cursor-pointer ${
                          doc.sharedWithOwners
                            ? 'bg-success-50 text-success-900 border-success-200 hover:bg-success-100'
                            : 'bg-sand-100 text-sand-700 border-sand-200 hover:bg-sand-200'
                        }`}
                      >
                        {doc.sharedWithOwners ? (
                          <>
                            <Eye className="w-3.5 h-3.5 text-success-700" />
                            <span>משותף בשקיפות</span>
                          </>
                        ) : (
                          <>
                            <Lock className="w-3.5 h-3.5 text-sand-500" />
                            <span>למנהל בלבד</span>
                          </>
                        )}
                      </button>
                    </td>

                    <td data-label="פעולות" className="p-3.5 text-left whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewTarget({
                              url: doc.fileUrl,
                              fileName: doc.fileName,
                              title: doc.title || 'צפייה במסמך'
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-brand-50 hover:bg-brand-100 text-brand-900 font-bold border border-brand-200 cursor-pointer transition"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>צפייה / הורדה</span>
                        </button>

                        {!doc.isExpenseInvoice ? (
                          <button
                            type="button"
                            onClick={() => setDocToDelete(doc)}
                            title="מחיקת מסמך"
                            className="p-1.5 rounded-xl text-danger-600 hover:bg-danger-50 border border-transparent hover:border-danger-200 cursor-pointer transition"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        ) : (
                          <span
                            title="חשבונית הוצאה נמחקת דרך מסך ההוצאות"
                            className="p-1.5 text-sand-300 cursor-not-allowed"
                          >
                            <Trash2 className="w-4 h-4" />
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Upload Modal */}
      <DocumentUploadModal
        isOpen={uploadOpen}
        onClose={() => setUploadOpen(false)}
        defaultFolder={activeFolder === 'all' ? 'protocols' : activeFolder}
        onUploaded={(newDoc) => {
          setDocuments((prev) => [newDoc, ...prev]);
          setFeedback(`המסמך "${newDoc.title}" הועלה בהצלחה לאחסון הענן.`);
          setTimeout(() => setFeedback(null), 4000);
        }}
      />

        </>
      )}

      {/* Authenticated Cloud Storage / Sample PDF Preview Modal */}
      <InvoicePreviewModal
        isOpen={Boolean(previewTarget)}
        onClose={() => setPreviewTarget(null)}
        invoiceUrl={previewTarget?.url || null}
        invoiceFileName={previewTarget?.fileName}
        title={previewTarget?.title || 'צפייה במסמך'}
      />

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(docToDelete)}
        onClose={() => setDocToDelete(null)}
        title="אישור מחיקת מסמך"
        maxWidth="sm"
      >
        <div className="space-y-4 text-right" dir="rtl">
          <p className="text-sm text-sand-700">
            האם למחוק לצמיתות את המסמך ״
            <span className="font-bold text-sand-900">{docToDelete?.title}</span>״?
          </p>
          <p className="text-xs text-danger-700 bg-danger-50 p-2.5 rounded-xl border border-danger-200">
            הקובץ יימחק גם מאחסון הענן והפעולה תתועד ביומן הביקורת.
          </p>
          <div className="dialog-actions pt-2 flex justify-end gap-2 border-t border-sand-100">
            <Button variant="secondary" onClick={() => setDocToDelete(null)}>
              ביטול
            </Button>
            <Button variant="danger" isLoading={deleting} onClick={handleConfirmDelete}>
              מחק לצמיתות
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
