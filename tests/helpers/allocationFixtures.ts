/** Shared fixtures of the allocation tests (tests/allocation*.test.ts). */
import type { Apartment, OwnerAccount, RateRecord } from '../../src/types/index';

// Common test fixture data
export const baseRateRecord: RateRecord = {
  id: 'rate-1',
  effectiveMonth: '2020-01',
  amountAgorot: 14000, // ₪140.00
  reason: 'Base rate',
  approvedByAdmin: 'admin@example.com',
  createdAt: new Date()
};

export const standardApt: Apartment = {
  id: 'apt-1',
  apartmentNumber: 1,
  entrance: 'א',
  floor: 1,
  currentOwnerAccountId: 'owner-1',
  isSplit: false,
  currentMultiplier: 1
};

export const defaultOwner: OwnerAccount = {
  id: 'owner-1',
  name: 'ישראל ישראלי',
  apartmentIds: ['apt-1'],
  isMultipleApartments: false,
  authorizedUsers: [{ email: 'israel@example.com', fullName: 'ישראל ישראלי', relationship: 'בעלים' }],
  phones: ['050-0000001'],
  preferredChannel: 'whatsapp',
  kosherPhone: false,
  sharedCreditBalanceAgorot: 0
};
