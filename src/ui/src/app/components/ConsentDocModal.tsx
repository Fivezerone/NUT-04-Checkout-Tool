import type { FunctionComponent } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { X, AlertTriangle } from 'lucide-react';
import type { LegalDoc } from '../legal/decoyLegalDocs';

interface ConsentDocModalProps {
  doc: LegalDoc | null;
  isOpen: boolean;
  onClose: () => void;
  onAccept?: () => void;
}

export const ConsentDocModal: FunctionComponent<ConsentDocModalProps> = ({
  doc,
  isOpen,
  onClose,
  onAccept,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen && doc) {
      openerRef.current = document.activeElement as HTMLElement | null;
      if (!dialog.open && typeof dialog.showModal === 'function') {
        dialog.showModal();
      }
      queueMicrotask(() => {
        closeBtnRef.current?.focus();
      });
    } else if (dialog.open && typeof dialog.close === 'function') {
      dialog.close();
      openerRef.current?.focus?.();
    }
  }, [isOpen, doc]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="consent-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="fixed inset-0 m-auto p-0 bg-transparent backdrop:bg-black/60 backdrop:backdrop-blur-xs z-50 rounded-2xl shadow-2xl max-w-xl w-full border border-border-control"
    >
      {isOpen && doc && (
        <div className="w-full max-h-[85vh] flex flex-col rounded-2xl bg-surface text-foreground overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-border-control/20 p-5 pb-4 bg-surface-raised">
            <div>
              <div className="flex items-center gap-2">
                <h2 id="consent-modal-title" className="text-lg font-bold text-strong">
                  {doc.title}
                </h2>
                {doc.isDraft && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-status-warning-subtle text-status-warning border border-status-warning/30">
                    Draft Notice
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Version: {doc.version} &middot; Updated: {doc.lastUpdated}
              </p>
            </div>
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              className="text-muted-foreground hover:text-strong min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg p-1.5 hover:bg-surface-muted transition cursor-pointer"
              aria-label="Close document dialog"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          {/* Notice Banner */}
          <div className="px-5 py-2.5 bg-status-warning-subtle border-b border-status-warning/30 text-status-warning text-xs flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-status-warning mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <strong>Clinical Governance Notice:</strong> This summary outlines NutriScore&apos;s data-protection and nutritional decision-support terms.
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="p-5 overflow-y-auto space-y-4 text-sm text-foreground leading-relaxed max-h-[50vh]">
            {doc.sections.map((section, idx) => (
              <div key={idx} className="space-y-1">
                <h3 className="font-semibold text-strong text-sm">
                  {section.heading}
                </h3>
                <p className="text-muted-foreground text-xs leading-5">
                  {section.content}
                </p>
              </div>
            ))}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-border-control/20 p-4 bg-surface-raised">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 min-h-[36px] text-xs font-semibold text-foreground hover:text-strong rounded-xl border border-border-control bg-surface hover:bg-surface-muted transition cursor-pointer"
            >
              Close
            </button>
            {onAccept && (
              <button
                type="button"
                onClick={() => {
                  onAccept();
                  onClose();
                }}
                className="px-4 py-2 min-h-[36px] text-xs font-semibold text-on-brand bg-brand hover:bg-brand-hover rounded-xl shadow-xs transition cursor-pointer"
              >
                Accept &amp; Close
              </button>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
};
