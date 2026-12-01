import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router';
import { BookOpen, X } from 'lucide-react';
import { guideFor } from '../lib/guide';

/** Top-bar button that opens a plain-Arabic guide to the page you are on (src/lib/guide.ts). */
export function GuideButton() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  // moving to another page closes it: the guide always matches the page behind it
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const g = guideFor(pathname);
  return (
    <>
      <button type="button" className="btn-outline px-2.5" onClick={() => setOpen(true)} aria-label="شرح الصفحة" title="شرح الصفحة">
        <BookOpen className="size-4" />
        <span className="hidden sm:inline">شرح الصفحة</span>
      </button>
      {/* Portal: the top bar's backdrop blur makes `fixed` children size to the bar, not the screen. */}
      {open && createPortal(
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-labelledby="guide-title">
          <button type="button" aria-label="إغلاق" className="fade-in absolute inset-0 bg-foreground/40" onClick={() => setOpen(false)} />
          <aside
            dir="rtl"
            lang="ar"
            className="drawer-in-end absolute inset-y-0 right-0 flex w-[26rem] max-w-[92vw] flex-col bg-card text-foreground shadow-float"
          >
            <div className="flex items-start justify-between gap-3 border-b border-divider px-5 py-4">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-text-tertiary">شرح الصفحة</p>
                <h2 id="guide-title" className="mt-0.5 text-base font-bold">
                  {g.title}
                </h2>
              </div>
              <button type="button" className="btn-ghost -ml-2 h-8 px-2" onClick={() => setOpen(false)} aria-label="إغلاق">
                <X className="size-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4 text-sm leading-7">
              <p className="text-text-secondary">{g.summary}</p>
              {g.sections.map((s) => (
                <section key={s.heading} className="mt-5">
                  <h3 className="font-bold text-primary">{s.heading}</h3>
                  <ul className="mt-1.5 list-disc space-y-1.5 pr-5">
                    {s.points.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </section>
              ))}
              {g.examples.length > 0 && (
                <section className="mt-5 rounded-xl bg-primary-tint p-3">
                  <h3 className="font-bold">هتستخدمها إمتى؟</h3>
                  <ul className="mt-1.5 list-disc space-y-1.5 pr-5">
                    {g.examples.map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          </aside>
        </div>,
        document.body,
      )}
    </>
  );
}
