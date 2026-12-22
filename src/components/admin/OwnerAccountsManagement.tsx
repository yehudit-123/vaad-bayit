import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { fetchAdminOverview, fetchSecondaryMetadata } from '../../utils/adminDataCache';
import { apiFetch } from '../../utils/apiClient';
import { OwnerAccount, Apartment, OwnerAuthorizedContact, PhoneType } from '../../types';
import {
  PHONE_TYPES,
  PHONE_TYPE_LABELS,
  normalizePhonesForType,
  parseIsraeliPhone,
  resolveOwnerPhoneType
} from '../../domain/israeliPhone';
import { Button } from '../common/Button';
import { Input } from '../common/Input';
import { Modal } from '../common/Modal';
import { Users, Plus, Edit, Phone, Mail, MessageSquare, PhoneCall, Building, RefreshCw, AlertCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { plainHebrewError } from '../../utils/errorMessages';
import { compareApartments, sortApartments, groupByEntrance } from '../../domain/apartmentLabel';
import { AptLabel, EntranceDivider } from '../common/AptLabel';
import { OwnerAccountCard } from './owners/OwnerAccountCard';
import { AuthorizedUsersFields } from './owners/AuthorizedUsersFields';
import { entranceHeading, groupOwnersByEntrance, otherEntrancesNote } from '../../domain/entranceGroups';
import { entranceStyle } from '../../theme/entranceColors';

export interface OwnerAccountsManagementProps {
  onSelectOwnerCard?: (ownerId: string) => void;
  owners?: OwnerAccount[];
  apartments?: Apartment[];
  onRefreshData?: () => void;
}

export const OwnerAccountsManagement: React.FC<OwnerAccountsManagementProps> = ({
  onSelectOwnerCard,
  owners: initialOwners,
  apartments: initialApartments,
  onRefreshData
}) => {
  const { currentUser } = useAuth();
  const [accounts, setAccounts] = useState<OwnerAccount[]>(initialOwners || []);
  const [apartments, setApartments] = useState<Apartment[]>(initialApartments || []);
  // Display only: one section per entrance; inside it, owners by their first apartment there.
  const ownerSections = useMemo(() => {
    const aptById = new Map(apartments.map((a) => [a.id, a]));
    const owned = (acc: OwnerAccount) =>
      (acc.apartmentIds || []).map((id) => aptById.get(id)).filter((a): a is Apartment => Boolean(a));
    const { groups, withoutApartments } = groupOwnersByEntrance(accounts, owned);
    return [
      ...groups.map((g) => ({
        key: g.entrance as string,
        entrance: g.entrance as string | null,
        items: g.items.map((it) => ({
          acc: it.owner,
          // This entrance's apartments first, then the owner's other apartments.
          apartments: [...it.apartments, ...sortApartments(owned(it.owner)).filter((a) => !it.apartments.includes(a))],
          note: otherEntrancesNote(it.otherEntrances)
        }))
      })),
      ...(withoutApartments.length
        ? [{
            key: 'none',
            entrance: null,
            items: [...withoutApartments]
              .sort((x, y) => x.name.localeCompare(y.name, 'he'))
              .map((acc) => ({ acc, apartments: [] as Apartment[], note: '' }))
          }]
        : [])
    ];
  }, [accounts, apartments]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<OwnerAccount | null>(null);

  // Loading and Error states
  const [loading, setLoading] = useState(!initialOwners || initialOwners.length === 0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  // Form fields
  const [name, setName] = useState('');
  const [selectedApartmentIds, setSelectedApartmentIds] = useState<string[]>([]);
  const [authorizedUsers, setAuthorizedUsers] = useState<OwnerAuthorizedContact[]>([
    { email: '', fullName: '', relationship: 'בעלים' }
  ]);
  const [phoneInput, setPhoneInput] = useState('');
  const [phones, setPhones] = useState<string[]>([]);
  const [phoneType, setPhoneType] = useState<PhoneType>('smartphone');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  // Sync with parent props whenever they update
  useEffect(() => {
    if (initialOwners && initialOwners.length > 0) {
      setAccounts(initialOwners);
      setLoading(false);
      setLoadError(null);
    }
  }, [initialOwners]);

  useEffect(() => {
    if (initialApartments && initialApartments.length > 0) {
      setApartments(initialApartments);
    }
  }, [initialApartments]);

  const fetchAccountsOnce = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      // Without data from the layout: the same server data, shared for the session
      // (src/utils/adminDataCache.ts), never whole collections read from the browser.
      const [secondary, overview] = await Promise.all([fetchSecondaryMetadata(), fetchAdminOverview()]);
      const list: OwnerAccount[] = [...(secondary.owners || [])];
      list.sort((a, b) => a.name.localeCompare(b.name, 'he'));
      setAccounts(list);

      const aptList: Apartment[] = [...(overview.apartments || [])];
      aptList.sort(compareApartments);
      setApartments(aptList);
    } catch (err: any) {
      console.warn('Error loading owner_accounts:', err);
      setLoadError(plainHebrewError(err, 'שגיאה בטעינת חשבונות הדיירים'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const hasParentData =
      Array.isArray(initialOwners) &&
      initialOwners.length > 0 &&
      Array.isArray(initialApartments) &&
      initialApartments.length > 0;
    if (hasParentData && retryKey === 0) {
      setLoading(false);
      return;
    }
    fetchAccountsOnce();
  }, [retryKey, fetchAccountsOnce, initialOwners?.length, initialApartments?.length]);

  const openAddModal = () => {
    setEditingAccount(null);
    setName('');
    setSelectedApartmentIds([]);
    setAuthorizedUsers([{ email: '', fullName: '', relationship: 'בעלים' }]);
    setPhones([]);
    setPhoneInput('');
    setPhoneType('smartphone');
    setError('');
    setIsModalOpen(true);
  };

  const openEditModal = (acc: OwnerAccount) => {
    setEditingAccount(acc);
    setName(acc.name);
    setSelectedApartmentIds(acc.apartmentIds || []);
    setAuthorizedUsers(
      acc.authorizedUsers && acc.authorizedUsers.length > 0
        ? acc.authorizedUsers
        : [{ email: '', fullName: acc.name, relationship: 'בעלים' }]
    );
    setPhones(acc.phones || []);
    setPhoneInput('');
    setPhoneType(resolveOwnerPhoneType(acc));
    setError('');
    setIsModalOpen(true);
  };

  const handleAddPhone = () => {
    if (!phoneInput.trim()) return;
    const clean = phoneInput.trim();
    const parsed = parseIsraeliPhone(clean);
    if (!parsed) {
      setError(`המספר "${clean}" אינו מספר טלפון ישראלי תקין (נייד 05X-XXXXXXX או קווי כמו 03-XXXXXXX)`);
      return;
    }
    setError('');
    if (!phones.includes(parsed.display)) {
      setPhones([...phones, parsed.display]);
    }
    setPhoneInput('');
  };

  const handleRemovePhone = (p: string) => {
    setPhones(phones.filter((item) => item !== p));
  };

  const handleAddAuthUser = () => {
    setAuthorizedUsers([
      ...authorizedUsers,
      { email: '', fullName: '', relationship: 'בן/בת זוג' }
    ]);
  };

  const handleRemoveAuthUser = (index: number) => {
    setAuthorizedUsers(authorizedUsers.filter((_, i) => i !== index));
  };

  const toggleApartmentSelection = (aptId: string) => {
    if (selectedApartmentIds.includes(aptId)) {
      setSelectedApartmentIds(selectedApartmentIds.filter((id) => id !== aptId));
    } else {
      setSelectedApartmentIds([...selectedApartmentIds, aptId]);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!name.trim()) {
      setError('נא להזין שם בעל חשבון');
      return;
    }

    const cleanAuthUsers = authorizedUsers
      .map((u) => ({
        ...u,
        email: u.email.trim().toLowerCase(),
        fullName: u.fullName.trim()
      }))
      .filter((u) => u.email.length > 0);

    // An owner without email gets the phone channel only, so a phone is then required.
    if (cleanAuthUsers.length === 0 && phones.length === 0) {
      setError('יש להזין לפחות כתובת מייל או מספר טלפון, אחרת בעל הדירה לא יקבל הודעות');
      return;
    }
    const phoneCheck = normalizePhonesForType(phones, phoneType);
    if (!phoneCheck.ok) {
      setError(phoneCheck.error);
      return;
    }

    setIsSaving(true);
    try {
      // One server call: the account, its apartment links, the authorized emails and the
      // audit entry are written together in a server transaction (the browser writes nothing).
      await apiFetch('/api/admin/owner-accounts/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerAccountId: editingAccount ? editingAccount.id : undefined,
          name: name.trim(),
          apartmentIds: selectedApartmentIds,
          authorizedUsers: cleanAuthUsers,
          phones: phoneCheck.phones,
          phoneType
        })
      });

      setIsModalOpen(false);
      if (onRefreshData) {
        onRefreshData();
      } else {
        await fetchAccountsOnce();
      }
    } catch (err: any) {
      console.error('Error saving owner account:', err);
      setError('שגיאה בשמירת חשבון: ' + (plainHebrewError(err, 'נסה שוב')));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6" dir="rtl">
      {/* Header */}
      <div className="bg-white p-5 rounded-2xl border border-sand-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-sand-900 flex items-center gap-2">
            <Users className="w-6 h-6 text-brand-700" />
            <span>חשבונות דיירים ומשתמשים מורשים</span>
          </h2>
          <p className="text-sm text-sand-500 mt-1">
            חשבון מייצג אדם או זוג. חשבון יכול להחזיק במספר דירות. הגישה למערכת מותרת רק למיילים המוגדרים כאן.
          </p>
        </div>

        <Button
          variant="primary"
          onClick={openAddModal}
          icon={<Plus className="w-5 h-5" />}
        >
          הוספת חשבון דייר חדש
        </Button>
      </div>

      {/* Error state */}
      {loadError && (
        <div className="p-5 bg-warning-50 border border-warning-300 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-6 h-6 text-warning-700 shrink-0 mt-0.5" />
            <div>
              <h4 className="font-bold text-warning-950">שגיאה בטעינת חשבונות הדיירים</h4>
              <p className="text-sm text-warning-900 mt-0.5">{loadError}</p>
              <p className="text-xs text-warning-800 mt-1">
                ניתן לבדוק את הרשאות מסד הנתונים בלשונית ״סטטוס מערכת״ או לאתחל נתוני דמו בלשונית ״אתחול ודמו״.
              </p>
            </div>
          </div>
          <Button
            type="button"
            onClick={() => setRetryKey((k) => k + 1)}
            variant="secondary"
            className="flex items-center gap-2 shrink-0 self-start sm:self-auto"
          >
            <RefreshCw className="w-4 h-4" />
            <span>נסה שוב</span>
          </Button>
        </div>
      )}

      {/* Loading state */}
      {loading && accounts.length === 0 && (
        <div className="p-12 text-center bg-white rounded-2xl border border-sand-200">
          <RefreshCw className="w-8 h-8 text-brand-600 animate-spin mx-auto mb-3" />
          <p className="text-sand-700 font-medium">טוען את חשבונות הדיירים והמשתמשים המורשים...</p>
        </div>
      )}

      {/* Empty state */}
      {!loading && !loadError && accounts.length === 0 && (
        <div className="p-12 text-center bg-white rounded-2xl border border-dashed border-sand-300">
          <Users className="w-12 h-12 text-sand-300 mx-auto mb-3" />
          <h4 className="text-base font-bold text-sand-800">לא נמצאו חשבונות דיירים</h4>
          <p className="text-sm text-sand-500 max-w-md mx-auto mt-1 mb-4">
            טרם נוספו חשבונות דיירים לבניין זה. ניתן ללחוץ על "הוספת חשבון דייר חדש" או לאתחל דרך לשונית ״אתחול ודמו״.
          </p>
        </div>
      )}

      {/* Accounts list: one section per entrance (SPEC A3). An owner with apartments in several
          entrances appears in each of them, with a note; inside an entrance, by apartment order. */}
      {accounts.length > 0 && (
        <div className="space-y-8">
          {ownerSections.map((section) => (
            <section key={section.key} className={`space-y-4 rounded-3xl border-2 ${entranceStyle(section.entrance)?.frame ?? 'border-brand-100'} ${entranceStyle(section.entrance)?.stripe ?? ''} bg-white/60 p-4`} data-entrance-group={section.key}>
              {section.entrance ? (
                <EntranceDivider entrance={section.entrance} count={section.items.length} unit="בעלים" />
              ) : (
                <div className="text-sm font-bold text-sand-700" role="heading" aria-level={3}>ללא דירה משויכת</div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {section.items.map((it) => (
                  <OwnerAccountCard
                    key={`${section.key}-${it.acc.id}`}
                    acc={it.acc}
                    ownedApartments={it.apartments}
                    otherEntrancesText={it.note}
                    entrance={section.entrance}
                    onSelectOwnerCard={onSelectOwnerCard}
                    onEdit={openEditModal}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Add / Edit Account Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingAccount ? `עריכת חשבון: ${editingAccount.name}` : 'הוספת חשבון דייר חדש'}
        description="הגדרת פרטי בעלים, שיוך דירות, וכתובות דוא״ל מורשות להתחברות"
        maxWidth="xl"
      >
        <form onSubmit={handleSave} className="space-y-6">
          {error && (
            <div className="p-4 bg-danger-50 border border-danger-200 text-danger-800 text-sm rounded-xl">
              {error}
            </div>
          )}

          {/* Account Name & ID */}
          <Input
            label="שם בעל החשבון / בני הזוג"
            placeholder="למשל: ישראל וישראלה ישראלי"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />

          {/* Apartment Selection */}
          <div className="space-y-2">
            <label className="text-base font-semibold text-sand-800 block">
              שיוך דירות לחשבון זה
            </label>
            <p className="text-xs text-sand-500 mb-2">
              סמנו את הדירות שבבעלות חשבון זה (ניתן לבחור מספר דירות עבור בעלים מרובה דירות):
            </p>
            <div className="max-h-56 overflow-y-auto p-2 bg-sand-50 rounded-xl border border-sand-200 space-y-3">
              {groupByEntrance(apartments).map((group) => (
              <div key={group.entrance} data-entrance-group={group.entrance}>
                <div className="text-xs font-bold text-brand-900 mb-1.5" role="heading" aria-level={4}>{entranceHeading(group.entrance)}</div>
                <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 gap-2">
              {group.apartments.map((apt) => {
                const isSelected = selectedApartmentIds.includes(apt.id);
                return (
                  <button
                    key={apt.id}
                    type="button"
                    onClick={() => toggleApartmentSelection(apt.id)}
                    className={`p-2 rounded-xl border text-sm font-bold flex flex-col items-center justify-center transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-brand-700 text-white border-brand-800 shadow-xs'
                        : 'bg-white text-sand-700 border-sand-300 hover:border-brand-400'
                    }`}
                  >
                    <span>דירה <AptLabel apt={apt} /></span>
                  </button>
                );
              })}
                </div>
              </div>
              ))}
            </div>
          </div>

          <AuthorizedUsersFields authorizedUsers={authorizedUsers} setAuthorizedUsers={setAuthorizedUsers} handleAddAuthUser={handleAddAuthUser} handleRemoveAuthUser={handleRemoveAuthUser} />

          {/* Phones */}
          <div className="space-y-2 pt-3 border-t border-sand-200">
            <label className="text-base font-semibold text-sand-800 block">
              מספרי טלפון ליצירת קשר
            </label>
            <div className="flex gap-2">
              <Input
                type="tel"
                placeholder="050-0000001"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                className="flex-1"
              />
              <Button
                type="button"
                variant="secondary"
                onClick={handleAddPhone}
              >
                הוסף טלפון
              </Button>
            </div>
            <div className="flex flex-wrap gap-2 mt-2">
              {phones.map((p) => (
                <span
                  key={p}
                  className="inline-flex items-center gap-1.5 px-3 py-1 bg-sand-100 text-sand-800 rounded-lg text-sm border border-sand-200"
                >
                  <Phone className="w-3.5 h-3.5 text-sand-500" />
                  <span className="font-mono dir-ltr">{p}</span>
                  <button
                    type="button"
                    onClick={() => handleRemovePhone(p)}
                    className="text-sand-500 hover:text-danger-600 cursor-pointer ml-1"
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          </div>

          {/* Phone type: decides WhatsApp or voice message, in addition to email (SPEC A9) */}
          <div className="space-y-2 pt-3 border-t border-sand-200">
            <label htmlFor="ownerPhoneType" className="text-base font-semibold text-sand-800 block">
              סוג טלפון
            </label>
            <select
              id="ownerPhoneType"
              data-testid="owner-form-phone-type"
              value={phoneType}
              onChange={(e) => setPhoneType(e.target.value as PhoneType)}
              className="w-full min-h-[48px] px-3.5 rounded-xl border border-sand-300 bg-white text-base focus:outline-none focus:ring-4 focus:ring-brand-100 focus:border-brand-600"
            >
              {PHONE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {PHONE_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
            <p className="text-xs text-sand-600">
              כל הודעה נשלחת במייל, ובנוסף לטלפון הראשון ברשימה: וואטסאפ לסמארטפון (מספר נייד), או הודעה קולית לטלפון כשר או
              קווי.
            </p>
          </div>

          {/* Form Actions */}
          <div className="pt-4 flex gap-3">
            <Button
              type="submit"
              variant="primary"
              size="lg"
              isLoading={isSaving}
              className="flex-1"
            >
              שמירת חשבון
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              onClick={() => setIsModalOpen(false)}
            >
              ביטול
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
