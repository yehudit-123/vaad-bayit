import React from 'react';
import { Button } from './Button';

export interface EmptyStateProps {
  title: string;
  description: string;
  icon?: React.ReactNode;
  actionText?: string;
  onAction?: () => void;
  action?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  badge?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  icon,
  actionText,
  onAction,
  action,
  children,
  className = '',
  badge
}) => {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center p-8 sm:p-12 bg-white/70 rounded-3xl border border-dashed border-sand-300 max-w-lg mx-auto ${className}`}
    >
      {icon && (
        <div className="w-16 h-16 motif-arched bg-brand-50 text-brand-700 flex items-center justify-center mb-4 shadow-xs">
          {icon}
        </div>
      )}
      {badge && (
        <span className="text-xs font-bold text-accent-800 bg-accent-50 px-2.5 py-1 rounded-full border border-accent-200 mb-2">
          {badge}
        </span>
      )}
      <h4 className="font-heading text-lg sm:text-xl font-bold text-sand-900 mb-1.5">
        {title}
      </h4>
      <p className="text-sm text-sand-500 leading-relaxed max-w-sm mb-6">
        {description}
      </p>
      {action ? (
        action
      ) : actionText && onAction ? (
        <Button variant="primary" onClick={onAction}>
          {actionText}
        </Button>
      ) : null}
      {children}
    </div>
  );
};
