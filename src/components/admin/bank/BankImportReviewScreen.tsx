import React, { useState, useEffect } from 'react';
import { Landmark, SlidersHorizontal } from 'lucide-react';
import { apartmentLabel } from '../../../domain/apartmentLabel';
import type { BankStatementMetadata } from '../../../domain/bankParser';
import {
  ClassifiedBankRow,
  ApartmentSplitAllocation,
  DEFAULT_EXPENSE_CATEGORIES,
  validateSplitAllocations
} from '../../../domain/bankClassification';
import { Apartment, OwnerAccount, RateRecord } from '../../../types';
import { apiFetch } from '../../../utils/apiClient';
import { formatAgorot } from '../../../utils/money';
import { Modal } from '../../common/Modal';
import { Button } from '../../common/Button';
import { useAuth } from '../../../context/AuthContext';
import { announcePrepaymentWarnings } from '../../../utils/prepaymentNotice';
import { apiErrorMessage, plainHebrewError } from '../../../utils/errorMessages';
import { BankReviewTable } from './BankReviewTable';
import { BankPresetsModal, NewExpenseCategoryModal, SplitRowModal } from './BankImportModals';
import { BankApprovedSummaryBar, BankCommitSuccess, BankStatementHeader, BankUploadZone, type BankCommitResult } from './BankImportPanels';
import { BuildingNameText } from '../../common/BuildingNameText';

export interface BankImportReviewScreenProps {
  apartments: Apartment[];
  owners: OwnerAccount[];
  rates: RateRecord[];
  onRefreshAllData?: () => void;
  onBackToDashboard?: () => void;
}

