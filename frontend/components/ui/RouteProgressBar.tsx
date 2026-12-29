'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';

/**
 * Whisper-thin, compositor-only top navigation bar (0 layout shift, Suspense-free).
 * Gives instant feedback on internal `<Link>` clicks and completes smoothly when
 * the target route paints.
 */
export function RouteProgressBar() {
    const pathname = usePathname();
    const [visible, setVisible] = useState(false);
    const [progress, setProgress] = useState(0);
    const visibleRef = useRef(false);
    const prevPathRef = useRef(pathname);
    const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

    const clearTimers = useCallback(() => {
        timersRef.current.forEach(clearTimeout);
        timersRef.current = [];
    }, []);

    const complete = useCallback(() => {
        clearTimers();
        if (!visibleRef.current) return;
        setProgress(1);
        const hideTimer = setTimeout(() => {
            visibleRef.current = false;
            setVisible(false);
            const resetTimer = setTimeout(() => setProgress(0), 180);
            timersRef.current.push(resetTimer);
        }, 160);
        timersRef.current.push(hideTimer);
    }, [clearTimers]);

    useEffect(() => {
        if (prevPathRef.current !== pathname) {
            prevPathRef.current = pathname;
            if (visibleRef.current) complete();
        }
    }, [pathname, complete]);

    useEffect(() => {
        const handleClick = (event: MouseEvent) => {
            if (
                event.defaultPrevented ||
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
            ) {
                return;
            }
            const target = event.target as HTMLElement | null;
            const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
            if (!anchor) return;
            if (
                anchor.target === '_blank' ||
                anchor.hasAttribute('download') ||
                anchor.getAttribute('aria-disabled') === 'true'
            ) {
                return;
            }
            const rawHref = anchor.getAttribute('href') || '';
            if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:')) {
                return;
            }
            try {
                const dest = new URL(anchor.href, window.location.href);
                if (dest.origin !== window.location.origin) return;
                if (dest.pathname === window.location.pathname) return;

                clearTimers();
                visibleRef.current = true;
                setVisible(true);
                setProgress(0.28);
                timersRef.current.push(setTimeout(() => setProgress(0.68), 140));
                timersRef.current.push(setTimeout(() => setProgress(0.86), 520));
                timersRef.current.push(setTimeout(() => complete(), 6000));
            } catch {
                // Ignore invalid URL
            }
        };

        document.addEventListener('click', handleClick, true);
        return () => {
            document.removeEventListener('click', handleClick, true);
            clearTimers();
        };
    }, [clearTimers, complete]);

    if (!visible && progress === 0) return null;

    return (
        <div
            aria-hidden="true"
            className={`pointer-events-none fixed inset-x-0 top-0 z-[100001] h-[2px] overflow-hidden transition-opacity duration-200 motion-reduce:hidden ${
                visible ? 'opacity-100' : 'opacity-0'
            }`}
        >
            <div
                className="h-full w-full origin-left bg-[#111827] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{ transform: `scaleX(${progress})` }}
            />
        </div>
    );
}
