import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Check,
  CreditCard,
  Building,
  GitFork,
  ArrowRight,
  Wrench,
  Bell,
  FileText,
  Eye,
  ChevronDown,
  Info
} from 'lucide-react';
import { apartmentLabel } from '../../domain/apartmentLabel';
import { apartmentMultiplierForMonth, apartmentUnitsInMonth, occupancyStatusLabel } from '../../domain/occupancy';
import { calculateBaseMonthlyCharge, getEffectiveRate } from '../../domain/allocation';
import { israelMonthOf } from '../../domain/paymentWindow';
import { AptLabel } from '../common/AptLabel';
import { OwnerAccount, Apartment, AllocationResult, Announcement, RateRecord, OccupancyHistoryRecord } from '../../types';
import { formatAgorot } from '../../utils/money';
import { formatCoveredUntilDual } from '../../utils/date';
import { Card } from '../common/Card';
import { Button } from '../common/Button';
import { BuildingNameText } from '../common/BuildingNameText';

interface OwnerHomeScreenProps {
  ownerAccount: OwnerAccount;
  apartments: Apartment[];
  allocation: AllocationResult | null;
  latestAnnouncement?: Announcement | null;
  transparencyEnabled?: boolean;
  onNavigateTab: (tab: 'home' | 'payments' | 'service_calls' | 'announcements' | 'profile' | 'transparency') => void;
  /** Online card payment is active (server setting); otherwise the Pay button stays disabled. */
  onlinePaymentEnabled?: boolean;
  onPay?: () => void;
  /** Rates and occupancy records: the monthly charge comes from the shared function (src/domain/occupancy.ts). */
  rates?: RateRecord[];
  occupancyRecords?: OccupancyHistoryRecord[];
  /** Wide screens only (1024px+): "איך משלמים" and the latest payments in the side column. */
  howToPay?: React.ReactNode;
  recentPayments?: React.ReactNode;
  /** The debt-status document card: below everything on a phone, in the side column when wide. */
  debtDocument?: React.ReactNode;
}

