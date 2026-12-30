'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface KanbanBoardScrollerProps {
    children: React.ReactNode;
    className?: string;
    wrapperClassName?: string;
    /** Triggers width recalculation when columns change or async data finishes loading. */
    watchKey?: string | number;
    ariaLabel?: string;
    ariaBusy?: boolean;
}

/**
 * Wraps a horizontal Kanban column row with a synchronized top horizontal
 * scrollbar + left/right step buttons whenever columns overflow the viewport.
 */
export function KanbanBoardScroller({
    children,
    className = '',
    wrapperClassName = '',
    watchKey,
    ariaLabel,
    ariaBusy,
}: KanbanBoardScrollerProps) {
    const topScrollRef = useRef<HTMLDivElement>(null);
    const boardScrollRef = useRef<HTMLDivElement>(null);
    const syncingFromRef = useRef<'top' | 'board' | null>(null);

    const [scrollWidth, setScrollWidth] = useState(0);
    const [hasOverflow, setHasOverflow] = useState(false);
    const [canScrollLeft, setCanScrollLeft] = useState(false);
    const [canScrollRight, setCanScrollRight] = useState(false);

    const updateScrollMetrics = useCallback(() => {
        const board = boardScrollRef.current;
        if (!board) return;
        const sw = board.scrollWidth;
        const cw = board.clientWidth;
        const sl = board.scrollLeft;
        setScrollWidth(sw);
        setHasOverflow(sw > cw + 2);
        setCanScrollLeft(sl > 2);
        setCanScrollRight(sl + cw < sw - 2);
        if (topScrollRef.current && syncingFromRef.current !== 'top') {
            topScrollRef.current.scrollLeft = sl;
        }
    }, []);

    useEffect(() => {
        const board = boardScrollRef.current;
        if (!board) return;

        updateScrollMetrics();

        const ro = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(() => updateScrollMetrics())
            : null;
        ro?.observe(board);
        Array.from(board.children).forEach((child) => ro?.observe(child));

        const mo = typeof MutationObserver !== 'undefined'
            ? new MutationObserver(() => {
                updateScrollMetrics();
                Array.from(board.children).forEach((child) => ro?.observe(child));
            })
            : null;
        mo?.observe(board, { childList: true });

        window.addEventListener('resize', updateScrollMetrics);
        return () => {
            ro?.disconnect();
            mo?.disconnect();
            window.removeEventListener('resize', updateScrollMetrics);
        };
    }, [updateScrollMetrics, watchKey]);

    const handleTopScroll = () => {
        const top = topScrollRef.current;
        const board = boardScrollRef.current;
        if (!top || !board) return;
        if (syncingFromRef.current === 'board') {
            syncingFromRef.current = null;
            return;
        }
        syncingFromRef.current = 'top';
        board.scrollLeft = top.scrollLeft;
        setCanScrollLeft(top.scrollLeft > 2);
        setCanScrollRight(top.scrollLeft + board.clientWidth < board.scrollWidth - 2);
        requestAnimationFrame(() => {
            if (syncingFromRef.current === 'top') syncingFromRef.current = null;
        });
    };

    const handleBoardScroll = () => {
        const top = topScrollRef.current;
        const board = boardScrollRef.current;
        if (!board) return;
        if (syncingFromRef.current === 'top') {
            syncingFromRef.current = null;
            return;
        }
        if (top) {
            syncingFromRef.current = 'board';
            top.scrollLeft = board.scrollLeft;
        }
        setCanScrollLeft(board.scrollLeft > 2);
        setCanScrollRight(board.scrollLeft + board.clientWidth < board.scrollWidth - 2);
        requestAnimationFrame(() => {
            if (syncingFromRef.current === 'board') syncingFromRef.current = null;
        });
    };

    const scrollByStep = (direction: -1 | 1) => {
        const board = boardScrollRef.current;
        if (!board) return;
        board.scrollBy({ left: direction * 300, behavior: 'smooth' });
    };

    return (
        <div className={`flex flex-col min-h-0 ${wrapperClassName}`}>
            {hasOverflow && (
                <div
                    className="flex items-center gap-2 mb-2 px-1 shrink-0"
                    role="region"
                    aria-label="Board horizontal scroll"
                >
                    <button
                        type="button"
                        onClick={() => scrollByStep(-1)}
                        disabled={!canScrollLeft}
                        aria-label="Scroll board left"
                        className="h-6 w-6 rounded-md border border-slate-200/90 bg-white/90 text-slate-600 hover:text-slate-900 hover:bg-white disabled:opacity-35 disabled:pointer-events-none flex items-center justify-center shadow-sm transition-colors shrink-0"
                    >
                        <ChevronLeft size={13} aria-hidden="true" />
                    </button>

                    <div
                        ref={topScrollRef}
                        onScroll={handleTopScroll}
                        className="kanban-top-scrollbar flex-1 py-0.5 rounded-full"
                        aria-label="Top horizontal board scrollbar"
                    >
                        <div style={{ width: `${scrollWidth}px`, height: '1px' }} />
                    </div>

                    <button
                        type="button"
                        onClick={() => scrollByStep(1)}
                        disabled={!canScrollRight}
                        aria-label="Scroll board right"
                        className="h-6 w-6 rounded-md border border-slate-200/90 bg-white/90 text-slate-600 hover:text-slate-900 hover:bg-white disabled:opacity-35 disabled:pointer-events-none flex items-center justify-center shadow-sm transition-colors shrink-0"
                    >
                        <ChevronRight size={13} aria-hidden="true" />
                    </button>
                </div>
            )}

            <div
                ref={boardScrollRef}
                onScroll={handleBoardScroll}
                aria-label={ariaLabel}
                aria-busy={ariaBusy}
                className={className}
            >
                {children}
            </div>
        </div>
    );
}
