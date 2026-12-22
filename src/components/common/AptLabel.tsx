import React from 'react';
import {
  ApartmentLabelSource,
  UnitLetter,
  apartmentNumberPart,
  entranceLabel,
  resolveEntrance,
  LABEL_SEPARATOR
} from '../../domain/apartmentLabel';
import { entranceStyle } from '../../theme/entranceColors';

/**
 * Renders the shared apartment label ("א׳-1", "א׳-a1") on screen.
 * The label is an RTL isolate and its number part an LTR isolate, so right to left it reads entrance, hyphen, then "a1": the hyphen stays between them and "a1" never becomes "1a".
 * A small chip in the entrance colour precedes it (DESIGN.md §2.3); it is decorative, the text names the entrance.
 */
export const AptLabel: React.FC<{
  apt: ApartmentLabelSource;
  unit?: UnitLetter | null;
  className?: string;
  /** Show the entrance colour chip (default true). */
  chip?: boolean;
}> = ({ apt, unit, className, chip = true }) => {
  const entrance = resolveEntrance(apt);
  const style = chip ? entranceStyle(entrance) : null;
  return (
    <>
      {style && (
        <span
          aria-hidden="true"
          data-entrance-chip={style.key}
          className={`inline-block w-2 h-2 rounded-[3px] ${style.chip} ml-1 align-middle shrink-0`}
        />
      )}
      <bdi dir="rtl" className={`apt-label whitespace-nowrap ${className || ''}`} data-apt-label="">
        {entranceLabel(entrance)}
        {LABEL_SEPARATOR}
        <bdi dir="ltr" className="tabular-nums">{apartmentNumberPart(apt, unit)}</bdi>
      </bdi>
    </>
  );
};

/** A visible entrance heading/divider for lists grouped by entrance, in the entrance accent colour. */
export const EntranceDivider: React.FC<{ entrance: string; count?: number; unit?: string; className?: string }> = ({
  entrance,
  count,
  unit = 'דירות',
  className
}) => {
  const style = entranceStyle(entrance);
  return (
    <div
      className={`flex items-center gap-3 pt-2 ${className || ''}`}
      data-entrance-divider={entrance}
      role="heading"
      aria-level={3}
    >
      <span
        className={`text-sm font-bold bg-white border border-sand-200 px-3 py-1 rounded-lg whitespace-nowrap ${
          style ? `${style.text} ${style.stripe}` : 'text-brand-900'
        }`}
      >
        כניסה {entranceLabel(entrance)}
        {typeof count === 'number' ? <span className="font-medium text-sand-700"> · {count} {unit}</span> : null}
      </span>
      <span className={`flex-1 border-t-2 ${style ? style.line : 'border-brand-100'} opacity-40`} aria-hidden="true" />
    </div>
  );
};
