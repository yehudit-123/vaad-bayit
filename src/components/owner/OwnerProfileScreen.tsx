import React, { useState } from 'react';
import {
  User,
  Phone,
  Mail,
  Shield,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Smartphone,
  MessageSquare,
  Users
} from 'lucide-react';
import { OwnerAccount, OwnerAuthorizedContact, PhoneType } from '../../types';
import {
  PHONE_TYPES,
  PHONE_TYPE_LABELS,
  normalizePhonesForType,
  parseIsraeliPhone,
  resolveOwnerPhoneType
} from '../../domain/israeliPhone';
import { authApiFetch } from '../../utils/apiClient';
import { plainHebrewError } from '../../utils/errorMessages';

interface OwnerProfileScreenProps {
  ownerAccount: OwnerAccount;
  isAdminPreview?: boolean;
  onRefreshData: () => void;
}

export const OwnerProfileScreen: React.FC<OwnerProfileScreenProps> = ({
  ownerAccount,
  isAdminPreview = false,
  onRefreshData
}) => {
  // Profile edit state
  const [name, setName] = useState(ownerAccount.name || '');
  const [phoneInput, setPhoneInput] = useState('');
  const [phones, setPhones] = useState<string[]>(ownerAccount.phones || []);
  const [phoneType, setPhoneType] = useState<PhoneType>(resolveOwnerPhoneType(ownerAccount));
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  // Authorized users state
  const [authorizedUsers, setAuthorizedUsers] = useState<OwnerAuthorizedContact[]>(
    ownerAccount.authorizedUsers || []
  );
  const [isAddUserOpen, setIsAddUserOpen] = useState(false);
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserRel, setNewUserRel] = useState('בן/בת זוג');
  const [isAddingUser, setIsAddingUser] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Save profile changes
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAdminPreview) return;
    setProfileError(null);
    setProfileSuccess(null);
    const phoneCheck = normalizePhonesForType(phones, phoneType);
    if (!phoneCheck.ok) {
      setProfileError(phoneCheck.error);
      return;
    }
    setIsSavingProfile(true);

    try {
      await authApiFetch('/api/owner/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerAccountId: ownerAccount.id,
          name: name.trim(),
          phones,
          phoneType
        })
      });

      setProfileSuccess('הפרטים האישיים עודכנו בהצלחה!');
      setTimeout(() => setProfileSuccess(null), 3500);
      onRefreshData();
    } catch (err: any) {
      setProfileError(plainHebrewError(err, 'שגיאה בשמירת הפרטים'));
    } finally {
      setIsSavingProfile(false);
    }
  };

  // Add phone
  const handleAddPhone = () => {
    const clean = phoneInput.trim();
    if (!clean) return;
    const parsed = parseIsraeliPhone(clean);
    if (!parsed) {
      setProfileError(`המספר "${clean}" אינו מספר טלפון ישראלי תקין (נייד 05X-XXXXXXX או קווי כמו 03-XXXXXXX)`);
      return;
    }
    setProfileError(null);
    if (!phones.includes(parsed.display)) {
      setPhones([...phones, parsed.display]);
    }
    setPhoneInput('');
  };

  // Remove phone
  const handleRemovePhone = (p: string) => {
    setPhones(phones.filter((item) => item !== p));
  };

  // Add Authorized User
  const handleAddAuthorizedUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUserEmail.trim() || !newUserName.trim()) {
      setAuthError('נא למלא שם מלא וכתובת דוא״ל תקינה');
      return;
    }

    setIsAddingUser(true);
    setAuthError(null);

    try {
      const res = await authApiFetch<{ success: boolean; authorizedUsers: OwnerAuthorizedContact[] }>(
        '/api/owner/authorized-users/add',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ownerAccountId: ownerAccount.id,
            email: newUserEmail.trim().toLowerCase(),
            fullName: newUserName.trim(),
            relationship: newUserRel.trim()
          })
        }
      );

      if (res && res.authorizedUsers) {
        setAuthorizedUsers(res.authorizedUsers);
      }
      setIsAddUserOpen(false);
      setNewUserName('');
      setNewUserEmail('');
      setProfileSuccess('משתמש מורשה נוסף בהצלחה!');
      setTimeout(() => setProfileSuccess(null), 3500);
      onRefreshData();
    } catch (err: any) {
      setAuthError(plainHebrewError(err, 'שגיאה בהוספת משתמש מורשה'));
    } finally {
      setIsAddingUser(false);
    }
  };

  // Remove Authorized User
  const handleRemoveAuthorizedUser = async (emailToRemove: string) => {
    if (!confirm(`האם להסיר את הרשאת הגישה עבור ${emailToRemove}?`)) return;

    try {
      const res = await authApiFetch<{ success: boolean; authorizedUsers: OwnerAuthorizedContact[] }>(
        '/api/owner/authorized-users/remove',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ownerAccountId: ownerAccount.id,
            email: emailToRemove
          })
        }
      );

      if (res && res.authorizedUsers) {
        setAuthorizedUsers(res.authorizedUsers);
      }
      setProfileSuccess('המשתמש המורשה הוסר בהצלחה.');
      setTimeout(() => setProfileSuccess(null), 3500);
      onRefreshData();
    } catch (err: any) {
      setProfileError(plainHebrewError(err, 'שגיאה בהסרת משתמש מורשה'));
    }
  };

  return (
    /* Wide screens: the contact form and the authorized users side by side. */
    <div className="space-y-6 max-w-4xl mx-auto pb-12 lg:max-w-none lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-6 lg:items-start" dir="rtl">
      {/* Header */}
      <div className="bg-white rounded-3xl p-6 border border-sand-200/80 shadow-xs lg:col-span-2">
        <h2 className="text-2xl font-black text-sand-900 flex items-center gap-2">
          <User className="w-6 h-6 text-brand-700" />
          <span>פרופיל והגדרות חשבון</span>
        </h2>
        <p className="text-sm text-sand-500">
          עדכון פרטי קשר, ערוץ הודעות מועדף וניהול מורשי כניסה למשפחה
        </p>
      </div>

      {/* Success / Error Messages */}
      {profileSuccess && (
        <div className="lg:col-span-2 p-4 bg-success-50 border border-success-300 rounded-2xl flex items-center gap-3 text-success-900 text-sm font-semibold shadow-xs animate-in fade-in">
          <CheckCircle2 className="w-5 h-5 text-success-600 shrink-0" />
          <span>{profileSuccess}</span>
        </div>
      )}

      {profileError && (
        <div className="lg:col-span-2 p-4 bg-danger-50 border border-danger-300 rounded-2xl flex items-center gap-3 text-danger-900 text-sm font-semibold shadow-xs">
          <AlertTriangle className="w-5 h-5 text-danger-600 shrink-0" />
          <span>{profileError}</span>
        </div>
      )}

      {/* 1. Contact & Preferences Form */}
      <div className="bg-white rounded-3xl p-6 sm:p-8 border border-sand-200/80 shadow-xs space-y-6">
        <h3 className="text-lg font-bold text-sand-900 border-b border-sand-100 pb-3">
          פרטים אישיים וערוץ קשר
        </h3>

        <form onSubmit={handleSaveProfile} className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            {/* Account Name */}
            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-bold text-sand-800">שם בעלי החשבון / המשפחה</label>
              <input
                aria-label="שם בעלי החשבון / המשפחה"
                type="text"
                value={name}
                disabled={isAdminPreview}
                onChange={(e) => setName(e.target.value)}
                className="min-h-[46px] px-3.5 rounded-xl border border-sand-300 bg-white text-base text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600 disabled:bg-sand-50"
                required
              />
            </div>

            {/* Phone type (SPEC A9): WhatsApp or voice message, in addition to email */}
            <div className="flex flex-col gap-1.5">
              <label htmlFor="ownerProfilePhoneType" className="text-sm font-bold text-sand-800">
                סוג טלפון
              </label>
              <select
                id="ownerProfilePhoneType"
                data-testid="owner-profile-phone-type"
                value={phoneType}
                disabled={isAdminPreview}
                onChange={(e) => setPhoneType(e.target.value as PhoneType)}
                className="min-h-[46px] px-3.5 rounded-xl border border-sand-300 bg-white text-base text-sand-900 focus:outline-none focus:ring-2 focus:ring-brand-600 disabled:bg-sand-50 cursor-pointer"
              >
                {PHONE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {PHONE_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="p-4 bg-brand-50 border border-brand-200 rounded-2xl flex items-center gap-3 text-brand-900 text-xs">
            <Smartphone className="w-5 h-5 text-brand-700 shrink-0" aria-hidden="true" />
            <span>
              כל הודעה מהוועד נשלחת אליכם במייל, ובנוסף{' '}
              {phoneType === 'smartphone' ? (
                <strong>בוואטסאפ</strong>
              ) : (
                <strong>בהודעה קולית</strong>
              )}{' '}
              למספר הטלפון הראשון ברשימה. בשבת, בחג ובשעות הלילה לא נשלחות הודעות.
            </span>
          </div>

          {/* Contact Phones */}
          <div className="space-y-3">
            <label className="text-sm font-bold text-sand-800 block">
              מספרי טלפון ליצירת קשר וקבלת הודעות
            </label>

            {!isAdminPreview && (
              <div className="flex gap-2 max-w-md">
                <input
                  aria-label="מספרי טלפון ליצירת קשר וקבלת הודעות"
                  type="tel"
                  placeholder="למשל: 050-0000001"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  className="min-h-[44px] px-3.5 rounded-xl border border-sand-300 bg-white text-base flex-1 focus:outline-none focus:ring-2 focus:ring-brand-600"
                />
                <button
                  type="button"
                  onClick={handleAddPhone}
                  className="px-4 rounded-xl bg-sand-100 hover:bg-sand-200 text-sand-800 font-bold text-sm cursor-pointer"
                >
                  הוסף טלפון
                </button>
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              {phones.length === 0 ? (
                <span className="text-xs text-sand-500">טרם הוזנו מספרי טלפון.</span>
              ) : (
                phones.map((p) => (
                  <span
                    key={p}
                    className="inline-flex items-center gap-2 px-3.5 py-2 bg-sand-100 text-sand-800 rounded-xl text-sm tabular-nums border border-sand-200"
                  >
                    <Phone className="w-3.5 h-3.5 text-sand-500" />
                    <span>{p}</span>
                    {!isAdminPreview && (
                      <button
                        type="button"
                        onClick={() => handleRemovePhone(p)}
                        className="text-sand-500 hover:text-danger-600 cursor-pointer font-bold text-xs"
                      >
                        ✕
                      </button>
                    )}
                  </span>
                ))
              )}
            </div>
          </div>

          {!isAdminPreview && (
            <div className="pt-2">
              <button
                type="submit"
                disabled={isSavingProfile}
                className="min-h-[48px] px-8 rounded-full bg-brand-700 hover:bg-brand-800 text-white font-bold text-base shadow-md shadow-brand-700/20 cursor-pointer transition-all disabled:opacity-60"
              >
                {isSavingProfile ? 'שומר שינויים...' : 'שמירת פרטים'}
              </button>
            </div>
          )}
        </form>
      </div>

      {/* 2. Authorized Users (Family Members) */}
      <div className="bg-white rounded-3xl p-6 sm:p-8 border border-sand-200/80 shadow-xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-sand-100 pb-3">
          <div>
            <h3 className="text-lg font-bold text-sand-900 flex items-center gap-2">
              <Users className="w-5 h-5 text-brand-700" />
              <span>מורשי כניסה לחשבון (בני משפחה)</span>
            </h3>
            <p className="text-xs text-sand-500">
              כתובות דוא״ל המורשות להתחבר לפורטל הדיירים ולצפות בנתוני החשבון
            </p>
          </div>

          {!isAdminPreview && (
            <button
              type="button"
              onClick={() => {
                setAuthError(null);
                setIsAddUserOpen(true);
              }}
              className="desk:min-h-[40px] px-4 rounded-xl bg-brand-50 hover:bg-brand-100 text-brand-800 font-bold text-xs flex items-center gap-1.5 cursor-pointer border border-brand-200"
            >
              <Plus className="w-4 h-4" />
              <span>הוספת מורשה כניסה</span>
            </button>
          )}
        </div>

        {/* Authorized Users List */}
        <div className="space-y-3">
          {authorizedUsers.length === 0 ? (
            <div className="p-4 bg-sand-50 rounded-2xl border border-sand-200 text-center text-xs text-sand-500">
              טרם הוגדרו מורשי כניסה נוספים לחשבון זה.
            </div>
          ) : (
            authorizedUsers.map((u) => (
              <div
                key={u.email}
                className="p-4 bg-sand-50/70 border border-sand-200 rounded-2xl flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 shrink-0 rounded-xl bg-brand-100 text-brand-800 font-bold flex items-center justify-center text-sm">
                    {u.fullName?.charAt(0) || 'U'}
                  </div>
                  <div className="min-w-0">
                    <span className="font-bold text-sand-900 text-sm block">
                      {u.fullName || 'משתמש מורשה'}
                    </span>
                    <span className="text-xs text-sand-500 tabular-nums break-all">{u.email}</span>
                    <span className="text-[12px] text-brand-700 bg-brand-50 px-2 py-0.5 rounded-md border border-brand-200 mr-2">
                      {u.relationship || 'מורשה כניסה'}
                    </span>
                  </div>
                </div>

                {!isAdminPreview && (
                  <button
                    type="button"
                    onClick={() => handleRemoveAuthorizedUser(u.email)}
                    className="shrink-0 p-2 text-sand-500 hover:text-danger-600 rounded-xl hover:bg-danger-50 cursor-pointer transition-all"
                    title="הסר מורשה כניסה"
                    aria-label="הסר מורשה כניסה"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Add Authorized User Modal */}
      {isAddUserOpen && (
        <div className="fixed inset-0 z-50 bg-brand-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4" dir="rtl" role="dialog" aria-modal="true">
          <div className="bg-white rounded-3xl max-w-md w-full p-4 sm:p-6 shadow-2xl space-y-4 animate-in fade-in max-h-[calc(100dvh-1rem)] sm:max-h-[90vh] overflow-y-auto overscroll-contain">
            <div className="flex items-center justify-between border-b border-sand-100 pb-3">
              <h3 className="text-lg font-bold text-sand-900">הוספת מורשה כניסה לחשבון</h3>
              <button
                type="button"
                onClick={() => setIsAddUserOpen(false)}
                className="w-8 h-8 rounded-full bg-sand-100 hover:bg-sand-200 text-sand-700 flex items-center justify-center cursor-pointer"
              >
                ✕
              </button>
            </div>

            {authError && (
              <div className="p-3 bg-danger-50 border border-danger-300 rounded-xl text-xs font-bold text-danger-900">
                {authError}
              </div>
            )}

            <form onSubmit={handleAddAuthorizedUser} className="space-y-4">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-bold text-sand-800">שם מלא</label>
                <input
                  aria-label="שם מלא"
                  type="text"
                  placeholder="למשל: יעל כהן"
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  className="min-h-[44px] px-3.5 rounded-xl border border-sand-300 bg-white text-base focus:outline-none focus:ring-2 focus:ring-brand-600"
                  required
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-bold text-sand-800">כתובת דוא״ל (Google או רגיל)</label>
                <input
                  aria-label="כתובת דוא״ל (Google או רגיל)"
                  type="email"
                  placeholder="name@example.com"
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                  className="min-h-[44px] px-3.5 rounded-xl border border-sand-300 bg-white text-base tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-600"
                  required
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-bold text-sand-800">קרבה / תפקיד</label>
                <select
                  aria-label="קרבה / תפקיד"
                  value={newUserRel}
                  onChange={(e) => setNewUserRel(e.target.value)}
                  className="min-h-[44px] px-3 rounded-xl border border-sand-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-600"
                >
                  <option value="בן/בת זוג">בן / בת זוג</option>
                  <option value="ילד/ה">ילד / ילדה</option>
                  <option value="שותף/ה">שותף / שותפה</option>
                  <option value="אחר">אחר</option>
                </select>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsAddUserOpen(false)}
                  className="px-4 py-2 rounded-xl border border-sand-200 text-sand-700 font-bold text-xs hover:bg-sand-50 cursor-pointer"
                >
                  ביטול
                </button>
                <button
                  type="submit"
                  disabled={isAddingUser}
                  className="px-5 py-2 rounded-xl bg-brand-700 hover:bg-brand-800 text-white font-bold text-xs cursor-pointer shadow-xs disabled:opacity-60"
                >
                  {isAddingUser ? 'מוסיף...' : 'הוסף מורשה'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
