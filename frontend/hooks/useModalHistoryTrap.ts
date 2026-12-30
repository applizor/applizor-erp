'use client';

import { useEffect, useId, useRef } from 'react';

/** Module-level active/suppressed trap tracking (handles stacked modals & route changes cleanly). */
const activeTrapTokens = new Set<string>();
const suppressedTrapTokens = new Set<string>();

/**
 * Call right before closing a modal/dialog/drawer to navigate (`router.push` / `router.replace`).
 * Prevents the closing cleanup from calling `window.history.back()` (which would emit a
 * stale `popstate` and cancel Next.js App Router transitions).
 *
 * Returns `true` when the top history entry is an active modal trap — callers performing a
 * navigation can then pass the target URL to `router.replace(href)` so the dummy history
 * entry is cleanly overwritten instead of pushed on top of.
 */
export function consumeActiveModalHistoryTrap(): boolean {
    if (typeof window === 'undefined' || activeTrapTokens.size === 0) {
        return false;
    }
    const state = window.history.state as { __modalTrapId?: string } | null;
    const isTrapOnTop = Boolean(state?.__modalTrapId);
    activeTrapTokens.forEach((token) => suppressedTrapTokens.add(token));
    return isTrapOnTop;
}

function isInternalAnchorNavigation(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    const anchor = target.closest('a[href]');
    if (!(anchor instanceof HTMLAnchorElement)) return false;
    if (anchor.hasAttribute('download')) return false;
    const targetAttr = (anchor.getAttribute('target') || '').toLowerCase();
    if (targetAttr && targetAttr !== '_self') return false;
    const rawHref = anchor.getAttribute('href') || '';
    if (!rawHref || rawHref.startsWith('#')) return false;
    try {
        const parsed = new URL(anchor.href, window.location.href);
        if (parsed.origin !== window.location.origin) return false;
        return (
            parsed.pathname !== window.location.pathname ||
            parsed.search !== window.location.search
        );
    } catch {
        return false;
    }
}

/**
 * Makes the browser/mobile back button close an open modal instead of
 * navigating away from the underlying page.
 *
 * While active, pushes a dummy same-URL history entry tagged with this
 * instance's trap id. Pressing back consumes that entry and closes the
 * modal; closing any other way (X, Escape, backdrop, confirm) pops the dummy
 * entry back off the stack unless a navigation already claimed it via
 * `consumeActiveModalHistoryTrap()` (or an internal link click).
 */
export function useModalHistoryTrap(active: boolean, onBack: () => void): void {
    const reactId = useId();
    const trapIdRef = useRef(`modal-trap:${reactId}`);
    const trapPushedRef = useRef(false);
    const genRef = useRef(0);
    const onBackRef = useRef(onBack);

    useEffect(() => {
        onBackRef.current = onBack;
    });

    useEffect(() => {
        if (!active) return;
        const trapId = trapIdRef.current;
        const gen = ++genRef.current;
        const token = `${trapId}:${gen}`;
        const trapUrl = window.location.href;
        try {
            window.history.pushState({ __modalTrapId: trapId, __modalTrapGen: gen }, '', trapUrl);
        } catch {
            return; // History unavailable in this context — degrade gracefully.
        }
        trapPushedRef.current = true;
        activeTrapTokens.add(token);

        const isOurEntryCurrent = (): boolean => {
            const st = window.history.state as { __modalTrapId?: string; __modalTrapGen?: number } | null;
            return st?.__modalTrapId === trapId && st?.__modalTrapGen === gen;
        };

        const handleCaptureClick = (event: MouseEvent) => {
            if (!trapPushedRef.current) return;
            if (isInternalAnchorNavigation(event.target)) {
                suppressedTrapTokens.add(token);
            }
        };

        const handlePopState = () => {
            if (!trapPushedRef.current) return;
            if (isOurEntryCurrent()) return;
            trapPushedRef.current = false;
            activeTrapTokens.delete(token);
            suppressedTrapTokens.delete(token);
            onBackRef.current();
        };

        window.addEventListener('popstate', handlePopState);
        document.addEventListener('click', handleCaptureClick, true);
        return () => {
            window.removeEventListener('popstate', handlePopState);
            document.removeEventListener('click', handleCaptureClick, true);
            activeTrapTokens.delete(token);
            const suppressed = suppressedTrapTokens.delete(token);
            if (!trapPushedRef.current) return;
            trapPushedRef.current = false;
            if (suppressed) return;
            try {
                if (isOurEntryCurrent() && window.location.href === trapUrl) {
                    window.history.back();
                }
            } catch {
                // Ignore history access restrictions
            }
        };
    }, [active]);
}
