import React from 'react';

export interface CardProps {
  children: React.ReactNode;
  className?: string;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  badge?: React.ReactNode;
  archedHeader?: boolean;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  onClick?: () => void;
}

export const Card: React.FC<CardProps> = ({
  children,
  className = '',
  title,
  subtitle,
  action,
  badge,
  archedHeader = false,
  padding = 'md',
  onClick
}) => {
  const paddingClass = {
    none: 'p-0',
    sm: 'p-4',
    md: 'p-5 sm:p-6',
    lg: 'p-6 sm:p-8'
  }[padding];

  return (
    <div
      onClick={onClick}
      className={`bg-white rounded-3xl border border-sand-200/90 shadow-soft overflow-hidden transition-all duration-200 ${className}`}
    >
      {(title || subtitle || action || badge) && (
        <div
          className={`flex items-center justify-between border-b border-sand-100 ${
            archedHeader ? 'bg-gradient-to-b from-brand-50/50 to-transparent' : ''
          } px-5 sm:px-6 py-4`}
        >
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              {title && (
                <h3 className="font-heading text-lg font-bold text-sand-900 tracking-tight">
                  {title}
                </h3>
              )}
              {badge}
            </div>
            {subtitle && (
              <p className="text-xs sm:text-sm text-sand-500 font-medium">
                {subtitle}
              </p>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className={paddingClass}>{children}</div>
    </div>
  );
};
