import { useEffect } from 'react';

const selector = 'button, a[href], input, select, textarea, [tabindex="0"]';
export function tvControls(scope: ParentNode): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(selector)).filter(element =>
    !element.matches(':disabled') && !element.closest('[inert], [hidden], [aria-hidden="true"]') &&
    element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden');
}

export function directionalTarget(current: HTMLElement, controls: HTMLElement[], key: string) {
  const origin = current.getBoundingClientRect();
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
  const sign = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
  const x = origin.left + origin.width / 2;
  const y = origin.top + origin.height / 2;
  const navigationControls = current.matches('.media-card') ? controls.filter(element => !element.parentElement?.closest('.media-card')) : controls;
  const candidates = navigationControls.filter(element => element !== current && !current.contains(element) && !element.contains(current))
    .map(element => {
      const rect = element.getBoundingClientRect();
      const dx = rect.left + rect.width / 2 - x;
      const dy = rect.top + rect.height / 2 - y;
      const primary = horizontal ? dx : dy;
      const secondary = horizontal ? dy : dx;
      const sameRow = Math.abs(dy) < Math.min(origin.height, rect.height) / 2;
      return { element, primary: primary * sign, secondary: Math.abs(secondary), sameRow };
    }).filter(item => item.primary > 1 && (!horizontal || item.sameRow));
  candidates.sort((a, b) => horizontal
    ? a.primary - b.primary
    : (Math.abs(a.primary - b.primary) < 30 ? a.secondary - b.secondary : a.primary - b.primary));
  return candidates[0]?.element;
}

export function useTVNavigation(enabled: boolean) {
  useEffect(() => {
    document.documentElement.classList.toggle('tv-mode', enabled);
    if (!enabled) return;
    let lastRect: DOMRect | undefined;
    const scope = () => {
      const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]'))
        .filter(element => !element.closest('[inert]'));
      return dialogs.at(-1) || document.querySelector('.video-player') || document;
    };
    const focus = (element?: HTMLElement) => {
      element?.focus({ preventScroll: true });
      element?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    };
    const remember = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement) lastRect = event.target.getBoundingClientRect();
    };
    const repair = () => {
      if (document.activeElement !== document.body && !document.activeElement?.closest('[inert]')) return;
      const controls = tvControls(scope());
      const cards = controls.filter(element => element.matches('.media-card'));
      const available = cards.length ? cards : controls;
      if (lastRect) available.sort((a, b) => {
        const distance = (element: HTMLElement) => { const rect = element.getBoundingClientRect(); return Math.hypot(rect.left - lastRect!.left, rect.top - lastRect!.top); };
        return distance(a) - distance(b);
      });
      focus(available[0]);
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
      const target = document.activeElement as HTMLElement;
      if (['BrowserBack', 'GoBack', 'Backspace'].includes(event.key) && !target?.matches('input:not([type="range"]), textarea, [contenteditable="true"]')) {
        event.preventDefault(); event.stopImmediatePropagation();
        target?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return;
      }
      if (event.key === 'Select') { event.preventDefault(); target?.click(); return; }
      if (!event.key.startsWith('Arrow')) return;
      if (target?.matches('input:not([type="range"]), textarea, select, [contenteditable="true"]')) return;
      if (target?.matches('input[type="range"]:not(.player-volume)') && ['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const controls = tvControls(scope());
      focus(controls.includes(target) ? directionalTarget(target, controls, event.key) : controls[0]);
    };
    // Bubble phase lets playback and dialog scopes handle their own keys first.
    document.addEventListener('keydown', keydown);
    document.addEventListener('focusin', remember);
    const observer = new MutationObserver(repair);
    observer.observe(document.body, { childList: true, subtree: true });
    repair();
    return () => {
      observer.disconnect();
      document.removeEventListener('keydown', keydown);
      document.removeEventListener('focusin', remember);
      document.documentElement.classList.remove('tv-mode');
    };
  }, [enabled]);
}
