import { apartmentLabel, unitsLabel } from '../domain/apartmentLabel';
export type UserRole = 'ADMIN' | 'OWNER';

export type EntranceId = 'א' | 'ב' | 'ג';

export type CommunicationChannel = 'whatsapp' | 'voice' | 'email';

/**
 * Owner's phone type (SPEC A9): decides the phone channel that goes with the email.
 * smartphone -> WhatsApp; kosher_or_landline -> voice message (Hebrew text-to-speech).
 */
export type PhoneType = 'smartphone' | 'kosher_or_landline';

export interface AuthorizedUserData {
  email: string;
  role: UserRole;
  ownerAccountId?: string | null;
  fullName: string;
  phone?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface AdminProfile {
  id: string;
  email: string;
  fullName: string;
  phone?: string;
  totpEnabled: boolean;
  totpEnrolledAt?: any;
  createdAt?: any;
  updatedAt?: any;
}

export interface BuildingConfig {
  name: string;
  city: string;
  cityLat?: number;
  cityLon?: number;
  candleLightingMins?: number;
  entrances: EntranceId[];
  activeRateAgorot: number;
  effectiveRateFrom: string; // YYYY-MM
  historyStartMonth: string; // YYYY-MM (HISTORY_START_MONTH)
  bankName: string; // e.g. Mizrahi-Tefahot
  transparencyEnabled: boolean;
  quietHoursStart: string; // HH:mm
  quietHoursEnd: string; // HH:mm
  standingOrderAlertDays: number;
  transitionCutoffDay: number; // default 15
  updatedAt?: any;
}

export interface SplitUnit {
  id: string; // "unit-1", "unit-2"
  name: string; // display name, kept for older data; the label comes from apartmentLabel()
  letter?: 'a' | 'b'; // unit letter within the split apartment ("ב׳-a3")
  /** Legacy flag written before occupancy had one source. Never read: see src/domain/occupancy.ts. */
  currentOccupancyStatus?: OccupancyStatus;
}

export interface Apartment {
  id: string; // e.g. "apt-7" (internal, never changes)
  apartmentNumber: number; // internal number 1-21 (never changes; not shown to users)
  entrance: EntranceId;
  entranceNumber?: number; // number within the entrance, shown as "א׳-1" (src/domain/apartmentLabel.ts)
  floor: number;
  currentOwnerAccountId: string;
  ownerAccountId?: string; // alias
  isSplit: boolean;
  splitEffectiveMonth?: string | null; // YYYY-MM
  units?: SplitUnit[];
  /** Cache of this month's multiplier, written by the server. Never read: screens use src/domain/occupancy.ts. */
  currentMultiplier?: number;
  notes?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface OwnershipHistoryRecord {
  id: string;
  apartmentId: string;
  ownerAccountId: string;
  ownerName: string;
  startDate: any; // Timestamp or ISO string
  endDate?: any; // null if currently active
  transitionReason?: string;
  createdAdminEmail: string;
  createdAt?: any;
}

export type OccupancyStatus = 'OCCUPIED' | 'EMPTY';

export interface OccupancyHistoryRecord {
  id: string;
  apartmentId: string;
  unitId: string;
  unitName: string;
  status: OccupancyStatus;
  /** First month the status applies (YYYY-MM). Older records derive it from startDate (src/domain/occupancy.ts). */
  effectiveMonth?: string;
  startDate: string; // YYYY-MM-DD
  endDate?: string | null; // YYYY-MM-DD, legacy only
  transitionMonth?: string; // YYYY-MM
  transitionMonthRule?: 'HALF' | 'FULL' | null;
  notes?: string;
  reason?: string;
  createdAdminEmail: string;
  createdAt?: any;
  /** Set when a later change replaced this record (kept in the history, ignored for charges). */
  supersededAt?: string | null;
  supersededById?: string | null;
}

export interface OwnerAuthorizedContact {
  email: string;
  fullName: string;
  relationship: string;
}

export interface StandingOrderConfig {
  amountAgorot: number;
  dayOfMonth: number;
  active: boolean;
}

export interface OwnerAccount {
  id: string;
  name: string;
  apartmentIds: string[];
  isMultipleApartments: boolean;
  authorizedUsers: OwnerAuthorizedContact[];
  /** The first phone is the one notifications go to. */
  phones: string[];
  /** Phone type; older records have none (see resolveOwnerPhoneType). */
  phoneType?: PhoneType;
  /** @deprecated Read only as a fallback for phoneType on older records. */
  preferredChannel?: CommunicationChannel;
  /** @deprecated Read only as a fallback for phoneType on older records. */
  kosherPhone?: boolean;
  standingOrder?: StandingOrderConfig;
  sharedCreditBalanceAgorot: number;
  archived?: boolean;
  archivedAt?: string;
  createdAt?: any;
  updatedAt?: any;
}

export type MonthStatus =
  | 'PAID'
  | 'PREPAID'
  | 'PARTIAL'
  | 'DEBT'
  | 'EXPECTED'
  | 'NOT_RELEVANT'
  | 'OPEN' // "פתוח לתשלום": unpaid, 2-12 months ahead (not debt; may be prepaid)
  | 'CLOSED'; // "סגור לתשלום": unpaid, 13+ months ahead (cannot be paid)

export interface AuditLogEntry {
  id: string;
  adminEmail: string;
  adminUid: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  beforeValue?: any;
  afterValue?: any;
  timestamp: any;
  /** 'OWNER' when an owner did it in the portal (e.g. issued a debt-status document); admin otherwise. */
  actorRole?: 'ADMIN' | 'OWNER';
}

// Stage 2: Ledger and Financial Models
export type LedgerEntryType =
  | 'MONTHLY_CHARGE'
  | 'SPECIAL_CHARGE'
  | 'PAYMENT'
  | 'PAYMENT_CANCELLATION'
  | 'REFUND'
  | 'CHARGE_ADJUSTMENT';

export type PaymentMethod = 'BANK_TRANSFER' | 'STANDING_ORDER' | 'CREDIT_CARD';

export type PaymentStatus = 'CONFIRMED' | 'EXPECTED' | 'CANCELLED';

export interface LedgerEntry {
  id: string;
  type: LedgerEntryType;
  apartmentId: string;
  ownerAccountId: string;
  effectiveMonth: string; // YYYY-MM
  amountAgorot: number; // integer agorot, strictly non-zero
  paymentStatus?: PaymentStatus; // for PAYMENT: 'CONFIRMED' | 'EXPECTED' | 'CANCELLED'
  status?: PaymentStatus; // alias
  paymentMethod?: PaymentMethod;
  paymentReference?: string;
  reference?: string; // alias
  date?: string; // YYYY-MM-DD alias
  cancellationReason?: string;
  originalEntryId?: string; // for PAYMENT_CANCELLATION, REFUND or CHARGE_ADJUSTMENT
  specialChargeId?: string; // for SPECIAL_CHARGE (older entries: id `sc-{chargeId}-{apartmentId}`)
  source?: 'CARD'; // PAYMENT confirmed by a card provider webhook (Stage 10); the bank deposit comes later in a batch
  // Card payment amounts: amountAgorot (and netAgorot) is the NET the committee counts; the payer paid grossAgorot.
  cardPayment?: { intentId: string; provider: string; providerTransactionId: string; netAgorot: number; feeAgorot: number; grossAgorot: number };
  description?: string;
  createdAt: any;
  createdByAdmin?: string;
  updatedAt?: any;
  cancelledAt?: string;
  cancelledBy?: string;
  confirmedAt?: string;
  confirmedByAdmin?: string;
  receiptId?: string;
  receiptNumber?: string;
  receiptStatus?: 'VALID' | 'CANCELLED';
}

export interface RateRecord {
  id: string;
  effectiveMonth: string; // YYYY-MM
  amountAgorot: number; // Base rate in agorot
  reason: string;
  approvedByAdmin: string;
  createdAt: any;
}

export interface SpecialCharge {
  id: string;
  name: string;
  effectiveMonth: string; // YYYY-MM
  amountAgorotPerApartment: number;
  reason: string;
  approvedByAdmin: string;
  createdAt: any;
}

export interface BuildingExpense {
  id: string;
  month: string; // YYYY-MM
  date?: string; // YYYY-MM-DD
  amountAgorot: number;
  category: string;
  description: string;
  supplierName?: string;
  paymentMethod?: string;
  paymentReference?: string;
  invoiceUrl?: string;
  invoiceStoragePath?: string;
  invoiceFileName?: string;
  isRecurring?: boolean;
  recurringExpenseId?: string;
  recordedFromBankImport?: boolean;
  relatedApartmentId?: string;
  relatedOwnerAccountId?: string;
  relatedRefundEntryId?: string;
  createdAt: any;
  updatedAt?: any;
  createdByAdmin?: string;
}

export interface RecurringExpense {
  id: string;
  title: string;
  category: string;
  expectedAmountAgorot: number;
  expectedDayOfMonth: number;
  supplierName?: string;
  active: boolean;
  createdAt?: any;
  updatedAt?: any;
}

export type RecurringMatchStatus = 'FOUND_IN_BANK' | 'MANUAL_ONLY' | 'MISSING_ALERT' | 'UPCOMING';

export interface RecurringExpenseAlert {
  recurring: RecurringExpense;
  month: string; // YYYY-MM
  status: RecurringMatchStatus;
  matchedExpenseId?: string;
  actualAmountAgorot?: number;
  actualDate?: string;
  varianceAgorot?: number;
}

export interface DashboardLiveSummary {
  currentMonth: string;
  expenses: BuildingExpense[];
  recurringExpenses: RecurringExpense[];
  recurringAlerts: RecurringExpenseAlert[];
  serviceCalls: {
    newCount: number;
    inProgressCount: number;
    totalOpen: number;
    latestOpen: Array<{
      id: string;
      description: string;
      entrance: EntranceId;
      location: string;
      status: ServiceCallStatus;
      createdAt: string;
    }>;
  };
  bankImport: {
    hasDraft: boolean;
    draftUnmatchedCount: number;
    draftTotalRows: number;
    draftUpdatedAt: string | null;
    latestImport: {
      id: string;
      dateRangeStart: string;
      dateRangeEnd: string;
      closingBalanceAgorot: number | null;
      createdAt: string;
    } | null;
    importedThisMonth: boolean;
  };
  unconfirmedStandingOrders: {
    count: number;
    overdueCount: number;
    alertDays: number;
    totalAgorot: number;
  };
}

export type DocumentFolder = 'invoices' | 'insurance' | 'protocols' | 'other';

export interface BuildingDocument {
  id: string;
  title: string;
  folder: DocumentFolder;
  date: string;
  fileUrl: string;
  fileStoragePath?: string;
  fileName: string;
  fileSize?: number;
  mimeType?: string;
  notes?: string;
  isExpenseInvoice?: boolean;
  relatedExpenseId?: string;
  sharedWithOwners?: boolean;
  uploadedByAdmin?: string;
  createdAt: any;
  updatedAt?: any;
}

export interface ServiceCallStatusHistory {
  status: ServiceCallStatus;
  previousStatus?: ServiceCallStatus;
  changedAt: string;
  changedBy: string;
  notes?: string;
}

export interface NotificationQueueItem {
  id: string;
  type:
    | 'coverage-shortened'
    | 'rate-changed'
    | 'special-charge-added'
    | 'occupancy-changed'
    | 'standing-order-unconfirmed'
    | 'payment-cancelled'
    | 'service-call-updated'
    | 'receipt-issued'
    | 'monthly-report';
  ownerAccountId: string;
  apartmentId?: string;
  recipients?: Array<{
    email: string;
    ownerAccountId?: string;
    role: 'OPENER' | 'ME_TOO';
  }>;
  payload: Record<string, any>;
  status: 'PENDING' | 'PROCESSED';
  createdAt: any;
}

export interface SplitUnitMonthBreakdown {
  unitId: string;
  unitLabel: string; // unit letter 'a' | 'b' (older summaries: 'א' | 'ב')
  unitName: string; // e.g. '9א', '9ב'
  occupancyStatus: OccupancyStatus;
  chargeAgorot: number;
  isTransitionHalf?: boolean;
  striped: boolean;
}

export interface ApartmentMonthStatus {
  apartmentId: string;
  apartmentNumber: number;
  month: string; // YYYY-MM
  status: MonthStatus;
  requiredAmountAgorot: number;
  allocatedAmountAgorot: number;
  remainingDebtAgorot: number;
  multiplier: number;
  baseRateAgorot: number;
  specialChargesAgorot: number;
  adjustmentsAgorot: number;
  isOutsideOwnership: boolean;
  hasExpectedPayment: boolean;
  isSplit?: boolean;
  unitBreakdown?: SplitUnitMonthBreakdown[];
}

export interface AllocationResult {
  ownerAccountId: string;
  totalBalanceAgorot: number; // positive = credit pool remaining, negative = net unpaid obligations
  unallocatedCreditAgorot: number;
  totalDebtAgorot: number; // Real arrears ("בפיגור") only
  pendingStandingOrderDebtAgorot: number; // Months covered only by EXPECTED standing order ("ממתין להוראת קבע")
  /** Unpaid amount of the OPEN months (2-12 months ahead): the most that can still be prepaid. */
  openForPaymentAgorot: number;
  /** Credit beyond the open window (allocated to CLOSED months or unallocated): prepaid past 12 months. */
  beyondOpenWindowCreditAgorot: number;
  coveredUntilMonth: string | null;
  apartmentStatuses: Record<string, ApartmentMonthStatus[]>; // apartmentId -> months array
  notificationEvents: Array<{
    type: 'coverage-shortened' | 'rate-changed' | 'special-charge-added';
    ownerAccountId: string;
    apartmentId?: string;
    details: Record<string, any>;
  }>;
}

// Stage 4: Service Calls & Announcements Models
export type ServiceCallStatus = 'NEW' | 'IN_PROGRESS' | 'DONE';

export interface ServiceCall {
  id: string;
  title?: string;
  description: string;
  entrance: EntranceId;
  location: string;
  photoUrl?: string;
  openedByEmail: string;
  openedByName: string;
  ownerAccountId: string;
  apartmentNumber?: number;
  apartmentLabel?: string;
  status: ServiceCallStatus;
  statusHistory?: ServiceCallStatusHistory[];
  meTooCount: number;
  meTooUserIds: string[]; // emails of residents who confirmed this issue
  internalNotes?: string;
  photoStoragePath?: string;
  createdAt: any;
  updatedAt?: any;
}

export interface Announcement {
  id: string;
  title: string;
  content: string;
  priority: 'NORMAL' | 'URGENT';
  pinned: boolean;
  authorName: string;
  publishedAt: any;
  createdAt?: any;
}

export interface TransparencyReportSummary {
  enabled: boolean;
  incomeThisMonthAgorot: number;
  expensesThisMonthAgorot: number;
  totalReserveAgorot: number;
  committeeBalanceAgorot?: number; // alias
  totalDebtAgorot: number; // Real arrears ("בפיגור") only
  pendingStandingOrderDebtAgorot?: number; // "ממתין להוראת קבע"
  apartmentsWithDebtCount?: number;
  pendingStandingOrderApartmentsCount?: number;
  recentReceiptsCount: number;
}

export * from './summaries';
export * from './verifiedDocuments';
export * from './notifications';




