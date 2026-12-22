import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { ContactGap } from '../../../domain/notificationChannelPlan';
import { PHONE_TYPE_SHORT_LABELS } from '../../../domain/israeliPhone';
import { authApiFetch } from '../../../utils/apiClient';
import { plainHebrewError } from '../../../utils/errorMessages';

/**
 * Owners missing an email or a usable phone number (SPEC A9). An owner without email still
 * gets the phone channel; one without a phone gets email only.
 */
export const ContactGapsPanel: React.FC = () => {
  const [gaps, setGaps] = useState<ContactGap[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    authApiFetch<{ gaps: ContactGap[] }>('/api/admin/notifications/contact-gaps')
      .then((res) => {
        if (!cancelled) setGaps(res.gaps || []);
      })
      .catch((err) => {
        if (!cancelled) setError(plainHebrewError(err, 'לא ניתן היה לטעון את רשימת פרטי הקשר החסרים.'));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return <p className="text-sm text-danger-700 bg-danger-50 border border-danger-200 rounded-xl p-3">{error}</p>;
  }
  if (!gaps) return null;

  if (gaps.length === 0) {
    return (
      <div
        className="flex items-center gap-2 text-sm text-success-800 bg-success-50 border border-success-200 rounded-xl p-3"
        data-testid="contact-gaps-panel"
      >
        <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>לכל בעלי הדירות יש מייל ומספר טלפון תקין.</span>
      </div>
    );
  }

  return (
    <section className="bg-accent-50 border border-accent-200 rounded-2xl p-4 space-y-2" data-testid="contact-gaps-panel">
      <h2 className="flex items-center gap-2 text-sm font-bold text-accent-900">
        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>בעלי דירות שחסרים להם פרטי קשר ({gaps.length})</span>
      </h2>
      <p className="text-xs text-accent-900">
        בלי מייל ההודעות יישלחו לטלפון בלבד; בלי טלפון, במייל בלבד. אפשר להשלים את הפרטים בכרטיס הבעלים.
      </p>
      <ul className="divide-y divide-accent-200 text-sm">
        {gaps.map((g) => (
          <li key={g.ownerAccountId} className="py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-semibold text-sand-900">{g.ownerName}</span>
            {g.missingEmail && <span className="text-accent-900">חסרה כתובת מייל</span>}
            {g.missingPhone && <span className="text-accent-900">חסר מספר טלפון</span>}
            {g.invalidPhone && (
              <span className="text-accent-900">מספר הטלפון אינו מתאים ל{PHONE_TYPE_SHORT_LABELS[g.phoneType]}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};
