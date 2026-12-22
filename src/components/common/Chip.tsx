import React from 'react';

export interface ChipProps {
  children: React.ReactNode;
  variant?: 'brand' | 'accent' | 'sand' | 'success' | 'warning' | 'danger' | 'outline';
  size?: 'sm' | 'md';
  icon?: React.ReactNode;
  className?: string;
  onClick?: () => void;
}

export const Chip: React.FC<ChipProps> = ({
  children,
  variant = 'brand',
  size = 'md',
  icon,
  className = '',
  onClick
}) => {
  const variantClasses = {
    brand: 'bg-brand-50 text-brand-800 border-brand-200/80',
    accent: 'bg-accent-50 text-accent-900 border-accent-200/80',
    sand: 'bg-sand-100 text-sand-700 border-sand-200',
    success: 'bg-success-50 text-success-800 border-success-200/80',
    warning: 'bg-warning-50 text-warning-900 border-warning-200/80',
    danger: 'bg-danger-50 text-danger-800 border-danger-200/80',
    outline: 'bg-transparent text-sand-700 border-sand-300'
  }[variant];

  const sizeClasses = size === 'sm'
    ? 'px-2 py-0.5 text-xs gap-1'
    : 'px-3 py-1 text-xs sm:text-sm gap-1.5';

  return (
    <span
      onClick={onClick}
      className={`
        inline-flex items-center font-semibold rounded-full border transition-all duration-150 select-none
        ${variantClasses}
        ${sizeClasses}
        ${onClick ? 'cursor-pointer hover:opacity-85' : ''}
        ${className}
      `}
    >
      {icon && <span className="shrink-0">{icon}</span>}
      {children}
    </span>
  );
};
