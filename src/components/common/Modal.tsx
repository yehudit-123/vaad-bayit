import React, { useEffect } from 'react';
import { X } from 'lucide-react';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl';
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  description,
  children,
  maxWidth = 'md'
}) => {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const maxWidthClasses = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-lg',
    xl: 'max-w-xl',
    '2xl': 'max-w-2xl'
  }[maxWidth];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-brand-900/60 backdrop-blur-xs animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
    >
      <div
        className={`w-full ${maxWidthClasses} min-w-0 bg-white rounded-2xl shadow-2xl border border-sand-200 overflow-hidden flex flex-col max-h-[calc(100dvh-1rem)] sm:max-h-[90vh]`}
        dir="rtl"
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3 sm:p-5 border-b border-sand-100 bg-sand-50/50 shrink-0">
          <div className="min-w-0">
            <h3 id="modal-title" className="text-lg sm:text-xl font-bold text-sand-900 break-words">
              {title}
            </h3>
            {description && (
              <p className="text-sm text-sand-500 mt-0.5">{description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] shrink-0 flex items-center justify-center text-sand-500 hover:text-sand-700 hover:bg-sand-100 rounded-xl transition-colors cursor-pointer"
            aria-label="סגור חלון"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* The body scrolls inside the window; a `dialog-actions` row at its end stays in view. */}
        <div className="p-4 sm:p-6 [--dialog-pad:1rem] sm:[--dialog-pad:1.5rem] overflow-y-auto overscroll-contain min-h-0 flex-1 space-y-4">
          {children}
        </div>
      </div>
    </div>
  );
};
