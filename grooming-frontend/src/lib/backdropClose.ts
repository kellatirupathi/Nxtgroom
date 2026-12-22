// Clicking the dimmed area around any pop-up closes it, as its X would.
//
// Every pop-up draws that area with `.modal-overlay`, so one listener covers
// them all. It presses the pop-up's own close button (`.modal-close`, or a
// button marked `data-modal-dismiss` where there is no X), so each pop-up keeps
// its own rules: a disabled button (while saving) means it stays open, and a
// pop-up with neither (the one-time API secret) never closes this way.
//
// The press and the release must both land on the dimmed area itself, so
// selecting text in a field and letting go outside the card does not close it.

export const DISMISS_SELECTOR = '.modal-close, [data-modal-dismiss]';

export function installBackdropClose(doc: Document = document): () => void {
  let pressedOn: EventTarget | null = null;
  const onPress = (event: Event) => { pressedOn = event.target; };
  const onClick = (event: Event) => {
    const target = event.target as Element | null;
    if (!target || target !== pressedOn || !target.classList?.contains('modal-overlay')) return;
    const button = target.querySelector<HTMLButtonElement>(DISMISS_SELECTOR);
    if (button && !button.disabled) button.click();
  };
  doc.addEventListener('pointerdown', onPress, true);
  doc.addEventListener('click', onClick);
  return () => {
    doc.removeEventListener('pointerdown', onPress, true);
    doc.removeEventListener('click', onClick);
  };
}
