import React from 'react';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  helperText?: string;
  icon?: React.ReactNode;
}

export const Input: React.FC<InputProps> = ({
  label,
  error,
  helperText,
  icon,
  id,
  className = '',
  ...props
}) => {
  const inputId = id || (label ? `input-${label.replace(/\s+/g, '-')}` : undefined);

  return (
    <div className="w-full flex flex-col gap-1.5 text-right">
      {label && (
        <label htmlFor={inputId} className="text-base font-semibold text-sand-800">
          {label}
          {props.required && <span className="text-danger-600 mr-1">*</span>}
        </label>
      )}

      <div className="relative flex items-center">
        {icon && (
          <div className="absolute right-3.5 text-sand-500 pointer-events-none flex items-center justify-center">
            {icon}
          </div>
        )}

        <input
          id={inputId}
          className={`w-full min-h-[48px] px-3.5 ${icon ? 'pr-11' : ''} text-base rounded-xl border bg-white text-sand-900 transition-colors focus:outline-none focus:ring-4 placeholder:text-sand-500 ${
            error
              ? 'border-danger-500 focus:border-danger-600 focus:ring-danger-100'
              : 'border-sand-300 focus:border-brand-600 focus:ring-brand-100'
          } ${className}`}
          aria-invalid={error ? 'true' : 'false'}
          aria-describedby={error ? `${inputId}-error` : helperText ? `${inputId}-helper` : undefined}
          {...props}
        />
      </div>

      {error && (
        <p id={`${inputId}-error`} className="text-sm font-medium text-danger-600">
          {error}
        </p>
      )}

      {helperText && !error && (
        <p id={`${inputId}-helper`} className="text-sm text-sand-500">
          {helperText}
        </p>
      )}
    </div>
  );
};
