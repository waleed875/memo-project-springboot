import React, { useEffect, useId, useRef } from 'react';

const openDialogs: symbol[] = [];
let previousOverflow = '';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  headerVariant?: 'default' | 'counterpart';
  closeLabel?: string;
  embedded?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '4xl' | '6xl' | 'full';
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  headerVariant = 'default',
  closeLabel = 'إغلاق',
  embedded = false,
  children,
  footer,
  maxWidth = '2xl',
}) => {
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!isOpen || embedded) return;
    const token = Symbol();
    if (!openDialogs.length) {
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    openDialogs.push(token);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openDialogs[openDialogs.length - 1] === token) {
        e.stopImmediatePropagation();
        closeRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const index = openDialogs.indexOf(token);
      if (index >= 0) openDialogs.splice(index, 1);
      if (!openDialogs.length) document.body.style.overflow = previousOverflow;
    };
  }, [isOpen, embedded]);

  if (!isOpen) return null;

  const maxWidthClass = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-lg',
    xl: 'max-w-xl',
    '2xl': 'max-w-2xl',
    '4xl': 'max-w-4xl',
    '6xl': 'max-w-6xl',
    full: 'max-w-[96vw]',
  }[maxWidth];

  if (embedded) return (
    <section className="memo-embedded-preview rounded-xl border app-border app-surface min-w-0" aria-labelledby={titleId} dir="rtl">
      <div data-header-variant={headerVariant} className="olive-modal-heading memo-embedded-heading flex items-center justify-between gap-2 px-3 py-2 border-b app-border">
        <div className="min-w-0">
          <h2 id={titleId} className="text-sm font-bold app-text break-words">{title}</h2>
          {subtitle && <p className="text-xs app-text-muted mt-1">{subtitle}</p>}
        </div>
        <button type="button" className="central-btn shrink-0" aria-label={closeLabel} title={closeLabel} onClick={onClose}>إغلاق</button>
      </div>
      <div className="memo-embedded-content p-3 min-w-0 app-text">{children}</div>
    </section>
  );

  return (
    <div className="olive-modal-overlay fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm" dir="rtl">
      <div
        role="dialog"
        aria-labelledby={titleId}
        className={`olive-modal relative w-full ${maxWidthClass} rounded-xl border app-border app-surface shadow-2xl my-8 max-h-[90vh] flex flex-col`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div data-header-variant={headerVariant} className="olive-modal-heading shrink-0 flex items-center justify-between gap-3 border-b app-border px-5 py-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-bold app-text break-words">{title}</h2>
            {subtitle && <p className="text-xs app-text-muted break-words mt-1">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 app-text-muted app-hover transition-colors"
            title={closeLabel}
            aria-label={closeLabel}
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Content */}
        <div className="olive-modal-content overflow-y-auto min-h-0 p-5 flex-1 app-text">
          {children}
        </div>
        {footer && <div className="olive-modal-content memo-modal-footer shrink-0 border-t app-border app-surface px-5 py-3" style={{flex:'0 0 auto',overflow:'visible'}}>{footer}</div>}
      </div>
    </div>
  );
};