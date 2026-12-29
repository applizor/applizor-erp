"use client"

import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, Check, X } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';

export interface MultiSelectOption {
    label: string;
    value: string;
    description?: string;
}

interface MultiSelectProps {
    options: MultiSelectOption[];
    value: string[];
    onChange: (value: string[]) => void;
    placeholder?: string;
    label?: string;
    error?: string;
    disabled?: boolean;
    className?: string;
    align?: 'left' | 'right';
    /** Accessible name for the trigger when the visible label is not programmatically associated. */
    ariaLabel?: string;
}

const isTouchDevice = () => {
    if (typeof window === 'undefined') return false;
    return (
        window.matchMedia('(pointer: coarse)').matches ||
        'ontouchstart' in window ||
        navigator.maxTouchPoints > 0 ||
        window.innerWidth < 768
    );
};

export const MultiSelect: React.FC<MultiSelectProps> = ({
    options,
    value = [],
    onChange,
    placeholder = 'Select options',
    label,
    error,
    disabled = false,
    className = '',
    align = 'left',
    ariaLabel,
}) => {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';

    const [isOpen, setIsOpen] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const containerRef = useRef<HTMLDivElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);

    const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties>({});
    const dropdownRef = useRef<HTMLDivElement>(null);

    const selectedOptions = options.filter(opt => value.includes(opt.value));

    const filteredOptions = options.filter(opt =>
        opt.label.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (opt.description && opt.description.toLowerCase().includes(searchTerm.toLowerCase()))
    );

    const updatePosition = () => {
        if (!containerRef.current) return;
        const rect = containerRef.current.getBoundingClientRect();

        // If trigger is scrolled completely out of viewport, close dropdown
        if (rect.bottom < -50 || rect.top > window.innerHeight + 50) {
            setIsOpen(false);
            return;
        }

        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;

        const measuredHeight = dropdownRef.current ? dropdownRef.current.offsetHeight : 0;
        const dropdownHeight = measuredHeight > 0 ? measuredHeight : 240;

        const targetWidth = Math.max(rect.width, 240);
        const finalWidth = Math.min(targetWidth, viewportWidth - 16);

        // Vertical collision: flip above if not enough room below and more room above
        const spaceBelow = viewportHeight - rect.bottom;
        const spaceAbove = rect.top;
        const showAbove = spaceBelow < Math.min(dropdownHeight + 8, 260) && spaceAbove > spaceBelow;

        const top = showAbove
            ? Math.max(8, rect.top - dropdownHeight - 4)
            : rect.bottom + 4;

        const maxHeight = showAbove
            ? Math.min(260, Math.max(120, spaceAbove - 16))
            : Math.min(260, Math.max(120, spaceBelow - 16));

        let left = align === 'right' ? rect.right - finalWidth : rect.left;

        if (left + finalWidth > viewportWidth - 8) {
            left = viewportWidth - finalWidth - 8;
        }
        if (left < 8) {
            left = 8;
        }

        setDropdownStyle({
            position: 'fixed',
            top: `${top}px`,
            left: `${left}px`,
            width: `${finalWidth}px`,
            maxHeight: `${maxHeight}px`,
            zIndex: 1000000,
        });
    };

    useEffect(() => {
        if (!isOpen) return;

        updatePosition();
        const animId = requestAnimationFrame(updatePosition);

        const handleScroll = (event: Event) => {
            // Do not close or reposition if user is scrolling inside the dropdown options list
            if (dropdownRef.current && dropdownRef.current.contains(event.target as Node)) {
                return;
            }
            updatePosition();
        };

        const handleResize = () => {
            updatePosition();
        };

        const handleOutsideAction = (event: MouseEvent | TouchEvent) => {
            const target = event.target as Node;
            if (
                containerRef.current &&
                !containerRef.current.contains(target) &&
                dropdownRef.current &&
                !dropdownRef.current.contains(target)
            ) {
                setIsOpen(false);
            }
        };

        window.addEventListener('scroll', handleScroll, true);
        window.addEventListener('resize', handleResize);
        document.addEventListener('mousedown', handleOutsideAction);
        document.addEventListener('touchstart', handleOutsideAction, { passive: true });

        return () => {
            cancelAnimationFrame(animId);
            window.removeEventListener('scroll', handleScroll, true);
            window.removeEventListener('resize', handleResize);
            document.removeEventListener('mousedown', handleOutsideAction);
            document.removeEventListener('touchstart', handleOutsideAction);
        };
    }, [isOpen, align]);

    useEffect(() => {
        if (isOpen && searchInputRef.current) {
            // Only auto-focus on non-touch devices to avoid virtual keyboard flash on mobile
            if (!isTouchDevice()) {
                searchInputRef.current.focus();
            }
        }
        if (!isOpen) {
            setSearchTerm('');
        }
    }, [isOpen]);

    const handleToggle = () => {
        if (!disabled) {
            if (!isOpen) {
                updatePosition();
            }
            setIsOpen(prev => !prev);
        }
    };

    const handleOptionToggle = (optionValue: string) => {
        const newValue = value.includes(optionValue)
            ? value.filter(v => v !== optionValue)
            : [...value, optionValue];
        onChange(newValue);
    };

    const handleRemove = (e: React.MouseEvent, optionValue: string) => {
        e.stopPropagation();
        onChange(value.filter(v => v !== optionValue));
    };

    return (
        <div className={`relative ${className}`} ref={containerRef}>
            {label && (
                <label className="ent-label mb-1.5 block">
                    {label}
                </label>
            )}

            <div
                onClick={handleToggle}
                onKeyDown={(e) => {
                    if (disabled) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleToggle();
                    } else if (e.key === 'Escape' && isOpen) {
                        setIsOpen(false);
                    }
                }}
                role="button"
                tabIndex={disabled ? -1 : 0}
                aria-haspopup="listbox"
                aria-expanded={isOpen}
                aria-disabled={disabled}
                aria-label={ariaLabel}
                className={`
                    flex items-center justify-between w-full min-h-[38px] px-3 py-1.5
                    bg-white/85 border rounded-lg transition-[border-color,box-shadow,background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.992] disabled:active:scale-100 cursor-pointer
                    ${isOpen ? 'border-[#111827] bg-white ring-[3px] ring-slate-900/[0.08]' : 'border-slate-900/[0.09]'}
                    ${disabled ? 'opacity-60 cursor-not-allowed bg-slate-100/70' : 'hover:border-slate-900/[0.16] hover:bg-white'}
                    ${error ? 'border-rose-500' : ''}
                    ${isGlass ? 'glass-input' : ''}
                `}
            >
                <div className="flex flex-wrap gap-1.5 items-center flex-1 pr-2">
                    {selectedOptions.length > 0 ? (
                        selectedOptions.map(option => (
                            <span
                                key={option.value}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 bg-[#eef2f6] text-[11.5px] font-medium text-[#334155] rounded-md hover:bg-[#e2e8f0] hover:text-[#0f172a] transition-colors${isGlass ? ' glass-badge' : ''}`}
                            >
                                {option.label}
                                <button
                                    type="button"
                                    onClick={(e) => handleRemove(e, option.value)}
                                    aria-label={`Remove ${option.label}`}
                                    className="p-0.5 hover:bg-slate-300/70 rounded-full transition-colors"
                                >
                                    <X className="w-2.5 h-2.5" aria-hidden="true" />
                                </button>
                            </span>
                        ))
                    ) : (
                        <span className={`text-[13px] ${isGlass ? 'text-[color:var(--glass-text-muted)]' : 'text-[#667085]'} font-normal`}>
                            {placeholder}
                        </span>
                    )}
                </div>
                <ChevronDown className={`w-3.5 h-3.5 ${isGlass ? 'text-[color:var(--glass-text-muted)]' : 'text-[#667085]'} shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${isOpen ? 'rotate-180' : ''}`} />
            </div>

            {isOpen && createPortal(
                <div
                    ref={dropdownRef}
                    style={dropdownStyle}
                    className={`bg-white/[0.97] border border-white rounded-xl shadow-[0_20px_48px_-14px_rgba(15,23,42,0.2),0_4px_12px_-4px_rgba(15,23,42,0.08)] animate-fluent-popover origin-top overflow-hidden flex flex-col${isGlass ? ' glass-overlay' : ''}`}
                >
                    <div className="p-2 border-b border-slate-900/[0.06] flex items-center gap-2 sticky top-0 bg-white/90 shrink-0">
                        <Search className="w-3.5 h-3.5 text-[#667085] ml-1 shrink-0" />
                        <input
                            ref={searchInputRef}
                            type="text"
                            aria-label="Search options"
                            className="w-full text-[13px] font-normal placeholder:text-[#98a2b3] focus:outline-none bg-transparent"
                            placeholder="Search..."
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            onClick={(e) => e.stopPropagation()}
                            onTouchStart={(e) => e.stopPropagation()}
                        />
                        {searchTerm && (
                            <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setSearchTerm(''); }}
                                className="p-1 hover:bg-[#f2f4f7] rounded-full shrink-0"
                            >
                                <X className="w-3 h-3 text-[#667085]" />
                            </button>
                        )}
                    </div>

                    <div className="overflow-y-auto py-1 scrollbar-thin scrollbar-thumb-slate-200 flex-1 overscroll-contain">
                        {filteredOptions.length > 0 ? (
                            filteredOptions.map((option) => (
                                <button
                                    key={option.value}
                                    type="button"
                                    onClick={() => handleOptionToggle(option.value)}
                                    className={`
                                        flex items-center justify-between w-full px-3 py-2 text-left transition-colors cursor-pointer rounded-lg mx-1
                                        ${value.includes(option.value) ? 'bg-[#f1f5f9]' : 'hover:bg-[#f8fafc]'}
                                    `}
                                    style={{ width: 'calc(100% - 8px)' }}
                                >
                                    <div className="flex flex-col gap-0.5 pointer-events-none text-left">
                                        <span className={`text-[13px] font-medium ${value.includes(option.value) ? 'text-[#0f172a]' : 'text-[#334155]'}`}>
                                            {option.label}
                                        </span>
                                        {option.description && (
                                            <span className="text-[11.5px] text-[#64748b] font-normal">
                                                {option.description}
                                            </span>
                                        )}
                                    </div>
                                    <div className={`
                                        w-4 h-4 rounded-md border flex items-center justify-center transition-[background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] shrink-0 ml-2
                                        ${value.includes(option.value) ? 'bg-[#111827] border-[#111827] scale-100' : 'bg-white border-slate-300'}
                                    `}>
                                        {value.includes(option.value) && <Check className="w-2.5 h-2.5 text-white" />}
                                    </div>
                                </button>
                            ))
                        ) : (
                            <div className="px-3 py-5 text-center text-[12px] text-[#667085] font-normal">
                                No results found
                            </div>
                        )}
                    </div>
                </div>,
                document.body
            )}

            {error && <span className="text-[11.5px] text-rose-600 font-medium mt-1 block">{error}</span>}
        </div>
    );
};