export const OwnerHomeScreen: React.FC<OwnerHomeScreenProps> = ({
  ownerAccount,
  apartments,
  allocation,
  latestAnnouncement,
  transparencyEnabled = true,
  onNavigateTab,
  onlinePaymentEnabled = false,
  onPay,
  rates = [],
  occupancyRecords = [],
  howToPay,
  recentPayments,
  debtDocument
}) => {
  const [selectedAptId, setSelectedAptId] = useState<string>('all');

  const totalBalanceAgorot = allocation ? allocation.totalBalanceAgorot : (ownerAccount.sharedCreditBalanceAgorot || 0);
  const isDebt = totalBalanceAgorot < 0;
  const isCredit = totalBalanceAgorot > 0;
  const isZero = totalBalanceAgorot === 0;

  const absBalance = Math.abs(totalBalanceAgorot);
  const coveredUntil = allocation?.coveredUntilMonth ? formatCoveredUntilDual(allocation.coveredUntilMonth) : null;

  // This month's charge per apartment: rate x multiplier, both from the shared functions.
  const month = israelMonthOf();
  const monthRate = getEffectiveRate(rates, month);
  const multOf = (apt: Apartment) => apartmentMultiplierForMonth(apt, month, occupancyRecords);
  const chargeOf = (apt: Apartment) => calculateBaseMonthlyCharge(monthRate, multOf(apt));
  const totalBaseRateAgorot = apartments.reduce((sum, apt) => sum + chargeOf(apt), 0);

  const displayedApartments = selectedAptId === 'all'
    ? apartments
    : apartments.filter((a) => a.id === selectedAptId);

  return (
    /* Phone and tablet: one column, exactly the order below (the two column wrappers are
       `display: contents`, `order` keeps the original sequence). From 1024px: a main column
       (balance, apartments, latest announcement) and a side column (actions, how to pay, latest
       payments, debt-status document). */
    <div
      className={`flex flex-col gap-6 max-w-4xl mx-auto ${debtDocument ? '' : 'pb-12'} lg:max-w-none lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:items-start lg:pb-12`}
      dir="rtl"
    >
      <div className="contents lg:flex lg:flex-col lg:gap-6 lg:min-w-0">
      {/* 1. Large Balance Hero Card (Elderly Friendly / Mobile-First) */}
      <div
        data-testid="owner-balance-hero"
        className={`order-1 lg:order-none relative overflow-hidden rounded-3xl p-6 sm:p-8 text-white shadow-lg transition-all ${
          isDebt
            ? 'bg-gradient-to-br from-danger-700 via-danger-800 to-danger-950 border-2 border-danger-400/30'
            : isCredit
            ? 'bg-gradient-to-br from-brand-700 via-brand-800 to-success-950 border-2 border-brand-400/30'
            : 'bg-gradient-to-br from-brand-800 via-brand-900 to-brand-950 border-2 border-sand-600/30'
        }`}
      >
        {/* Decorative Arched Window watermark */}
        <div className="absolute top-0 left-0 w-48 h-48 bg-white/5 rounded-br-[100px] pointer-events-none" />

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs sm:text-sm font-bold bg-white/15 backdrop-blur-xs">
              {isDebt ? (
                <>
                  <AlertTriangle className="w-4 h-4 text-warning-300" />
                  <span>לתשומת לבך: קיימת יתרת חוב לתשלום</span>
                </>
              ) : isCredit ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-brand-200" />
                  <span>יתרת זכות לטובתך בחשבון הוועד</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4 text-brand-300" />
                  <span>החשבון מאוזן לחלוטין – אין חובות</span>
                </>
              )}
            </div>

            {/* Prominent Balance Amount */}
            <div className="space-y-1">
              <div className="text-xs sm:text-sm text-sand-200 font-medium">
                {isDebt ? 'סכום החוב הכולל' : isCredit ? 'יתרת הזכות שנצברה' : 'מצב החשבון'}
              </div>
              <div className="text-4xl sm:text-5xl lg:text-6xl font-black tabular-nums tracking-tight">
                {formatAgorot(absBalance)}
              </div>
            </div>

            {/* Covered-Until Month (Dual Gregorian + Hebrew) */}
            <div className="pt-1 text-sm sm:text-base text-sand-100 flex flex-wrap items-center gap-2">
              <span className="font-semibold">תשלומים מכוסים עד:</span>
              {coveredUntil ? (
                <span className="bg-white/20 px-3 py-1 rounded-xl font-bold text-white shadow-xs">
                  {coveredUntil.gregorian} <span className="text-accent-200">({coveredUntil.hebrew})</span>
                </span>
              ) : (
                <span className="text-sand-300">טרם נקלטו תשלומים המכסים חודשים עתידיים</span>
              )}
            </div>
          </div>

          {/* Pay Button: disabled while online payment is off (admin setting, checked on the server) */}
          <div className="shrink-0 flex flex-col items-center md:items-end gap-2 w-full md:w-auto">
            {onlinePaymentEnabled && onPay ? (
              <button
                type="button"
                onClick={onPay}
                className="w-full sm:w-auto min-h-[50px] px-8 rounded-full bg-white text-brand-900 border border-white flex items-center justify-center gap-2 font-bold text-base shadow-sm hover:bg-brand-50"
              >
                <CreditCard className="w-5 h-5" />
                <span>תשלום מקוון</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled
                  title="התשלום המקוון אינו פעיל כרגע"
                  className="w-full sm:w-auto min-h-[50px] px-8 rounded-full bg-white/20 text-white/70 border border-white/30 cursor-not-allowed flex items-center justify-center gap-2 font-bold text-base shadow-inner opacity-80"
                >
                  <CreditCard className="w-5 h-5 text-sand-300" />
                  <span>תשלום מקוון</span>
                </button>
                <span className="text-xs text-sand-300 text-center md:text-left max-w-[220px]">
                  התשלום המקוון אינו פעיל כרגע
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 2. Multi-Apartment Selector & Overview */}
      <div className="order-2 lg:order-none bg-white rounded-3xl p-6 sm:p-7 border border-sand-200/80 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-black text-sand-900 flex items-center gap-2">
              <Building className="w-5 h-5 text-brand-700" />
              <span>{apartments.length > 1 ? 'הדירות שלי בבניין' : 'הדירה שלי בבניין'}</span>
            </h2>
            <p className="text-sm text-sand-500">
              <BuildingNameText /> • {apartments.length} {apartments.length > 1 ? 'דירות בבעלותך' : 'דירה בבעלותך'}
            </p>
          </div>

          {apartments.length > 1 && (
            <div className="flex items-center gap-2 bg-sand-100 p-1 rounded-2xl border border-sand-200 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setSelectedAptId('all')}
                className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                  selectedAptId === 'all'
                    ? 'bg-brand-700 text-white shadow-xs'
                    : 'text-sand-600 hover:text-sand-900'
                }`}
              >
                תצוגה מרוכזת (כל הדירות)
              </button>
              {apartments.map((apt) => (
                <button
                  key={apt.id}
                  type="button"
                  onClick={() => setSelectedAptId(apt.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                    selectedAptId === apt.id
                      ? 'bg-brand-700 text-white shadow-xs'
                      : 'text-sand-600 hover:text-sand-900'
                  }`}
                >
                  דירה <AptLabel apt={apt} />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Multi-Apartment Combined Summary Bar */}
        {apartments.length > 1 && selectedAptId === 'all' && (
          <div className="p-4 bg-brand-50/70 border border-brand-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-brand-700 text-white flex items-center justify-center font-bold text-lg shrink-0">
                {apartments.length}
              </div>
              <div>
                <div className="text-sm font-bold text-brand-950">
                  חיוב חודשי משולב עבור {apartments.length} דירות:
                </div>
                <div className="text-xs text-brand-800">
                  {apartments.map((a) => `דירה ${apartmentLabel(a)} (x${multOf(a)})`).join(' + ')}
                </div>
              </div>
            </div>
            <div className="text-left tabular-nums font-black text-2xl text-brand-900">
              {formatAgorot(totalBaseRateAgorot)} <span className="text-xs font-normal text-brand-700">/ חודש</span>
            </div>
          </div>
        )}

        {/* Apartment Cards Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          {displayedApartments.map((apt) => (
            <div
              key={apt.id}
              className="bg-sand-50/70 border border-sand-200 rounded-2xl p-5 space-y-3 hover:border-brand-300 transition-all"
            >
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="min-w-12 h-12 px-2 bg-brand-700 text-white rounded-2xl flex items-center justify-center text-base font-black shadow-md shadow-brand-700/15">
                    <AptLabel apt={apt} />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-sand-900">
                      דירה <AptLabel apt={apt} />
                    </h3>
                    <p className="text-xs text-sand-500">
                      קומה {apt.floor}
                    </p>
                  </div>
                </div>

                <div className="text-left">
                  <div className="text-xs text-sand-500">חיוב חודשי</div>
                  <div className="text-base font-black tabular-nums text-sand-800">
                    {formatAgorot(chargeOf(apt))}
                  </div>
                </div>
              </div>

              {/* Split Apartment Details */}
              {apt.isSplit && (
                <div className="p-3 bg-brand-50/80 border border-brand-200/80 rounded-xl text-xs space-y-1.5">
                  <div className="font-bold text-brand-900 flex items-center gap-1.5">
                    <GitFork className="w-4 h-4 text-brand-700" />
                    <span>דירה מפוצלת (מכפיל x{multOf(apt)})</span>
                  </div>
                  <div className="text-sand-700 leading-relaxed" data-owner-units={apt.id}>
                    {apartmentUnitsInMonth(apt, month, occupancyRecords).map((u, i) => (
                      <span key={u.unitId} data-unit-status={u.status}>
                        {i > 0 ? ' · ' : ''}יחידה <AptLabel apt={apt} unit={u.letter} chip={false} />: {occupancyStatusLabel(u.status)}
                      </span>
                    ))}
                    <span className="block">החיוב נגזר מתפוסת היחידות: שתיהן מאוכלסות x2, יחידה ריקה x1.</span>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* 4. Latest Announcement Highlight (main column when wide) */}
      {latestAnnouncement && (
        <LatestAnnouncement announcement={latestAnnouncement} onShowAll={() => onNavigateTab('announcements')} />
      )}
      </div>

      <aside className="contents lg:flex lg:flex-col lg:gap-6 lg:min-w-0" data-testid="owner-home-side">
      {/* 3. Quick Action Buttons */}
      <div className="order-3 lg:order-none grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => onNavigateTab('payments')}
          className="p-4 bg-white border border-sand-200 rounded-2xl shadow-xs hover:border-brand-500 hover:shadow-md transition-all flex flex-col items-center text-center gap-2 cursor-pointer group"
        >
          <div className="w-11 h-11 rounded-xl bg-brand-50 text-brand-700 flex items-center justify-center group-hover:bg-brand-700 group-hover:text-white transition-all">
            <CreditCard className="w-5 h-5" />
          </div>
          <span className="font-bold text-sm text-sand-800">טבלת תשלומים</span>
          <span className="text-xs text-sand-500">לוח חודשי מפורט</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('service_calls')}
          className="p-4 bg-white border border-sand-200 rounded-2xl shadow-xs hover:border-brand-500 hover:shadow-md transition-all flex flex-col items-center text-center gap-2 cursor-pointer group"
        >
          <div className="w-11 h-11 rounded-xl bg-accent-50 text-accent-700 flex items-center justify-center group-hover:bg-accent-600 group-hover:text-white transition-all">
            <Wrench className="w-5 h-5" />
          </div>
          <span className="font-bold text-sm text-sand-800">קריאות שירות</span>
          <span className="text-xs text-sand-500">דיווח תקלה ומעקב</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('announcements')}
          className="p-4 bg-white border border-sand-200 rounded-2xl shadow-xs hover:border-brand-500 hover:shadow-md transition-all flex flex-col items-center text-center gap-2 cursor-pointer group"
        >
          <div className="w-11 h-11 rounded-xl bg-brand-50 text-brand-700 flex items-center justify-center group-hover:bg-brand-600 group-hover:text-white transition-all">
            <Bell className="w-5 h-5" />
          </div>
          <span className="font-bold text-sm text-sand-800">הודעות הוועד</span>
          <span className="text-xs text-sand-500">עדכונים שוטפים</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab(transparencyEnabled ? 'transparency' : 'profile')}
          className="p-4 bg-white border border-sand-200 rounded-2xl shadow-xs hover:border-brand-500 hover:shadow-md transition-all flex flex-col items-center text-center gap-2 cursor-pointer group"
        >
          <div className="w-11 h-11 rounded-xl bg-success-50 text-success-700 flex items-center justify-center group-hover:bg-success-600 group-hover:text-white transition-all">
            <FileText className="w-5 h-5" />
          </div>
          <span className="font-bold text-sm text-sand-800">
            {transparencyEnabled ? 'אזור שקיפות' : 'פרופיל אישי'}
          </span>
          <span className="text-xs text-sand-500">
            {transparencyEnabled ? 'דוח כספי וקבלות' : 'עדכון פרטים'}
          </span>
        </button>
      </div>

      {howToPay && <div className="hidden lg:block" data-testid="owner-home-how-to-pay">{howToPay}</div>}
      {recentPayments && <div className="hidden lg:block">{recentPayments}</div>}
      {debtDocument && <div className="order-5 mt-6 lg:order-none lg:mt-0">{debtDocument}</div>}
      </aside>
    </div>
  );
};

