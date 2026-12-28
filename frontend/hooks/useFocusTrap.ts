'use client';

import { RefObject, useEffect } from 'react';

/**
 * Selector for elements that can receive keyboard focus. Kept in sync with the
 * common "focusable" set used by modal implementations (no Radix in this app).
 */
const FOCUSABLE_SELECTOR = [
    'a[href]',
    'area[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    'iframe',
    'object',
    'embed',
    '[contenteditable="true"]',
    '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * Returns the currently focusable descendants of `container`, in DOM order,
 * skipping hidden/disabled elements that a plain querySelectorAll would return.
 */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
        if (el.hasAttribute('disabled')) return false;
        if (el.getAttribute('aria-hidden') === 'true') return false;
        // Ignore anything visually collapsed (`display:none` / `visibility:hidden`).
        return el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0;
    });
}

interface UseFocusTrapOptions {
    /** Optional element to focus first instead of the first focusable child. */
    initialFocusRef?: RefObject<HTMLElement>;
    /** Restore focus to the previously active element on deactivate. Defaults to true. */
    returnFocus?: boolean;
}

/**
 * Traps keyboard focus inside `containerRef` while `isActive` is true.
 *
 * - On activate: remembers the previously focused element and moves focus to the
 *   first focusable element (or `initialFocusRef`).
 * - While active: Tab / Shift+Tab cycle within the container instead of escaping
 *   to the page behind the overlay.
 * - On deactivate: restores focus to the element that was active before opening.
 *
 * Escape handling is intentionally left to the caller (Dialog already closes on
 * Escape) so the utility stays composable.
 */
export function useFocusTrap(
    containerRef: RefObject<HTMLElement>,
    isActive: boolean,
    options?: UseFocusTrapOptions
) {
    const initialFocusRef = options?.initialFocusRef;
    const returnFocus = options?.returnFocus ?? true;

    useEffect(() => {
        if (!isActive) return;
        const container = containerRef.current;
        if (!container) return;

        const previouslyFocused =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;

        const focusInitial = () => {
            const target = initialFocusRef?.current ?? getFocusableElements(container)[0] ?? container;
            if (target === container && !container.hasAttribute('tabindex')) {
                container.setAttribute('tabindex', '-1');
            }
            target.focus({ preventScroll: true });
        };

        // Wait one frame so the entry transition/portal mount has painted and
        // children are measurable before we pick the first focusable element.
        const frame = requestAnimationFrame(focusInitial);

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Tab') return;

            const focusable = getFocusableElements(container);
            if (focusable.length === 0) {
                event.preventDefault();
                container.focus({ preventScroll: true });
                return;
            }

            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            const active = document.activeElement as HTMLElement | null;
            const inPortaledPopover = active?.closest('[role="listbox"], [data-select-portal]') != null;
            if (inPortaledPopover) return;

            if (!active || !container.contains(active)) {
                event.preventDefault();
                first.focus();
                return;
            }

            if (event.shiftKey) {
                if (active === first || active === container) {
                    event.preventDefault();
                    last.focus();
                }
            } else if (active === last) {
                event.preventDefault();
                first.focus();
            }
        };

        document.addEventListener('keydown', handleKeyDown, true);

        return () => {
            cancelAnimationFrame(frame);
            document.removeEventListener('keydown', handleKeyDown, true);
            if (
                returnFocus &&
                previouslyFocused &&
                document.contains(previouslyFocused) &&
                previouslyFocused !== document.body
            ) {
                previouslyFocused.focus({ preventScroll: true });
            }
        };
    }, [isActive, containerRef, initialFocusRef, returnFocus]);
}
