import React from 'react';
import { Edit, Mail, MessageSquare, PhoneCall, Building } from 'lucide-react';
import type { Apartment, OwnerAccount } from '../../../types';
import { Button } from '../../common/Button';
import { AptLabel } from '../../common/AptLabel';
import { apartmentLabel } from '../../../domain/apartmentLabel';
import { PHONE_TYPE_LABELS, resolveOwnerPhoneType } from '../../../domain/israeliPhone';
import { entranceStyle } from '../../../theme/entranceColors';

/**
 * One owner account card in the owners screen (בעלי דירות). Shown inside an entrance section;
 * `ownedApartments` are all the account's apartments (sorted), the first one in this entrance first.
 */
export const OwnerAccountCard: React.FC<{
  acc: OwnerAccount;
  ownedApartments: Apartment[];
  /** "גם בכניסה ב׳" when the owner also has apartments in other entrances. */
  otherEntrancesText?: string;
  /** The entrance section the card is shown in (side stripe in the entrance colour). */
  entrance?: string | null;
  onSelectOwnerCard?: (ownerId: string) => void;
  onEdit: (acc: OwnerAccount) => void;
}> = ({ acc, ownedApartments, otherEntrancesText, entrance, onSelectOwnerCard, onEdit }) => (
      <div
        data-owner-first-apartment={ownedApartments[0] ? apartmentLabel(ownedApartments[0]) : ''}
        data-owner-card={acc.id}
        className={`bg-white rounded-2xl border border-sand-200 p-5 shadow-xs hover:border-sand-300 transition-all flex flex-col justify-between ${entranceStyle(entrance)?.stripe ?? ''}`}
      >
        <div className="space-y-4">
          {/* Header */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-lg font-bold text-sand-900">{acc.name}</h3>
              {otherEntrancesText && (
                <p className="text-xs font-semibold text-accent-800 mt-0.5" data-owner-other-entrances="">
                  {otherEntrancesText}
                </p>
              )}
            </div>
            {acc.isMultipleApartments ? (
              <span className="text-xs font-bold text-brand-700 bg-brand-50 px-2.5 py-1 rounded-lg border border-brand-200">
                ריבוי דירות ({acc.apartmentIds.length})
              </span>
            ) : (
              <span className="text-xs font-semibold text-brand-700 bg-brand-50 px-2.5 py-1 rounded-lg border border-brand-200">
                דירה אחת
              </span>
            )}
          </div>

          {/* Apartments Chips */}
          <div className="space-y-1">
            <div className="text-xs font-medium text-sand-500">דירות בבעלות:</div>
            <div className="flex flex-wrap gap-1.5">
              {ownedApartments.length === 0 ? (
                <span className="text-xs text-sand-500 italic">אין דירות משויכות</span>
              ) : (
                ownedApartments.map((apt) => (
                  <span
                    key={apt.id}
                    className="inline-flex items-center gap-1 text-xs font-bold bg-sand-100 text-sand-800 px-2.5 py-1 rounded-lg border border-sand-200"
                  >
                    <Building className="w-3.5 h-3.5 text-brand-700" />
                    <span>דירה <AptLabel apt={apt} /></span>
                  </span>
                ))
              )}
            </div>
          </div>

          {/* Authorized Users / Sign-in Emails */}
          <div className="space-y-1 pt-2 border-t border-sand-100">
            <div className="text-xs font-medium text-sand-500">
              משתמשים מורשים להתחברות ({acc.authorizedUsers?.length || 0}):
            </div>
            <div className="space-y-1">
              {acc.authorizedUsers?.map((u, i) => (
                <div key={i} className="flex flex-wrap items-center gap-x-1.5 text-xs text-sand-700 min-w-0">
                  <Mail className="w-3.5 h-3.5 text-sand-500 shrink-0" />
                  <span className="text-sand-900 min-w-0 break-all" dir="ltr">{u.email}</span>
                  {u.fullName && <span className="text-sand-500">({u.fullName})</span>}
                </div>
              ))}
            </div>
          </div>

          {/* Preferences */}
          <div className="flex flex-wrap gap-2 text-xs pt-2">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sand-50 text-sand-600 border border-sand-200">
              <Mail className="w-3 h-3 text-brand-600" />
              <span>מייל +</span>
              {resolveOwnerPhoneType(acc) === 'smartphone' ? (
                <MessageSquare className="w-3 h-3 text-success-600" />
              ) : (
                <PhoneCall className="w-3 h-3 text-brand-600" />
              )}
              <span>{PHONE_TYPE_LABELS[resolveOwnerPhoneType(acc)]}</span>
            </span>
          </div>
        </div>

        {/* Actions Footer */}
        <div className="mt-5 pt-3 border-t border-sand-100 flex flex-wrap items-center justify-between gap-2">
          {onSelectOwnerCard && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onSelectOwnerCard(acc.id)}
              className="text-xs"
            >
              כרטיס בעלים
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onEdit(acc)}
            icon={<Edit className="w-4 h-4" />}
            className="flex-1 text-xs"
          >
            עריכה
          </Button>
        </div>
      </div>
);
