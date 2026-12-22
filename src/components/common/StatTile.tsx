import React from 'react';

export interface StatTileProps {
  title: string;
  value: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  trend?: {
    value: string;
    positive?: boolean;
  };
  variant?: 'brand' | 'accent' | 'neutral' | 'danger' | 'info';
  className?: string;
  onClick?: () => void;
}

export const StatTile: React.FC<StatTileProps> = ({
  title,
  value,
  subtitle,
  icon,
  trend,
  variant = 'brand',
  className = '',
  onClick
}) => {
  const variantStyles = {
    brand: {
      bg: 'bg-white',
      border: 'border-brand-100',
      iconBg: 'bg-brand-700 text-white',
      accentText: 'text-brand-900',
    },
    accent: {
      bg: 'bg-white',
      border: 'border-accent-100',
      iconBg: 'bg-accent-600 text-white',
      accentText: 'text-accent-900',
    },
    danger: {
      bg: 'bg-white',
      border: 'border-danger-100',
      iconBg: 'bg-danger-600 text-white',
      accentText: 'text-danger-900',
    },
    info: {
      bg: 'bg-white',
      border: 'border-brand-100',
      iconBg: 'bg-brand-500 text-white',
      accentText: 'text-brand-900',
    },
    neutral: {
      bg: 'bg-white',
      border: 'border-sand-200',
      iconBg: 'bg-brand-700 text-white',
      accentText: 'text-sand-900',
    }
  }[variant];

  return (
    <div
      onClick={onClick}
      className={`
        rounded-2xl border ${variantStyles.border} ${variantStyles.bg} p-5 shadow-soft flex items-start gap-4 transition-all duration-200
        ${onClick ? 'cursor-pointer hover:shadow-md hover:border-brand-300' : ''}
        ${className}
      `}
    >
      {icon && (
        <div
          className={`w-12 h-12 motif-arched ${variantStyles.iconBg} flex items-center justify-center shrink-0 shadow-xs`}
        >
          {icon}
        </div>
      )}
      <div className="flex-1 min-w-0">
        <p className="text-xs sm:text-sm font-semibold text-sand-500 truncate">
          {title}
        </p>
        <div className="flex items-baseline gap-2 mt-1">
          <p className={`font-heading text-2xl sm:text-3xl font-extrabold ${variantStyles.accentText} tracking-tight`}>
            {value}
          </p>
          {trend && (
            <span
              className={`text-xs font-bold ${
                trend.positive ? 'text-success-700' : 'text-danger-600'
              }`}
            >
              {trend.value}
            </span>
          )}
        </div>
        {subtitle && (
          <div
            className={`text-xs text-sand-500 font-medium mt-1 ${
              typeof subtitle === 'string' ? 'truncate' : ''
            }`}
          >
            {subtitle}
          </div>
        )}
      </div>
    </div>
  );
};
