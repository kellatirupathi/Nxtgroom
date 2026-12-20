import { useEffect } from 'react';

const DIALOG = '[role="dialog"], [aria-modal="true"]';
const PHONE_OR_TABLET = '(max-width: 1023.98px)';

/**
 * On phones and tablets (and in the Android app, where the system Back button
 * calls history.back), Back closes an open pop-up instead of leaving the page
 * underneath it, like a native app.
 *
 * While a pop-up is open this adds one history entry for the same address.
 * Back removes that entry, and the pop-up is asked to close the way a keyboard
 * user would: an Escape key press, or else its own "Close…" button. A pop-up
 * that refuses (it is saving) stays open and the next Back works as usual, so
 * Back can never get stuck. Pop-ups that have their own address already
 * (opened with openChildPath) close on Back by themselves and are left alone.
 */
export function useBackClosesDialogs(): void {
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const narrow = window.matchMedia(PHONE_OR_TABLET);
    // idle: nothing added. armed: our entry is on top. spent: Back was used
    // once for this pop-up and it stayed open.
    let mode: 'idle' | 'armed' | 'spent' = 'idle';
    let armedUrl = '';
    let skipNextPop = false;

    const openDialogs = () => Array.from(document.querySelectorAll<HTMLElement>(DIALOG));

    const sync = () => {
      const open = openDialogs().length > 0;
      if (open && mode === 'idle') {
        const state = window.history.state as { child?: boolean } | null;
        if (!narrow.matches || state?.child) return;
        window.history.pushState({ backClosesDialog: true }, '', window.location.href);
        armedUrl = window.location.href;
        mode = 'armed';
      } else if (!open && mode !== 'idle') {
        const ours = mode === 'armed'
          && window.location.href === armedUrl
          && (window.history.state as { backClosesDialog?: boolean } | null)?.backClosesDialog;
        mode = 'idle';
        if (ours) {
          skipNextPop = true;
          window.history.back();
        }
      }
    };

    const onPopState = () => {
      if (skipNextPop) {
        skipNextPop = false;
        return;
      }
      if (mode !== 'armed') return;
      mode = 'spent';
      const dialogs = openDialogs();
      const top = dialogs[dialogs.length - 1];
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      window.setTimeout(() => {
        if (!top?.isConnected) return;
        top.querySelector<HTMLButtonElement>('button[aria-label^="Close" i]:not(:disabled)')?.click();
      }, 0);
    };

    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('popstate', onPopState);
    sync();
    return () => {
      observer.disconnect();
      window.removeEventListener('popstate', onPopState);
    };
  }, []);
}
