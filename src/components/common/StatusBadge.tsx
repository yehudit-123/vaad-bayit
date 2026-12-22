import React from 'react';
import { Check, CheckCircle2, Clock, AlertTriangle, AlertCircle, Minus, ShieldCheck, UserCheck, Lock, CalendarPlus } from 'lucide-react';
import { MonthStatus } from '../../types';
import { STATUS_STYLES } from '../../theme/statusStyles';

export interface StatusBadgeProps {
  status: MonthStatus | 'ADMIN' | 'OWNER' | 'ACTIVE' | 'ARCHIVED';
  labelOverride?: string;
  size?: 'sm' | 'md' | 'lg';
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  status,
  labelOverride,
  size = 'md'
}) => {
  let colorClasses = '';
  let icon: React.ReactNode = null;
  let text = labelOverride || '';

  switch (status) {
    case 'PAID':
      colorClasses = STATUS_STYLES.PAID.chip;
      icon = <Check className="w-4 h-4 shrink-0" aria-hidden="true" />;
      if (!text) text = 'שולם';
      break;

    case 'PREPAID':
      colorClasses = STATUS_STYLES.PREPAID.chip;
      icon = <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />;
      if (!text) text = 'שולם מראש';
      break;

    case 'PARTIAL':
      colorClasses = STATUS_STYLES.PARTIAL.chip;
      icon = <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />;
      if (!text) text = 'חלקי';
      break;

    case 'DEBT':
      colorClasses = STATUS_STYLES.DEBT.chip;
      icon = <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />;
      if (!text) text = 'חוב';
      break;

    case 'EXPECTED':
      colorClasses = STATUS_STYLES.EXPECTED.chip;
      icon = <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />;
      if (!text) text = 'הוראת קבע צפויה';
      break;

    case 'OPEN':
      colorClasses = STATUS_STYLES.OPEN.chip;
      icon = <CalendarPlus className="w-4 h-4 shrink-0" aria-hidden="true" />;
      if (!text) text = 'פתוח לתשלום';
      break;

    case 'CLOSED':
      colorClasses = STATUS_STYLES.CLOSED.chip;
      icon = <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />;
      if (!text) text = 'סגור לתשלום';
      break;

    case 'NOT_RELEVANT':
      colorClasses = STATUS_STYLES.NOT_RELEVANT.chip;
      icon = <Minus className="w-4 h-4 shrink-0" aria-hidden="true" />;
      if (!text) text = 'טרם בעלות';
      break;

    case 'ADMIN':
      colorClasses = 'bg-brand-700 text-white border-brand-800';
      icon = <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />;
      if (!text) text = 'ניהול ועד';
      break;

    case 'OWNER':
      colorClasses = 'bg-brand-100 text-brand-900 border-brand-300';
      icon = <UserCheck className="w-4 h-4 shrink-0" aria-hidden="true" />;
      if (!text) text = 'בעל דירה';
      break;

    case 'ACTIVE':
      colorClasses = 'bg-success-50 text-success-800 border-success-200';
      icon = <Check className="w-4 h-4 shrink-0" aria-hidden="true" />;
      if (!text) text = 'פעיל';
      break;

    case 'ARCHIVED':
      colorClasses = 'bg-sand-100 text-sand-500 border-sand-300';
      icon = <Minus className="w-4 h-4 shrink-0" aria-hidden="true" />;
      if (!text) text = 'בארכיון';
      break;

    default:
      colorClasses = 'bg-sand-100 text-sand-700 border-sand-300';
      icon = <Minus className="w-4 h-4 shrink-0" aria-hidden="true" />;
      if (!text) text = status;
  }

  const sizeClass = size === 'sm'
    ? 'text-xs px-2 py-0.5 gap-1.5'
    : size === 'lg'
    ? 'text-base px-3.5 py-1.5 gap-2'
    : 'text-sm px-2.5 py-1 gap-1.5';

  return (
    <span
      className={`inline-flex items-center font-medium border rounded-full ${sizeClass} ${colorClasses}`}
    >
      {icon}
      <span>{text}</span>
    </span>
  );
};
