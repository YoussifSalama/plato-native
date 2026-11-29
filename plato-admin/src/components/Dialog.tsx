import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { PortalContainer } from './ui/portal';

const SIZE = {
  md: 'w-[calc(100%-2rem)] max-w-md',
  lg: 'w-[calc(100%-2rem)] max-w-2xl',
  // a working dialog (a form with a live panel beside it): wide on a laptop, the whole screen on a phone
  xl: 'w-[calc(100%-3rem)] max-w-[1080px] max-h-[calc(100dvh-3rem)] max-sm:m-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-full max-sm:max-w-none max-sm:rounded-none max-sm:border-0',
} as const;

/**
 * Native <dialog> as a modal. Closing (Esc, the X, the backdrop) calls onClose. It scrolls as a whole;
 * `footer` (the dialog's buttons, bottom right like every form) stays pinned at the bottom. Select and
 * date popups inside it mount in the dialog itself (./ui/portal).
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: keyof typeof SIZE;
}) {
  const [el, setEl] = useState<HTMLDialogElement | null>(null);
  const titleId = useId();
  const downOnBackdrop = useRef(false);
  useEffect(() => {
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open, el]);
  return (
    <dialog
      ref={setEl}
      aria-labelledby={titleId}
      onClose={onClose}
      // backdrop close only when the press also started on the backdrop: a select opens its list over
      // the trigger on pointer-down, and the click then lands on their common parent, this <dialog>
      onPointerDown={(e) => {
        downOnBackdrop.current = e.target === el;
      }}
      onClick={(e) => {
        if (e.target === el && downOnBackdrop.current) onClose();
      }}
      onKeyDownCapture={(e) => {
        // Esc with a select or date popup open closes that popup, not the whole dialog
        if (e.key === 'Escape' && el?.querySelector('[data-popup-open]')) e.preventDefault();
      }}
      className={`m-auto rounded-2xl border border-border bg-card p-0 text-foreground shadow-float ${SIZE[size]}`}
    >
      {open && (
        <PortalContainer.Provider value={el}>
          <div className={size === 'xl' ? 'flex min-h-full flex-col' : undefined}>
            <div className={`flex items-start justify-between gap-3 ${size === 'xl' ? 'sticky top-0 z-10 border-b border-divider bg-card px-5 py-4 sm:px-6' : 'px-5 pt-5 pb-4'}`}>
              <h2 id={titleId} className="text-base font-bold">
                {title}
              </h2>
              <button type="button" className="btn-ghost -mt-1 -mr-2 h-8 px-2" onClick={onClose} aria-label="Close">
                <X className="size-4" />
              </button>
            </div>
            <div className={size === 'xl' ? 'flex-1 px-5 py-5 sm:px-6' : `px-5 ${footer ? 'pb-4' : 'pb-5'}`}>{children}</div>
            {footer && (
              <div className={`flex justify-end gap-2 border-t border-divider bg-card px-5 py-3 ${size === 'xl' ? 'sticky bottom-0 sm:px-6' : ''}`}>{footer}</div>
            )}
          </div>
        </PortalContainer.Provider>
      )}
    </dialog>
  );
}
