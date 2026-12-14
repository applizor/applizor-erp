'use client';

import React from 'react';
import { ArrowRightLeft } from 'lucide-react';

export interface KanbanMoveOption {
    value: string;
    label: string;
}

interface KanbanMoveSelectProps {
    /** Accessible name describing the move, e.g. `Move "Acme Corp" to stage`. */
    label: string;
    /** Current stage/status value. */
    value: string;
    options: KanbanMoveOption[];
    onChange: (value: string) => void;
    disabled?: boolean;
    className?: string;
}

/**
 * Keyboard-accessible alternative to drag-and-drop on kanban cards.
 *
 * A native <select> is intentional: it is fully operable with the keyboard,
 * announced correctly by screen readers, and needs no extra popover plumbing.
 * Rendered visually as a small, low-contrast control so it does not compete
 * with the card content (no visual redesign of the board itself).
 *
 * Pointer/mouse events are stopped from bubbling so interacting with the
 * control does not open the card or start a drag on the wrapping Draggable.
 */
export function KanbanMoveSelect({
    label,
    value,
    options,
    onChange,
    disabled = false,
    className = '',
}: KanbanMoveSelectProps) {
    const handleChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
        const next = event.target.value;
        if (next !== value) onChange(next);
    };

    const stop = (event: React.SyntheticEvent) => event.stopPropagation();

    return (
        <label
            className={`inline-flex items-center gap-1 text-[9px] font-bold text-slate-400 ${className}`}
            onMouseDown={stop}
            onPointerDown={stop}
            onClick={stop}
            onTouchStart={stop}
        >
            <ArrowRightLeft size={10} aria-hidden="true" className="shrink-0 opacity-70" />
            <select
                value={value}
                onChange={handleChange}
                disabled={disabled}
                aria-label={label}
                onMouseDown={stop}
                onPointerDown={stop}
                onClick={stop}
                onTouchStart={stop}
                className="max-w-[110px] cursor-pointer rounded border border-slate-200 bg-white/80 px-1 py-0.5 text-[9px] font-bold uppercase tracking-wide text-slate-500 hover:border-primary-300 hover:text-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
                {options.map((option) => (
                    <option key={option.value} value={option.value}>
                        {option.label}
                    </option>
                ))}
            </select>
        </label>
    );
}
