import { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';

export interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  secondaryLabel?: string;
  tone?: 'danger' | 'warning' | 'neutral';
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onSecondary?: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  secondaryLabel,
  tone = 'danger',
  busy = false,
  onConfirm,
  onSecondary,
  onCancel,
}: ConfirmModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const accentBorder =
    tone === 'danger'
      ? 'border-[#EF4444]/60'
      : tone === 'warning'
        ? 'border-[#EAB308]/60'
        : 'border-[#52525B]';

  const confirmClasses =
    tone === 'danger'
      ? 'bg-[#EF4444] text-white hover:bg-[#DC2626]'
      : tone === 'warning'
        ? 'bg-[#EAB308] text-[#09090B] hover:bg-[#FACC15]'
        : 'bg-[#EAEAEA] text-[#09090B] hover:bg-white';

  const iconColor =
    tone === 'danger'
      ? 'text-[#FCA5A5]'
      : tone === 'warning'
        ? 'text-[#FDE047]'
        : 'text-[#EAEAEA]';

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/80 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ethereal-confirm-title"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        className={`w-full max-w-md border ${accentBorder} bg-[#0B0B0D] shadow-2xl p-5 space-y-4`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className={`w-4 h-4 shrink-0 mt-0.5 ${iconColor}`} />
            <h2
              id="ethereal-confirm-title"
              style={{ fontFamily: '"Cinzel", Georgia, serif' }}
              className="text-base text-white leading-snug"
            >
              {title}
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="p-1 text-[#A1A1AA] hover:text-white cursor-pointer disabled:opacity-40"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[#D4D4D8] leading-relaxed whitespace-pre-line">{description}</p>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#27272A]">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-3.5 py-2 border border-[#3F3F46] text-xs text-[#D4D4D8] hover:text-white hover:border-white cursor-pointer disabled:opacity-40"
          >
            {cancelLabel}
          </button>
          {secondaryLabel && onSecondary && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onSecondary()}
              className="px-3.5 py-2 border border-[#52525B] bg-[#18181C] text-xs text-white hover:border-white cursor-pointer disabled:opacity-40"
            >
              {secondaryLabel}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void onConfirm()}
            className={`px-4 py-2 text-xs font-semibold uppercase tracking-wider cursor-pointer disabled:opacity-50 ${confirmClasses}`}
          >
            {busy ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
