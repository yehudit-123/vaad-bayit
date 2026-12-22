import React from 'react';
import { Calendar } from 'lucide-react';
import { formatHebrewDate } from '../../utils/date';

export interface DateChipProps {
  date?: Date | string;
  gregorianText?: string;
  hebrewText?: string;
  size?: 'sm' | 'md';
  className?: string;
}

export const DateChip: React.FC<DateChipProps> = ({
  date,
  gregorianText,
  hebrewText,
  size = 'md',
  className = ''
}) => {
  // If date object/string is passed and texts not explicitly provided, calculate
  let greg = gregorianText;
  let heb = hebrewText;

  if (date && (!greg || !heb)) {
    const d = typeof date === 'string' ? new Date(date) : date;
    if (!isNaN(d.getTime())) {
      if (!greg) {
        greg = d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: 'numeric' });
      }
      if (!heb) {
        heb = formatHebrewDate(d);
      }
    }
  }

  const sizeClasses = size === 'sm'
    ? 'px-2.5 py-1 text-xs gap-1.5'
    : 'px-3.5 py-1.5 text-xs sm:text-sm gap-2';

  return (
    <div
      className={`
        inline-flex items-center rounded-full bg-sand-100/90 text-sand-700 border border-sand-300 font-medium select-none
        ${sizeClasses}
        ${className}
      `}
    >
      <Calendar className="w-3.5 h-3.5 text-brand-700 shrink-0" />
      {greg && <span className="font-heading font-semibold text-sand-800">{greg}</span>}
      {greg && heb && <span className="text-sand-300">•</span>}
      {heb && <span className="text-brand-900 font-semibold">{heb}</span>}
    </div>
  );
};
