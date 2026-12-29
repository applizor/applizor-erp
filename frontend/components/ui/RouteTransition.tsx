'use client';

import React, { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

/**
 * Pure opacity route/tab entrance (no persistent transform so `@hello-pangea/dnd`
 * fixed drag geometry and fixed popovers are never affected). Skips initial
 * SSR paint so LCP stays instantaneous.
 */
export function RouteTransition({
    children,
    routeKey,
    className = '',
}: {
    children: React.ReactNode;
    routeKey?: string;
    className?: string;
}) {
    const pathname = usePathname();
    const effectiveKey = routeKey ?? pathname ?? '';
    const ref = useRef<HTMLDivElement>(null);
    const mountedKeyRef = useRef<string | null>(null);

    useEffect(() => {
        if (mountedKeyRef.current === null) {
            mountedKeyRef.current = effectiveKey;
            return;
        }
        if (mountedKeyRef.current === effectiveKey) return;
        mountedKeyRef.current = effectiveKey;

        const el = ref.current;
        if (!el) return;
        el.classList.remove('animate-page-enter');
        // Force animation restart cleanly without unmounting React subtree
        void el.offsetWidth;
        el.classList.add('animate-page-enter');

        const cleanup = setTimeout(() => {
            el.classList.remove('animate-page-enter');
        }, 200);
        return () => clearTimeout(cleanup);
    }, [effectiveKey]);

    return (
        <div ref={ref} className={className}>
            {children}
        </div>
    );
}
