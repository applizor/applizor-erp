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

interface ThumbDragState {
    startX: number;
    startScrollLeft: number;
}

/**
 * Wraps a horizontal Kanban column row with a synchronized top horizontal
 * scrollbar + left/right step buttons whenever columns overflow the viewport.
 *
 * The top thumb is custom-rendered (not a native OS scrollbar): macOS uses
 * overlay scrollbars that auto-hide until scrolling, so a native
 * `overflow-x` strip is invisible on MacBook trackpads while Windows shows
 * it permanently. A drawn track/thumb with pointer dragging behaves
 * identically on both platforms.
 */
export function KanbanBoardScroller({
    children,
    className = '',
    wrapperClassName = '',
    watchKey,
    ariaLabel,
    ariaBusy,
}: KanbanBoardScrollerProps) {
    const boardScrollRef = useRef<HTMLDivElement>(null);
    const trackRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<ThumbDragState | null>(null);

    const [scrollWidth, setScrollWidth] = useState(0);
    const [clientWidth, setClientWidth] = useState(0);
    const [scrollLeftPos, setScrollLeftPos] = useState(0);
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
        setClientWidth(cw);
        setScrollLeftPos(sl);
        setHasOverflow(sw > cw + 2);
        setCanScrollLeft(sl > 2);
        setCanScrollRight(sl + cw < sw - 2);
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

    const handleBoardScroll = () => {
        const board = boardScrollRef.current;
        if (!board) return;
        setScrollLeftPos(board.scrollLeft);
        setCanScrollLeft(board.scrollLeft > 2);
        setCanScrollRight(board.scrollLeft + board.clientWidth < board.scrollWidth - 2);
    };

    const scrollByStep = (direction: -1 | 1) => {
        const board = boardScrollRef.current;
        if (!board) return;
        board.scrollBy({ left: direction * 300, behavior: 'smooth' });
    };

    const maxScroll = Math.max(0, scrollWidth - clientWidth);
    const thumbWidthPct = scrollWidth > 0
        ? Math.min(100, Math.max(6, (clientWidth / scrollWidth) * 100))
        : 100;
    const thumbLeftPct = maxScroll > 0
        ? (scrollLeftPos / maxScroll) * (100 - thumbWidthPct)
        : 0;
    const scrollPercent = maxScroll > 0 ? Math.round((scrollLeftPos / maxScroll) * 100) : 0;

    const applyThumbDrag = useCallback((clientX: number) => {
        const board = boardScrollRef.current;
        const track = trackRef.current;
        const drag = dragRef.current;
        if (!board || !track || !drag) return;

        const trackWidth = track.getBoundingClientRect().width;
        const maxBoardScroll = board.scrollWidth - board.clientWidth;
        if (trackWidth <= 0 || maxBoardScroll <= 0) return;

        const thumbWidthPx = trackWidth * (board.clientWidth / board.scrollWidth);
        const maxThumbTravel = Math.max(1, trackWidth - thumbWidthPx);
        const next = drag.startScrollLeft + ((clientX - drag.startX) / maxThumbTravel) * maxBoardScroll;
        board.scrollLeft = Math.min(maxBoardScroll, Math.max(0, next));
    }, []);

    const handleThumbPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        const board = boardScrollRef.current;
        if (!board) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = { startX: event.clientX, startScrollLeft: board.scrollLeft };
    };

    const handleThumbPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
        if (!dragRef.current) return;
        applyThumbDrag(event.clientX);
    };

    const endThumbDrag = (event: React.PointerEvent<HTMLDivElement>) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
        dragRef.current = null;
    };

    const handleTrackPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        // Thumb handles its own pointerdown; this only covers clicks on the track itself.
        if (event.target !== event.currentTarget) return;
        const board = boardScrollRef.current;
        const track = trackRef.current;
        if (!board || !track) return;

        const rect = track.getBoundingClientRect();
        if (rect.width <= 0) return;
        const ratio = (event.clientX - rect.left) / rect.width;
        const maxBoardScroll = board.scrollWidth - board.clientWidth;
        board.scrollLeft = Math.min(
            maxBoardScroll,
            Math.max(0, ratio * board.scrollWidth - board.clientWidth / 2),
        );
    };

    const handleThumbKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        const board = boardScrollRef.current;
        if (!board) return;
        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            scrollByStep(-1);
        } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            scrollByStep(1);
        } else if (event.key === 'Home') {
            event.preventDefault();
            board.scrollTo({ left: 0, behavior: 'smooth' });
        } else if (event.key === 'End') {
            event.preventDefault();
            board.scrollTo({ left: board.scrollWidth, behavior: 'smooth' });
        }
    };

    return (
        <div className={`flex flex-col min-h-0 ${wrapperClassName}`}>
            {hasOverflow && (
                <div
                    className="flex items-center gap-1.5 mb-1.5 px-0.5 shrink-0"
                    role="region"
                    aria-label="Board horizontal scroll"
                >
                    <button
                        type="button"
                        onClick={() => scrollByStep(-1)}
                        disabled={!canScrollLeft}
                        aria-label="Scroll board left"
                        className="h-5 w-5 rounded border border-slate-200/80 bg-white/85 text-slate-500 hover:text-slate-900 hover:bg-white disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center transition-colors shrink-0"
                    >
                        <ChevronLeft size={11} aria-hidden="true" />
                    </button>

                    <div
                        className="group relative flex-1 py-1.5 flex items-center cursor-pointer"
                        onPointerDown={handleTrackPointerDown}
                    >
                        <div
                            ref={trackRef}
                            onPointerDown={handleTrackPointerDown}
                            className="relative h-1 group-hover:h-1.5 w-full rounded-full bg-slate-200/70 transition-[height] duration-150"
                        >
                            <div
                                role="scrollbar"
                                aria-label="Board horizontal scroll position"
                                aria-controls={ariaLabel}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={scrollPercent}
                                aria-orientation="horizontal"
                                tabIndex={0}
                                onPointerDown={handleThumbPointerDown}
                                onPointerMove={handleThumbPointerMove}
                                onPointerUp={endThumbDrag}
                                onPointerCancel={endThumbDrag}
                                onKeyDown={handleThumbKeyDown}
                                style={{ width: `${thumbWidthPct}%`, left: `${thumbLeftPct}%` }}
                                className="absolute top-0 h-full rounded-full bg-slate-400/75 group-hover:bg-slate-500/85 active:bg-slate-600 cursor-grab active:cursor-grabbing touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-slate-500/60 focus-visible:ring-offset-1 transition-colors"
                            >
                                <span aria-hidden="true" className="absolute -inset-y-1.5 inset-x-0" />
                            </div>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => scrollByStep(1)}
                        disabled={!canScrollRight}
                        aria-label="Scroll board right"
                        className="h-5 w-5 rounded border border-slate-200/80 bg-white/85 text-slate-500 hover:text-slate-900 hover:bg-white disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center transition-colors shrink-0"
                    >
                        <ChevronRight size={11} aria-hidden="true" />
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
