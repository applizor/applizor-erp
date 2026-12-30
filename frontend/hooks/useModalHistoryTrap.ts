'use client';

import { useEffect, useId, useRef } from 'react';

/**
 * Makes the browser/mobile back button close an open modal instead of
 * navigating away from the underlying page.
 *
 * While active, pushes a dummy same-URL history entry tagged with this
 * instance's trap id. Pressing back consumes that entry and closes the
 * modal; closing any other way (X, Escape, backdrop, confirm) silently pops
 * the dummy entry back off the stack so history stays clean. Stacked modals
 * unwind top-first: a trap only reacts when its own entry was popped (the
 * entry landing current is not its own).
 */
export function useModalHistoryTrap(active: boolean, onBack: () => void): void {
    const reactId = useId();
    const trapIdRef = useRef(`modal-trap:${reactId}`);
    const trapPushedRef = useRef(false);
    const suppressNextPopRef = useRef(false);
    const onBackRef = useRef(onBack);

    useEffect(() => {
        onBackRef.current = onBack;
    });

    useEffect(() => {
        if (!active) return;
        const trapId = trapIdRef.current;
        try {
            window.history.pushState({ __modalTrapId: trapId }, '', window.location.href);
        } catch {
            return; // History unavailable in this context — degrade gracefully.
        }
        trapPushedRef.current = true;
        suppressNextPopRef.current = false;

        const currentTrapId = (): string | undefined =>
            (window.history.state as { __modalTrapId?: string } | null)?.__modalTrapId;

        const handlePopState = () => {
            if (!trapPushedRef.current) return;
            if (suppressNextPopRef.current) {
                suppressNextPopRef.current = false;
                trapPushedRef.current = false;
                return;
            }
            // Our entry is still the current one: a modal stacked above us
            // was popped, so this trap must stay armed.
            if (currentTrapId() === trapId) return;
            trapPushedRef.current = false;
            onBackRef.current();
        };
        window.addEventListener('popstate', handlePopState);
        return () => {
            window.removeEventListener('popstate', handlePopState);
            if (!trapPushedRef.current) return;
            trapPushedRef.current = false;
            try {
                // Closed by other means: pop our dummy entry only if it is
                // still current (the route may have changed since it pushed).
                if (currentTrapId() === trapId) {
                    suppressNextPopRef.current = true;
                    window.history.back();
                }
            } catch {
                // ignore — never block closing a modal on history cleanup
            }
        };
    }, [active]);
}
