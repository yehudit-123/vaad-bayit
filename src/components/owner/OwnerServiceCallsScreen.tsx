import React, { useState, useMemo } from 'react';
import {
  Wrench,
  Plus,
  AlertTriangle,
  ThumbsUp,
  Image as ImageIcon,
  CheckCircle2,
  Clock,
  MapPin,
  X,
  Filter,
  Check
} from 'lucide-react';
import { ServiceCall, EntranceId, OwnerAccount } from '../../types';
import { formatGregorianDateTime } from '../../utils/date';
import { apiFetch } from '../../utils/apiClient';
import { auth } from '../../firebase';
import { ProtectedStorageImage } from '../common/ProtectedStorageImage';
import { apiErrorMessage, plainHebrewError } from '../../utils/errorMessages';
import { BuildingNameText } from '../common/BuildingNameText';

interface OwnerServiceCallsScreenProps {
  serviceCalls: ServiceCall[];
  ownerAccount: OwnerAccount;
  currentUserEmail: string;
  currentUserName: string;
  defaultEntrance?: EntranceId;
  onRefreshCalls: () => void;
}

export const OwnerServiceCallsScreen: React.FC<OwnerServiceCallsScreenProps> = ({
  serviceCalls,
  ownerAccount,
  currentUserEmail,
  currentUserName,
  defaultEntrance = 'א',
  onRefreshCalls
}) => {
  const [filterMode, setFilterMode] = useState<'all' | 'mine'>('all');
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);

  // New call form state
  const [description, setDescription] = useState('');
  const [entrance, setEntrance] = useState<EntranceId>(defaultEntrance);
  const [location, setLocation] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // "Me Too" loading tracking
  const [meTooLoadingId, setMeTooLoadingId] = useState<string | null>(null);

  // Smart duplicate detection: find open calls in the same entrance matching keywords
  const similarOpenCalls = useMemo(() => {
    if (!description || description.trim().length < 3) return [];
    const queryWords = description
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3);

    return serviceCalls.filter((call) => {
      if (call.status === 'DONE') return false;
      if (call.entrance !== entrance) return false;
      const text = `${call.description} ${call.location}`.toLowerCase();
      return queryWords.some((w) => text.includes(w));
    });
  }, [serviceCalls, entrance, description]);

  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);

  // Handle Photo upload: Compress with Canvas and upload to server storage
  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploadingPhoto(true);
    setFormError(null);

    try {
      // Compress with canvas (max width 1200px, JPEG quality 0.82)
      const compressedBlob = await new Promise<Blob>((resolve, reject) => {
        const img = new Image();
        const reader = new FileReader();
        reader.onload = () => {
          img.src = reader.result as string;
        };
        img.onload = () => {
          const maxDim = 1200;
          let width = img.width;
          let height = img.height;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            return reject(new Error('Canvas context not available'));
          }
          ctx.drawImage(img, 0, 0, width, height);
          canvas.toBlob(
            (blob) => {
              if (blob) resolve(blob);
              else reject(new Error('Canvas blob conversion failed'));
            },
            'image/jpeg',
            0.82
          );
        };
        img.onerror = reject;
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      const formData = new FormData();
      formData.append('photo', compressedBlob, `photo_${Date.now()}.jpg`);

      const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      const resp = await fetch('/api/uploads/service-call-photo', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData
      });
      if (!resp.ok) {
        const errBody = await resp.json().catch(() => null);
        throw new Error(apiErrorMessage(resp.status, errBody));
      }
      const data = await resp.json();
      if (data && data.photoUrl) {
        setPhotoUrl(data.photoUrl);
      }
    } catch (err: any) {
      console.warn('Photo upload error:', err);
      setFormError('שגיאה בדחיסה והעלאת התמונה: ' + (plainHebrewError(err, 'נסו שוב')));
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  // Submit new call
  const handleCreateCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim() || description.trim().length < 3) {
      setFormError('נא למלא תיאור תקלה באורך 3 תווים לפחות');
      return;
    }
    if (!location.trim()) {
      setFormError('נא לציין את המיקום בבניין');
      return;
    }

    setIsSubmitting(true);
    setFormError(null);

    try {
      await apiFetch('/api/service-calls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: description.trim(),
          entrance,
          location: location.trim(),
          photoUrl: photoUrl || '',
          openedByEmail: currentUserEmail,
          openedByName: currentUserName || ownerAccount.name,
          ownerAccountId: ownerAccount.id,
          apartmentNumber: ownerAccount.apartmentIds?.[0] ? parseInt(ownerAccount.apartmentIds[0].replace('apt-', ''), 10) : undefined
        })
      });

      setIsNewModalOpen(false);
      setDescription('');
      setLocation('');
      setPhotoUrl('');
      setActionSuccess('קריאת השירות נפתחה בהצלחה ונמסרה לטיפול הוועד!');
      setTimeout(() => setActionSuccess(null), 4000);
      onRefreshCalls();
    } catch (err: any) {
      setFormError(plainHebrewError(err, 'שגיאה בפתיחת קריאת שירות'));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Toggle "Me Too"
  const handleMeToo = async (callId: string) => {
    setMeTooLoadingId(callId);
    try {
      await apiFetch(`/api/service-calls/${callId}/me-too`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userEmail: currentUserEmail })
      });
      onRefreshCalls();
    } catch (err) {
      console.warn('Me too error:', err);
    } finally {
      setMeTooLoadingId(null);
    }
  };

  // Join an existing duplicate call directly from the alert
  const handleJoinSimilarCall = async (callId: string) => {
    await handleMeToo(callId);
    setIsNewModalOpen(false);
    setDescription('');
    setLocation('');
    setPhotoUrl('');
    setActionSuccess('הצטרפת בהצלחה לקריאה הקיימת! ועד הבית עודכן כי התקלה מורגשת גם אצלך.');
    setTimeout(() => setActionSuccess(null), 4000);
  };

  const displayedCalls = serviceCalls.filter((c) => {
    if (filterMode === 'mine') {
      return (
        c.openedByEmail?.toLowerCase() === currentUserEmail.toLowerCase() ||
        c.ownerAccountId === ownerAccount.id ||
        c.meTooUserIds?.includes(currentUserEmail.toLowerCase())
      );
    }
    return true;
  });

  return (
    <div className="space-y-6 max-w-4xl lg:max-w-none mx-auto pb-12" dir="rtl">
      {/* 1. Header & Actions */}
      <div className="bg-white rounded-3xl p-6 border border-sand-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-sand-900 flex items-center gap-2">
            <Wrench className="w-6 h-6 text-accent-700" />
            <span>קריאות שירות ותקלות</span>
          </h2>
          <p className="text-sm text-sand-500">
            דיווח על מפגעים ותקלות בבניין ומעקב אחר סטטוס הטיפול
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setFormError(null);
            setIsNewModalOpen(true);
          }}
          className="min-h-[48px] px-6 rounded-full bg-brand-700 hover:bg-brand-800 text-white font-bold flex items-center justify-center gap-2 shadow-md shadow-brand-700/20 cursor-pointer transition-all self-start sm:self-auto"
        >
          <Plus className="w-5 h-5" />
          <span>פתיחת קריאה חדשה</span>
        </button>
      </div>

      {/* Success Notification */}
      {actionSuccess && (
        <div className="p-4 bg-success-50 border border-success-300 rounded-2xl flex items-center gap-3 text-success-900 text-sm font-semibold shadow-xs animate-in fade-in">
          <CheckCircle2 className="w-5 h-5 text-success-600 shrink-0" />
          <span>{actionSuccess}</span>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex items-center gap-2 bg-sand-100 p-1 rounded-2xl border border-sand-200 w-fit">
        <button
          type="button"
          onClick={() => setFilterMode('all')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
            filterMode === 'all'
              ? 'bg-brand-700 text-white shadow-xs'
              : 'text-sand-600 hover:text-sand-900'
          }`}
        >
          כל הקריאות בבניין ({serviceCalls.length})
        </button>
        <button
          type="button"
          onClick={() => setFilterMode('mine')}
          className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
            filterMode === 'mine'
              ? 'bg-brand-700 text-white shadow-xs'
              : 'text-sand-600 hover:text-sand-900'
          }`}
        >
          הקריאות שלי ({serviceCalls.filter((c) => c.openedByEmail?.toLowerCase() === currentUserEmail.toLowerCase() || c.meTooUserIds?.includes(currentUserEmail.toLowerCase())).length})
        </button>
      </div>

      {/* 2. List of Service Calls */}
      {displayedCalls.length === 0 ? (
        <div className="bg-white rounded-3xl p-12 border border-sand-200 text-center space-y-3">
          <Wrench className="w-12 h-12 text-sand-300 mx-auto" />
          <h3 className="text-lg font-bold text-sand-700">אין קריאות שירות להצגה</h3>
          <p className="text-sm text-sand-500 max-w-sm mx-auto">
            {filterMode === 'mine'
              ? 'טרם פתחת קריאות שירות או הצטרפת לקריאות קיימות.'
              : <><BuildingNameText /> מתוחזק היטב – אין קריאות שירות פתוחות כרגע!</>}
          </p>
        </div>
      ) : (
        <div className="space-y-4 lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-4 lg:items-start">
          {displayedCalls.map((call) => {
            const hasJoined = (call.meTooUserIds || []).includes(currentUserEmail.toLowerCase());
            const isDone = call.status === 'DONE';
            const isInProgress = call.status === 'IN_PROGRESS';

            return (
              <div
                key={call.id}
                className="bg-white rounded-3xl p-5 sm:p-6 border border-sand-200/80 shadow-xs space-y-4 hover:border-sand-300 transition-all"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-sand-100 pb-3">
                  <div className="flex items-center gap-2.5">
                    <span className="w-8 h-8 rounded-xl bg-accent-50 text-accent-700 font-bold text-sm flex items-center justify-center">
                      {call.entrance}
                    </span>
                    <div>
                      <span className="font-extrabold text-sand-900 text-base">
                        כניסה {call.entrance} • {call.location}
                      </span>
                      <span className="text-xs text-sand-500 block">
                        {call.openedByEmail?.toLowerCase() === currentUserEmail.toLowerCase()
                          ? `נפתחה על ידך ב-${formatGregorianDateTime(call.createdAt)}`
                          : `נפתחה ב-${formatGregorianDateTime(call.createdAt)}`}
                      </span>
                    </div>
                  </div>

                  {/* Status Badge */}
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-bold inline-flex items-center gap-1.5 self-start sm:self-auto ${
                      isDone
                        ? 'bg-success-50 text-success-800 border border-success-200'
                        : isInProgress
                        ? 'bg-accent-50 text-accent-800 border border-accent-200'
                        : 'bg-brand-50 text-brand-800 border border-brand-200'
                    }`}
                  >
                    {isDone ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-success-600" />
                    ) : (
                      <Clock className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isDone ? 'טופל והושלם' : isInProgress ? 'בטיפול מקצועי' : 'קריאה חדשה'}
                    </span>
                  </span>
                </div>

                {/* Description */}
                <p className="text-base text-sand-800 leading-relaxed whitespace-pre-line font-medium">
                  {call.description}
                </p>

                {/* Attached Photo Preview */}
                {call.photoUrl && (
                  <div className="pt-2">
                    <ProtectedStorageImage
                      src={call.photoUrl}
                      alt="תמונת תקלה"
                      className="max-h-48 rounded-2xl border border-sand-200 object-cover shadow-xs"
                    />
                  </div>
                )}

                {/* Footer with "Me Too" Button */}
                <div className="flex items-center justify-between pt-2 border-t border-sand-100">
                  <div className="text-xs text-sand-500">
                    {call.meTooCount > 1
                      ? `${call.meTooCount} דיירים דיווחו שחווים תקלה זו`
                      : 'דיווח ראשוני'}
                  </div>

                  {!isDone && (
                    <button
                      type="button"
                      onClick={() => handleMeToo(call.id)}
                      disabled={meTooLoadingId === call.id}
                      className={`desk:min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                        hasJoined
                          ? 'bg-brand-50 text-brand-800 border border-brand-300'
                          : 'bg-sand-100 hover:bg-sand-200 text-sand-700'
                      }`}
                    >
                      <ThumbsUp className={`w-4 h-4 ${hasJoined ? 'text-brand-700 fill-brand-700' : 'text-sand-500'}`} />
                      <span>{hasJoined ? 'הצטרפת לקריאה זו (גם אצלי)' : 'גם אצלי!'}</span>
                      <span className="tabular-nums bg-white/70 px-1.5 py-0.5 rounded-md text-xs font-bold">
                        {call.meTooCount || 1}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 3. New Service Call Modal with Smart Duplicate Prevention */}
      {isNewModalOpen && (
        <div className="fixed inset-0 z-50 bg-brand-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4" dir="rtl" role="dialog" aria-modal="true">
          <div className="bg-white rounded-3xl max-w-lg w-full p-4 sm:p-7 shadow-2xl space-y-5 animate-in fade-in duration-200 max-h-[calc(100dvh-1rem)] sm:max-h-[90vh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between border-b border-sand-100 pb-3">
              <div className="flex items-center gap-2">
                <Wrench className="w-5 h-5 text-accent-700" />
                <h3 className="text-xl font-black text-sand-900">פתיחת קריאת שירות</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsNewModalOpen(false)}
                className="w-9 h-9 rounded-full bg-sand-100 hover:bg-sand-200 text-sand-700 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="p-3 bg-danger-50 border border-danger-300 rounded-xl text-xs font-bold text-danger-900">
                {formError}
              </div>
            )}

            <form onSubmit={handleCreateCall} className="space-y-4">
              {/* Entrance selector */}
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-bold text-sand-800">כניסה בבניין</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['א', 'ב', 'ג'] as EntranceId[]).map((ent) => (
                    <button
                      key={ent}
                      type="button"
                      onClick={() => setEntrance(ent)}
                      className={`min-h-[44px] rounded-xl font-bold text-sm border-2 transition-all cursor-pointer ${
                        entrance === ent
                          ? 'bg-brand-700 text-white border-brand-700 shadow-xs'
                          : 'bg-white border-sand-200 text-sand-700 hover:bg-sand-50'
                      }`}
                    >
                      כניסה {ent}
                    </button>
                  ))}
                </div>
              </div>

              {/* Location */}
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-bold text-sand-800">מיקום ספציפי בבניין</label>
                <input
                  aria-label="מיקום ספציפי בבניין"
                  type="text"
                  placeholder="למשל: לובי קומה 2 ליד המעלית / דלת כניסה ראשית"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="min-h-[46px] px-3.5 rounded-xl border border-sand-300 bg-white text-base text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600"
                  required
                />
              </div>

              {/* Description */}
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-bold text-sand-800">תיאור התקלה או המפגע</label>
                <textarea
                  aria-label="תיאור התקלה או המפגע"
                  rows={3}
                  placeholder="תארו בקצרה מה קרה, מתי הבחנתם בכך ומה דורש תיקון..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="p-3.5 rounded-xl border border-sand-300 bg-white text-base text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600 resize-none"
                  required
                />
              </div>

              {/* SMART DUPLICATE PREVENTION: Alert if similar open call exists */}
              {similarOpenCalls.length > 0 && (
                <div className="p-4 bg-warning-50 border-2 border-warning-300 rounded-2xl space-y-3 animate-in fade-in">
                  <div className="flex items-center gap-2 text-warning-950 font-bold text-sm">
                    <AlertTriangle className="w-5 h-5 text-warning-700 shrink-0" />
                    <span>נראה שכבר קיימת קריאה פתוחה בנושא דומה בכניסה {entrance}:</span>
                  </div>

                  <div className="space-y-2">
                    {similarOpenCalls.map((simCall) => (
                      <div
                        key={simCall.id}
                        className="p-3 bg-white rounded-xl border border-warning-200 text-xs space-y-2"
                      >
                        <div className="font-semibold text-sand-800 leading-snug">
                          {simCall.description}
                        </div>
                        <div className="text-sand-500">מיקום: {simCall.location}</div>
                        <button
                          type="button"
                          onClick={() => handleJoinSimilarCall(simCall.id)}
                          className="w-full py-2 px-3 rounded-lg bg-warning-600 hover:bg-warning-700 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition-all text-xs"
                        >
                          <ThumbsUp className="w-4 h-4" />
                          <span>גם אצלי! (הצטרף לקריאה הקיימת במקום לפתוח חדשה)</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Photo Upload */}
              <div className="space-y-2">
                <label className="text-sm font-bold text-sand-800 block">
                  צירוף תמונה (אופציונלי)
                </label>
                <label className="flex items-center justify-center gap-2 p-3 border-2 border-dashed border-sand-300 rounded-xl cursor-pointer hover:border-brand-500 hover:bg-sand-50 transition-all text-xs text-sand-600">
                  <ImageIcon className="w-4 h-4 text-sand-500" />
                  <span>{photoUrl ? 'החלף תמונה שנבחרה' : 'בחר תמונה מהטלפון / מהמחשב'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoUpload}
                    className="hidden"
                  />
                </label>
                {photoUrl && (
                  <div className="relative inline-block mt-2">
                    <ProtectedStorageImage
                      src={photoUrl}
                      alt="תצוגה מקדימה"
                      className="w-20 h-20 rounded-xl object-cover border border-sand-200"
                    />
                    <button
                      type="button"
                      onClick={() => setPhotoUrl('')}
                      className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-danger-600 text-white flex items-center justify-center text-xs cursor-pointer shadow-xs"
                    >
                      ✕
                    </button>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsNewModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl border border-sand-200 text-sand-700 font-bold text-sm hover:bg-sand-50 cursor-pointer"
                >
                  ביטול
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-6 py-2.5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white font-bold text-sm disabled:opacity-60 cursor-pointer shadow-xs transition-all flex items-center gap-2"
                >
                  {isSubmitting ? 'שולח...' : 'שליחת קריאה לוועד'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
