// src/ui/src/app/components/ui/ConfirmDialog.tsx
// NUT-04 Accessible Typed-Confirmation Dialog (§4.9 / §5.2 / WCAG 2.2 AA)
// Native <dialog> kept mounted so .close() restores focus cleanly to the opener; focus begins on Cancel.

import type { FunctionComponent } from 'preact';
import { useState, useEffect, useRef } from 'preact/hooks';
import { AlertTriangle, X } from 'lucide-react';

export interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  expectedPhrase?: string;
  confirmButtonText?: string;
  confirmLabel?: string;
  cancelButtonText?: string;
  variant?: 'danger' | 'warning' | string;
  isDestructive?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel?: () => void;
  onClose?: () => void;
}

export const ConfirmDialog: FunctionComponent<ConfirmDialogProps> = ({
  isOpen,
  title,
  description,
  expectedPhrase,
  confirmButtonText,
  confirmLabel,
  cancelButtonText = 'Cancel',
  variant = 'danger',
  isDestructive = true,
  onConfirm,
  onCancel,
  onClose,
}) => {
  const [typedInput, setTypedInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  const dismiss = () => {
    if (submitting) return;
    if (onCancel) onCancel();
    else if (onClose) onClose();
  };

  const confirmText = confirmLabel || confirmButtonText || 'Confirm';

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      openerRef.current = document.activeElement as HTMLElement | null;
      setTypedInput('');
      setSubmitting(false);
      if (!dialog.open && typeof dialog.showModal === 'function') {
        dialog.showModal();
      }
      // Focus starts on Cancel (D-06 / D-07 safety default)
      queueMicrotask(() => {
        cancelBtnRef.current?.focus();
      });
    } else if (dialog.open && typeof dialog.close === 'function') {
      dialog.close();
      openerRef.current?.focus?.();
    }
  }, [isOpen]);

  const isConfirmed = expectedPhrase ? typedInput.trim() === expectedPhrase.trim() : true;

  return (
    <dialog
      ref={dialogRef}
      role={isDestructive || variant === 'danger' ? 'alertdialog' : 'dialog'}
      aria-modal="true"
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      className="fixed inset-0 m-auto p-0 bg-transparent backdrop:bg-black/55 backdrop:backdrop-blur-xs z-50 rounded-2xl shadow-2xl max-w-md w-full border border-border-subtle"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-description"
    >
      {isOpen && (
        <div className="bg-surface text-foreground p-6 rounded-2xl space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className={`p-2 rounded-xl ${
                  isDestructive || variant === 'danger'
                    ? 'bg-status-critical-subtle text-status-critical'
                    : 'bg-status-warning-subtle text-status-warning'
                }`}
              >
                <AlertTriangle className="w-5 h-5" aria-hidden="true" />
              </div>
              <h2 id="confirm-dialog-title" className="text-base font-bold text-strong">
                {title}
              </h2>
            </div>
            <button
              type="button"
              onClick={dismiss}
              className="text-muted-foreground hover:text-strong min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg hover:bg-surface-raised transition-colors cursor-pointer"
              aria-label="Close dialog"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <p id="confirm-dialog-description" className="text-xs text-muted-foreground leading-relaxed">
            {description}
          </p>

          {expectedPhrase && (
            <div className="space-y-1.5 pt-1">
              <label htmlFor="confirm-phrase-input" className="block text-xs font-semibold text-strong">
                Type <span className="font-mono font-bold text-status-critical underline">{expectedPhrase}</span> to confirm:
              </label>
              <input
                id="confirm-phrase-input"
                type="text"
                value={typedInput}
                onInput={(e) => setTypedInput((e.target as HTMLInputElement).value)}
                onChange={(e) => setTypedInput((e.target as HTMLInputElement).value)}
                placeholder={expectedPhrase}
                className="w-full px-3 py-2 text-xs font-mono border border-border-control rounded-xl bg-surface text-strong focus:outline-none focus:ring-2 focus:ring-focus"
                autoComplete="off"
              />
            </div>
          )}

          <div className="flex justify-end gap-2.5 pt-3 border-t border-border-subtle">
            <button
              ref={cancelBtnRef}
              type="button"
              onClick={dismiss}
              className="px-4 py-2 min-h-[36px] text-xs font-semibold rounded-xl border border-border-control hover:bg-surface-raised text-strong transition-colors cursor-pointer"
            >
              {cancelButtonText}
            </button>
            <button
              type="button"
              disabled={!isConfirmed || submitting}
              onClick={async () => {
                if (!isConfirmed || submitting) return;
                setSubmitting(true);
                try {
                  await onConfirm();
                } finally {
                  setSubmitting(false);
                }
              }}
              className={`px-4 py-2 min-h-[36px] text-xs font-bold rounded-xl shadow-xs transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                isDestructive || variant === 'danger'
                  ? 'bg-critical text-on-critical hover:bg-critical-hover'
                  : 'bg-warning text-on-brand hover:opacity-90'
              }`}
            >
              {submitting ? 'Processing...' : confirmText}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
};
