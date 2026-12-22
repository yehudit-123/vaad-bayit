import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from './Button';

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  className?: string;
}

export const ErrorState: React.FC<ErrorStateProps> = ({
  title = 'אירעה שגיאה בטעינת הנתונים',
  message,
  onRetry,
  className = ''
}) => {
  return (
    <div
      className={`p-6 sm:p-8 bg-danger-50/70 border border-danger-200 rounded-3xl text-center flex flex-col items-center justify-center max-w-md mx-auto shadow-xs ${className}`}
    >
      <div className="w-12 h-12 motif-arched bg-danger-600 text-white flex items-center justify-center mb-3 shadow-xs">
        <AlertTriangle className="w-6 h-6" />
      </div>
      <h4 className="font-heading text-lg font-bold text-danger-950 mb-1">
        {title}
      </h4>
      <p className="text-sm text-danger-800 leading-relaxed mb-5">
        {message}
      </p>
      {onRetry && (
        <Button
          variant="danger"
          size="sm"
          onClick={onRetry}
          icon={<RefreshCw className="w-4 h-4" />}
        >
          נסה שוב
        </Button>
      )}
    </div>
  );
};