export const BankImportReviewScreen: React.FC<BankImportReviewScreenProps> = ({
  apartments,
  owners,
  rates,
  onRefreshAllData,
  onBackToDashboard
}) => {
  const { currentUser } = useAuth();
  const [selectedPresetId, setSelectedPresetId] = useState<string>('mizrahi_tefahot');
  const [showConfigModal, setShowConfigModal] = useState<boolean>(false);

  // Upload & parse state
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<BankStatementMetadata | null>(null);
  const [rows, setRows] = useState<ClassifiedBankRow[]>([]);

  // Category management
  const [expenseCategories, setExpenseCategories] = useState<string[]>(DEFAULT_EXPENSE_CATEGORIES);
  const [newCategoryModalOpen, setNewCategoryModalOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [activeRowForNewCategory, setActiveRowForNewCategory] = useState<number | null>(null);

  // Split allocation modal
  const [splitModalRowIndex, setSplitModalRowIndex] = useState<number | null>(null);
  const [splitsWorkingCopy, setSplitsWorkingCopy] = useState<ApartmentSplitAllocation[]>([]);
  const [splitError, setSplitError] = useState<string | null>(null);

  // Save / Commit state
  const [isCommitting, setIsCommitting] = useState<boolean>(false);
  const [commitSuccess, setCommitSuccess] = useState<BankCommitResult | null>(null);

  // Load Categories on mount
  useEffect(() => {
    apiFetch<{ success: boolean; expenseCategories: string[] }>('/api/bank/categories')
      .then((res) => {
        if (res && res.expenseCategories) {
          setExpenseCategories(res.expenseCategories);
        }
      })
      .catch((err) => console.warn('Could not load bank categories:', err));
  }, []);

  // Try loading draft from server first, then fallback to localStorage
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const resp = await fetch('/api/bank/draft');
        if (resp.ok) {
          const data = await resp.json();
          if (data && data.hasDraft && data.draft?.rows?.length > 0 && mounted) {
            setRows(data.draft.rows);
            setMetadata(data.draft.metadata);
            return;
          }
        }
      } catch (err) {
        console.warn('Could not load draft from server, checking local:', err);
      }

      // Fallback to localStorage
      try {
        const saved = localStorage.getItem('bank_import_draft');
        if (saved && mounted) {
          const parsed = JSON.parse(saved);
          if (parsed.rows && parsed.rows.length > 0) {
            setRows(parsed.rows);
            setMetadata(parsed.metadata);
            setSelectedPresetId(parsed.presetId || 'mizrahi_tefahot');
          }
        }
      } catch {}
    })();

    return () => {
      mounted = false;
    };
  }, []);

  // Save draft whenever rows change (both localStorage and server)
  const saveDraft = (currentRows: ClassifiedBankRow[], currentMeta: BankStatementMetadata | null) => {
    // 1. Instant local persistence
    try {
      localStorage.setItem(
        'bank_import_draft',
        JSON.stringify({
          rows: currentRows,
          metadata: currentMeta,
          presetId: selectedPresetId,
          savedAt: new Date().toISOString()
        })
      );
    } catch {}

    // 2. Persistent server draft (survives different browsers/devices)
    if (currentRows && currentRows.length > 0) {
      fetch('/api/bank/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rows: currentRows,
          metadata: currentMeta,
          adminEmail: currentUser?.email || 'admin'
        })
      }).catch((err) => console.warn('Could not save draft to server:', err));
    }
  };

  const handleClearDraft = async () => {
    if (confirm('האם לנקות את הטיוטה הנוכחית ולהתחיל מחדש?')) {
      localStorage.removeItem('bank_import_draft');
      try {
        await fetch('/api/bank/draft', { method: 'DELETE' });
      } catch {}
      setRows([]);
      setMetadata(null);
      setCommitSuccess(null);
    }
  };

  // Upload and parse file
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    setUploadError(null);
    setCommitSuccess(null);

    const formData = new FormData();
    formData.append('bankFile', file);
    formData.append('presetId', selectedPresetId);

    try {
      const resp = await fetch('/api/bank/upload-and-parse', {
        method: 'POST',
        body: formData
      });

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(apiErrorMessage(resp.status, errJson));
      }

      const data = await resp.json();
      if (!data.success) {
        throw new Error(data.error || 'שגיאה בפענוח הקובץ');
      }

      setMetadata(data.metadata);
      setRows(data.rows);
      saveDraft(data.rows, data.metadata);
    } catch (err: any) {
      console.error('Upload error:', err);
      setUploadError(plainHebrewError(err, 'שגיאה בטעינת קובץ הבנק'));
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  };

  // Load sample PDF file directly
  const handleLoadSamplePdf = async () => {
    setIsUploading(true);
    setUploadError(null);
    setCommitSuccess(null);

    try {
      const resp = await fetch('/api/bank/upload-and-parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presetId: 'mizrahi_tefahot' })
      });

      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(apiErrorMessage(resp.status, errJson));
      }

      const data = await resp.json();
      if (!data.success) {
        throw new Error(data.error || 'שגיאה בפענוח קובץ לדוגמה');
      }

      setMetadata(data.metadata);
      setRows(data.rows);
      saveDraft(data.rows, data.metadata);
    } catch (err: any) {
      setUploadError(plainHebrewError(err, 'שגיאה בטעינת קובץ לדוגמה'));
    } finally {
      setIsUploading(false);
    }
  };

  // Toggle row approval
  const handleToggleApprove = (index: number) => {
    setRows((prev) => {
      const updated = prev.map((r, i) => (i === index ? { ...r, approved: !r.approved } : r));
      saveDraft(updated, metadata);
      return updated;
    });
  };

  // Approve all valid non-duplicate rows
  const handleApproveAll = () => {
    setRows((prev) => {
      const updated = prev.map((r) => {
        if (r.isDuplicate) return r;
        if (r.row.amountAgorot < 0 && r.selectedCategory) return { ...r, approved: true };
        if (r.row.amountAgorot > 0 && (r.selectedApartmentNumber || r.splits?.length)) return { ...r, approved: true };
        return r;
      });
      saveDraft(updated, metadata);
      return updated;
    });
  };

  // Change category for an expense row
  const handleCategoryChange = (index: number, category: string) => {
    if (category === '__NEW__') {
      setActiveRowForNewCategory(index);
      setNewCategoryModalOpen(true);
      return;
    }
    setRows((prev) => {
      const updated = prev.map((r, i) => (i === index ? { ...r, selectedCategory: category, approved: true } : r));
      saveDraft(updated, metadata);
      return updated;
    });
  };

  // Save new category
  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCategoryName.trim();
    if (!clean) return;

    try {
      await apiFetch('/api/bank/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: clean })
      });
      setExpenseCategories((prev) => [...prev, clean]);
      if (activeRowForNewCategory !== null) {
        handleCategoryChange(activeRowForNewCategory, clean);
      }
      setNewCategoryModalOpen(false);
      setNewCategoryName('');
      setActiveRowForNewCategory(null);
    } catch (err: any) {
      alert('שגיאה ביצירת קטגוריה: ' + (plainHebrewError(err, 'נסו שוב')));
    }
  };

  // Label of an internal apartment number ("א׳-1") from the loaded apartments
  const labelOfNumber = (n: number) => {
    const apt = apartments.find((a) => a.apartmentNumber === n);
    return apartmentLabel(apt || { apartmentNumber: n });
  };

  // Change apartment assignment for an income row
  const handleApartmentChange = (index: number, aptNumberStr: string) => {
    const aptNumber = parseInt(aptNumberStr, 10);
    const targetApt = apartments.find((a) => a.apartmentNumber === aptNumber);
    const ownerId = targetApt?.currentOwnerAccountId || targetApt?.ownerAccountId;
    const targetOwner = ownerId ? owners.find((o) => o.id === ownerId) : undefined;

    setRows((prev) => {
      const updated = prev.map((r, i) => {
        if (i !== index) return r;
        return {
          ...r,
          selectedApartmentNumber: aptNumber,
          selectedApartmentId: targetApt?.id || `apt-${aptNumber}`,
          selectedOwnerAccountId: ownerId,
          selectedOwnerName: targetOwner?.name,
          splits: undefined,
          classification: 'INCOME_MATCHED' as const,
          approved: true
        };
      });
      saveDraft(updated, metadata);
      return updated;
    });
  };

  // Open split modal
  const handleOpenSplitModal = (rowIndex: number) => {
    const targetRow = rows[rowIndex];
    setSplitModalRowIndex(rowIndex);
    setSplitError(null);

    if (targetRow.splits && targetRow.splits.length > 0) {
      setSplitsWorkingCopy([...targetRow.splits]);
    } else {
      // Suggest 2 default apartments (e.g. Cohen 9 & 20 if amount ₪280)
      const halfAgorot = Math.ceil(targetRow.row.amountAgorot / 2);
      setSplitsWorkingCopy([
        {
          apartmentNumber: 9,
          apartmentId: 'apt-9',
          ownerAccountId: 'owner-apt-9',
          amountAgorot: halfAgorot,
          amountShekels: halfAgorot / 100
        },
        {
          apartmentNumber: 20,
          apartmentId: 'apt-20',
          ownerAccountId: 'owner-apt-20',
          amountAgorot: targetRow.row.amountAgorot - halfAgorot,
          amountShekels: (targetRow.row.amountAgorot - halfAgorot) / 100
        }
      ]);
    }
  };

  // Save split allocation
  const handleSaveSplitModal = () => {
    if (splitModalRowIndex === null) return;
    const targetRow = rows[splitModalRowIndex];
    const validation = validateSplitAllocations(splitsWorkingCopy, targetRow.row.amountAgorot);

    if (!validation.valid) {
      setSplitError(validation.error || 'סכום הפיצול אינו תקין');
      return;
    }

    setRows((prev) => {
      const updated = prev.map((r, i) => {
        if (i !== splitModalRowIndex) return r;
        return {
          ...r,
          splits: [...splitsWorkingCopy],
          classification: 'INCOME_MATCHED' as const,
          statusBadgeText: `פוצל ל-${splitsWorkingCopy.length} דירות`,
          approved: true
        };
      });
      saveDraft(updated, metadata);
      return updated;
    });

    setSplitModalRowIndex(null);
  };

  // Commit approved rows
  const handleCommitApprovedRows = async () => {
    const approvedList = rows.filter((r) => r.approved);
    if (approvedList.length === 0) {
      alert('נא לאשר לפחות שורה אחת לרישום');
      return;
    }

    const unapprovedCount = rows.length - approvedList.length;
    let msg = `האם לאשר רישום של ${approvedList.length} תנועות בנק לכרטסת ולהוצאות הוועד?`;
    if (unapprovedCount > 0) {
      msg += `\n(${unapprovedCount} שורות שטרם אושרו יוותרו ללא רישום)`;
    }

    if (!confirm(msg)) return;

    setIsCommitting(true);
    try {
      const resp = await apiFetch<{
        success: boolean;
        committedIncomes: number;
        committedExpenses: number;
        convertedStandingOrders: number;
        closingBalanceAgorot: number | null;
        prepaymentWarnings?: string[];
      }>('/api/bank/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          approvedRows: approvedList,
          // All statement rows are stored with the import for the bank reconciliation report.
          statementRows: rows.map((r) => r.row),
          // Never invent a balance: null when the statement had none.
          closingBalanceAgorot: Number.isInteger(metadata?.closingBalanceAgorot) ? metadata?.closingBalanceAgorot : null,
          dateRangeStart: metadata?.dateRangeStart,
          dateRangeEnd: metadata?.dateRangeEnd
        })
      });

      setCommitSuccess({
        incomes: resp.committedIncomes,
        expenses: resp.committedExpenses,
        standingOrders: resp.convertedStandingOrders,
        closingBalance: resp.closingBalanceAgorot
      });
      announcePrepaymentWarnings(resp.prepaymentWarnings);

      // Clear draft locally and on server
      localStorage.removeItem('bank_import_draft');
      try {
        await fetch('/api/bank/draft', { method: 'DELETE' });
      } catch {}
      // Refresh global app data
      if (onRefreshAllData) onRefreshAllData();
    } catch (err: any) {
      alert('שגיאה ברישום תנועות הבנק: ' + (plainHebrewError(err, 'נסו שוב')));
    } finally {
      setIsCommitting(false);
    }
  };

  // Calculations for summary footer
  const totalApproved = rows.filter((r) => r.approved).length;
  const totalPending = rows.filter((r) => !r.approved && !r.isDuplicate).length;
  const totalIncomeAgorot = rows.filter((r) => r.approved && r.row.amountAgorot > 0).reduce((acc, r) => acc + r.row.amountAgorot, 0);
  const totalExpenseAgorot = rows.filter((r) => r.approved && r.row.amountAgorot < 0).reduce((acc, r) => acc + Math.abs(r.row.amountAgorot), 0);

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-24" dir="rtl">
      {/* Header */}
      <div className="bg-white rounded-3xl p-6 border border-sand-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="p-2.5 rounded-2xl bg-brand-50 text-brand-800 border border-brand-200">
              <Landmark className="w-6 h-6" />
            </span>
            <div>
              <h2 className="text-2xl font-black text-sand-900 font-heading">
                ייבוא והתאמת דפי חשבון בנק
              </h2>
              <p className="text-sm text-sand-500 font-sans">
                מערכת קליטה חכמה לחשבון <BuildingNameText committee /> במזרחי-טפחות
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {rows.length > 0 && (
            <Button variant="outline" size="sm" onClick={handleClearDraft} className="text-xs">
              נקה טיוטה
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowConfigModal(true)}
            className="flex items-center gap-1.5 text-xs"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>הגדרות מיפוי עמודות</span>
          </Button>
        </div>
      </div>

      {commitSuccess && (
        <BankCommitSuccess
          result={commitSuccess}
          onDone={() => {
            setCommitSuccess(null);
            setRows([]);
            setMetadata(null);
            if (onBackToDashboard) onBackToDashboard();
          }}
        />
      )}

      {/* Upload Zone (if no rows or when adding) */}
      {rows.length === 0 && (
        <BankUploadZone
          isUploading={isUploading}
          uploadError={uploadError}
          onFileUpload={handleFileUpload}
          onLoadSample={handleLoadSamplePdf}
        />
      )}

      {/* Statement Metadata Card */}
      {metadata && rows.length > 0 && (
        <BankStatementHeader
          metadata={metadata}
          rowCount={rows.length}
          totalApproved={totalApproved}
          totalPending={totalPending}
          onApproveAll={handleApproveAll}
        />
      )}

      {/* Row-by-Row Review Table */}
      {rows.length > 0 && (
        <BankReviewTable
          rows={rows}
          apartments={apartments}
          owners={owners}
          expenseCategories={expenseCategories}
          labelOfNumber={labelOfNumber}
          onToggleApprove={handleToggleApprove}
          onCategoryChange={handleCategoryChange}
          onApartmentChange={handleApartmentChange}
          onOpenSplit={handleOpenSplitModal}
        />
      )}

      {/* Sticky Bottom Summary Bar */}
      {rows.length > 0 && (
        <BankApprovedSummaryBar
          rowCount={rows.length}
          totalApproved={totalApproved}
          totalIncomeAgorot={totalIncomeAgorot}
          totalExpenseAgorot={totalExpenseAgorot}
          closingBalanceAgorot={metadata?.closingBalanceAgorot}
          isCommitting={isCommitting}
          onCommit={handleCommitApprovedRows}
        />
      )}

      {/* Modal: New Expense Category */}
      <NewExpenseCategoryModal
        isOpen={newCategoryModalOpen}
        onClose={() => setNewCategoryModalOpen(false)}
        newCategoryName={newCategoryName}
        setNewCategoryName={setNewCategoryName}
        onSubmit={handleCreateCategory}
      />

      {/* Modal: Split Row between Apartments */}
      <SplitRowModal
        rowAmountShekels={splitModalRowIndex !== null ? rows[splitModalRowIndex].row.amountShekels : null}
        apartments={apartments}
        splitError={splitError}
        splitsWorkingCopy={splitsWorkingCopy}
        setSplitsWorkingCopy={setSplitsWorkingCopy}
        onClose={() => setSplitModalRowIndex(null)}
        onSave={handleSaveSplitModal}
      />

      {/* Modal: Column Mapping Configurations */}
      <BankPresetsModal
        isOpen={showConfigModal}
        onClose={() => setShowConfigModal(false)}
        selectedPresetId={selectedPresetId}
        onSelectPreset={setSelectedPresetId}
      />
    </div>
  );
};
