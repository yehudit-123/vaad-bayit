import type { Apartment, ApartmentMonthStatus } from '../../../types';
import type { XRayTimelineEvent } from '../../../domain/apartmentXRay';

/** Types of the apartment X-Ray API response (GET /api/admin/apartments/:id/x-ray). */

export interface XRaySummaryStatus {
  ownerAccountId: string;
  ownerName: string;
  ownerBalanceAgorot: number;
  ownerDebtAgorot: number;
  ownerCoveredUntilMonth: string | null;
  apartmentDebtAgorot: number;
  apartmentCoveredUntilMonth: string | null;
  currentMonthStatus: ApartmentMonthStatus['status'] | null;
  monthStatusesByYear: Record<string, ApartmentMonthStatus[]>;
  updatedAt: string | null;
}

export interface XRayApiResponse {
  success: boolean;
  apartment: Apartment;
  summaryStatus?: XRaySummaryStatus | null;
  timeline: XRayTimelineEvent[];
  totalTimelineEvents?: number;
  page?: number;
  pageSize?: number;
  hasMore?: boolean;
  stats: {
    totalChargedAgorot: number;
    totalPaidAgorot: number;
    totalRefundedAgorot: number;
    balanceAgorot: number;
    ownersCount: number;
    splitEventsCount: number;
    occupancyPeriodsCount: number;
    totalTimelineEvents: number;
    totalServiceCalls: number;
  };
}

export const SHORT_HEB_MONTHS = ['ינו', 'פבר', 'מרץ', 'אפר', 'מאי', 'יונ', 'יול', 'אוג', 'ספט', 'אוק', 'נוב', 'דצמ'];
