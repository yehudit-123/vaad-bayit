import React from 'react';
import { Loader2 } from 'lucide-react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'accent' | 'secondary' | 'danger' | 'outline' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
  icon?: React.ReactNode;
}

export const Button: React.FC<ButtonProps> = ({
  children,
  variant = 'primary',
  size = 'md',
  isLoading = false,
  icon,
  className = '',
  disabled,
  ...props
}) => {
  // Pill shape with minimum 44px height for accessible tap targets
  const baseClasses = 'inline-flex items-center justify-center font-semibold rounded-full transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2 select-none disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer shadow-xs active:scale-[0.98]';

  const sizeClasses = size === 'lg'
    ? 'min-h-[52px] px-7 py-3 text-lg gap-3'
    : size === 'sm'
    ? 'min-h-[44px] px-4 py-2 text-xs gap-1.5'
    : 'min-h-[44px] px-5 py-2.5 text-[15px] gap-2';

  const variantClasses = {
    primary: 'bg-brand-700 hover:bg-brand-800 text-white shadow-soft border border-brand-800 hover:shadow-md',
    accent: 'bg-accent-600 hover:bg-accent-700 text-white shadow-soft border border-accent-700 hover:shadow-md',
    secondary: 'bg-white hover:bg-sand-100 text-sand-800 border border-sand-200 shadow-xs hover:border-sand-300',
    danger: 'bg-danger-600 hover:bg-danger-700 text-white border border-danger-700 shadow-xs',
    outline: 'bg-transparent border-2 border-brand-700 text-brand-800 hover:bg-brand-50 hover:border-brand-800',
    ghost: 'bg-transparent text-sand-700 hover:bg-brand-50/60 hover:text-brand-900 border border-transparent shadow-none'
  }[variant];

  return (
    <button
      className={`${baseClasses} ${sizeClasses} ${variantClasses} ${className}`}
      disabled={disabled || isLoading}
      {...props}
    >
      {isLoading ? (
        <>
          <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
          <span>בטעינה...</span>
        </>
      ) : (
        <>
          {icon && <span className="inline-flex shrink-0">{icon}</span>}
          {children}
        </>
      )}
    </button>
  );
};
