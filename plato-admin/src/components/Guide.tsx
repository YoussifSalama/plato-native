import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';
import { driver, type DriveStep, type Driver } from 'driver.js';
import 'driver.js/dist/driver.css';
import { BookOpen } from 'lucide-react';
import { tourFor } from '../lib/guide';

/** The first element marked `data-guide="<id>"` that is actually on screen (not hidden, not zero-sized). */
function visible(id: string): Element | undefined {
  return [...document.querySelectorAll(`[data-guide="${id}"]`)].find((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  });
}

/**
 * Top-bar button: a step-by-step tour of the page you are on (src/lib/guide.ts). Each step
 * spotlights one element; steps whose element is not on screen right now are left out.
 */
export function GuideButton() {
  const { pathname } = useLocation();
  const tour = useRef<Driver | null>(null);
  // a tour always matches the page behind it: leaving the page ends it
  useEffect(() => () => tour.current?.destroy(), [pathname]);

  const start = () => {
    const t = tourFor(pathname);
    const steps: DriveStep[] = [{ popover: { title: t.title, description: t.intro } }];
    for (const s of t.steps) {
      const el = visible(s.target);
      if (el) steps.push({ element: el, popover: { title: s.title, description: s.text } });
    }
    tour.current?.destroy();
    tour.current = driver({
      steps,
      showProgress: steps.length > 1,
      progressText: 'Step {{current}} of {{total}}',
      nextBtnText: 'Next',
      prevBtnText: 'Back',
      doneBtnText: 'Done',
      allowClose: true,
      overlayClickBehavior: 'close',
      popoverClass: 'plato-tour',
      stagePadding: 6,
      stageRadius: 14,
      overlayOpacity: 0.55,
      smoothScroll: true,
    });
    tour.current.drive();
  };

  return (
    <button type="button" className="btn-outline px-2.5" onClick={start} aria-label="Guide: a tour of this page" title="Guide: a tour of this page">
      <BookOpen className="size-4" />
      <span className="hidden sm:inline">Guide</span>
    </button>
  );
}
