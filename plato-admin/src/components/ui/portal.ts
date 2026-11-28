import { createContext, useContext } from 'react';

/**
 * Where popups (select lists, date pickers) mount. A native modal <dialog> sits in the browser's top
 * layer and makes everything outside it inert, so a popup portalled to <body> would open behind it
 * and could not be clicked. Dialog.tsx provides its own element here; elsewhere it is null (<body>).
 */
export const PortalContainer = createContext<HTMLElement | null>(null);

/** The container, and the position method that keeps a popup inside a dialog from being clipped. */
export function usePortal() {
  const container = useContext(PortalContainer);
  return { container: container ?? undefined, positionMethod: container ? ('fixed' as const) : ('absolute' as const) };
}