/** The latest committee announcement on the owner home screen. */
const LatestAnnouncement: React.FC<{ announcement: Announcement; onShowAll: () => void }> = ({ announcement, onShowAll }) => (
  <div className="order-4 lg:order-none bg-white rounded-3xl p-6 border border-sand-200 shadow-xs space-y-3">
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2">
        <span className="w-2.5 h-2.5 rounded-full bg-brand-500 animate-pulse" />
        <h3 className="font-bold text-base text-sand-900">הודעה אחרונה מוועד הבית</h3>
        {announcement.pinned && (
          <span className="text-[12px] font-bold bg-accent-100 text-accent-900 px-2.5 py-0.5 rounded-full">
            הודעה נעוצה
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={onShowAll}
        className="text-xs font-bold text-brand-700 hover:text-brand-800 flex items-center gap-1 cursor-pointer"
      >
        <span>לכל ההודעות</span>
        <ArrowRight className="w-3.5 h-3.5 rotate-180" />
      </button>
    </div>

    <div className="p-4 bg-sand-50 rounded-2xl border border-sand-200/80 space-y-2">
      <h4 className="font-bold text-sand-900 text-base">{announcement.title}</h4>
      <p className="text-sm text-sand-600 leading-relaxed whitespace-pre-line line-clamp-3">
        {announcement.content}
      </p>
    </div>
  </div>
);
