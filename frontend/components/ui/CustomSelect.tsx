"use client"

import React, { useState, useRef, useEffect, useId, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, Check, X } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';

export interface SelectOption {
    label: string;
    value: string;
    description?: string;
    icon?: React.ReactNode;
}

interface CustomSelectProps {
    options: SelectOption[];
    value?: string;
    onChange: (value: string) => void;
    placeholder?: string;
    label?: string;
    error?: string;
    disabled?: boolean;
    searchable?: boolean;
    className?: string;
    align?: 'left' | 'right';
    portal?: boolean;
    leftIcon?: React.ReactNode;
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

export const CustomSelect: React.FC<CustomSelectProps> = ({
    options,
    value,
    onChange,
    placeholder = 'Select an option',
    label,
    error,
    disabled = false,
    searchable = true,
    className = '',
    align = 'left',
    portal = true,
    leftIcon,
    ariaLabel,
}) => {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';

    const [isOpen, setIsOpen] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    // Roving keyboard highlight inside the open listbox (independent of the
    // committed `value`, which only changes on Enter/click).
    const [activeIndex, setActiveIndex] = useState(-1);
    const containerRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const optionRefs = useRef<(HTMLDivElement | null)[]>([]);

    const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties>({});
    const dropdownRef = useRef<HTMLDivElement>(null);

    const baseId = useId();
    const triggerId = `${baseId}-trigger`;
    const listboxId = `${baseId}-listbox`;
    const errorId = `${baseId}-error`;

    const selectedOption = options.find(opt => opt.value === value);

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
        if (isOpen && searchable && searchInputRef.current) {
            // Only auto-focus on non-touch devices to avoid virtual keyboard flash on mobile
            if (!isTouchDevice()) {
                searchInputRef.current.focus();
            }
        }
        if (!isOpen) {
            setSearchTerm('');
            setActiveIndex(-1);
        }
    }, [isOpen, searchable]);

    // Keep the highlighted option scrolled into view while navigating by keyboard.
    useEffect(() => {
        if (!isOpen || activeIndex < 0) return;
        optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
    }, [activeIndex, isOpen]);

    const openDropdown = useCallback(() => {
        if (disabled) return;
        updatePosition();
        setIsOpen(true);
        // Start the keyboard highlight on the selected option (or the first one).
        const selectedIndex = filteredOptions.findIndex(opt => opt.value === value);
        setActiveIndex(selectedIndex >= 0 ? selectedIndex : (filteredOptions.length ? 0 : -1));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [disabled, value, options.length]);

    const closeDropdown = useCallback((restoreFocus = true) => {
        setIsOpen(false);
        if (restoreFocus) {
            // Restore focus to the trigger so keyboard users never lose their place.
            requestAnimationFrame(() => triggerRef.current?.focus());
        }
    }, []);

    const handleToggle = () => {
        if (disabled) return;
        if (isOpen) {
            closeDropdown(false);
        } else {
            openDropdown();
        }
    };

    const handleSelect = (optionValue: string) => {
        onChange(optionValue);
        closeDropdown();
    };

    /** Shared key handling for the trigger and the in-dropdown search field. */
    const handleListKeyDown = (event: React.KeyboardEvent) => {
        if (!isOpen) {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                openDropdown();
            }
            return;
        }

        switch (event.key) {
            case 'ArrowDown':
                event.preventDefault();
                setActiveIndex(prev => (filteredOptions.length ? (prev + 1) % filteredOptions.length : -1));
                break;
            case 'ArrowUp':
                event.preventDefault();
                setActiveIndex(prev => (filteredOptions.length ? (prev - 1 + filteredOptions.length) % filteredOptions.length : -1));
                break;
            case 'Home':
                event.preventDefault();
                setActiveIndex(filteredOptions.length ? 0 : -1);
                break;
            case 'End':
                event.preventDefault();
                setActiveIndex(filteredOptions.length ? filteredOptions.length - 1 : -1);
                break;
            case 'Enter': {
                event.preventDefault();
                const option = filteredOptions[activeIndex];
                if (option) handleSelect(option.value);
                break;
            }
            case 'Escape':
                event.preventDefault();
                closeDropdown();
                break;
            case 'Tab':
                // Tab moves focus naturally; just retire the popover.
                closeDropdown(false);
                break;
            case ' ':
                // Space types a space in the search field, but activates the
                // highlighted option when the trigger itself has focus.
                if (event.target === triggerRef.current) {
                    event.preventDefault();
                    const option = filteredOptions[activeIndex];
                    if (option) handleSelect(option.value);
                }
                break;
        }
    };

    const activeOption = filteredOptions[activeIndex];
    const activeOptionId = activeOption ? `${baseId}-option-${activeOption.value}` : undefined;

    const dropdown = (
        <div
            ref={dropdownRef}
            data-select-portal="true"
            style={dropdownStyle}
            className={`bg-white/[0.97] border border-white rounded-xl shadow-[0_20px_48px_-14px_rgba(15,23,42,0.2),0_4px_12px_-4px_rgba(15,23,42,0.08)] animate-fluent-popover origin-top overflow-hidden flex flex-col${isGlass ? ' glass-overlay' : ''}`}
        >
            {searchable && (
                <div className="p-2 border-b border-slate-900/[0.06] flex items-center gap-2 sticky top-0 bg-white/90 shrink-0">
                    <Search className="w-3.5 h-3.5 text-slate-500 ml-1 shrink-0" aria-hidden="true" />
                    <input
                        ref={searchInputRef}
                        type="text"
                        className="w-full text-[13px] font-normal placeholder:text-slate-400 focus:outline-none bg-transparent"
                        placeholder="Search..."
                        aria-label="Search options"
                        aria-controls={listboxId}
                        aria-activedescendant={activeOptionId}
                        value={searchTerm}
                        onChange={(e) => { setSearchTerm(e.target.value); setActiveIndex(0); }}
                        onKeyDown={handleListKeyDown}
                        onClick={(e) => e.stopPropagation()}
                        onTouchStart={(e) => e.stopPropagation()}
                    />
                    {searchTerm && (
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setSearchTerm(''); setActiveIndex(0); }}
                            aria-label="Clear search"
                            className="p-1 hover:bg-slate-100 rounded-full shrink-0"
                        >
                            <X className="w-3 h-3 text-slate-500" aria-hidden="true" />
                        </button>
                    )}
                </div>
            )}

            <div
                id={listboxId}
                role="listbox"
                aria-label={label || ariaLabel || placeholder}
                className="overflow-y-auto py-1 scrollbar-thin scrollbar-thumb-slate-200 flex-1 overscroll-contain"
            >
                {filteredOptions.length > 0 ? (
                    filteredOptions.map((option, index) => (
                        <div
                            key={option.value}
                            id={`${baseId}-option-${option.value}`}
                            ref={(node) => { optionRefs.current[index] = node; }}
                            role="option"
                            aria-selected={value === option.value}
                            tabIndex={-1}
                            onMouseEnter={() => setActiveIndex(index)}
                            onClick={() => handleSelect(option.value)}
                            className={`
                                flex items-center justify-between w-full px-3 py-2 text-left transition-colors cursor-pointer rounded-lg mx-1
                                ${index === activeIndex ? 'bg-[#f1f5f9] text-[#0f172a]' : value === option.value ? 'bg-[#f8fafc] text-[#0f172a]' : 'text-[#334155] hover:bg-[#f8fafc]'}
                            `}
                            style={{ width: 'calc(100% - 8px)' }}
                        >
                            <div className="flex flex-col gap-0.5 overflow-hidden min-w-0 pr-1">
                                <div className="flex items-start gap-2 min-w-0">
                                    {option.icon && option.icon}
                                    <span
                                        className="text-[13px] font-medium text-slate-800 break-words whitespace-normal leading-snug"
                                        title={option.label}
                                    >
                                        {option.label}
                                    </span>
                                </div>
                                {option.description && (
                                    <span className="text-[11.5px] text-slate-500 font-normal break-words whitespace-normal">
                                        {option.description}
                                    </span>
                                )}
                            </div>
                            {value === option.value && (
                                <Check className="w-4 h-4 text-[#111827] shrink-0 ml-2" aria-hidden="true" />
                            )}
                        </div>
                    ))
                ) : (
                    <div className="px-3 py-5 text-center text-[12px] text-slate-500 font-normal">
                        No results found
                    </div>
                )}
            </div>
        </div>
    );

    return (
        <div className={`relative ${className}`} ref={containerRef}>
            {label && (
                <label htmlFor={triggerId} className="ent-label mb-1.5 block">
                    {label}
                </label>
            )}

            <button
                ref={triggerRef}
                id={triggerId}
                type="button"
                onClick={handleToggle}
                onKeyDown={handleListKeyDown}
                disabled={disabled}
                role="combobox"
                aria-haspopup="listbox"
                aria-label={ariaLabel || (!label ? (selectedOption?.label || placeholder) : undefined)}
                aria-expanded={isOpen}
                aria-controls={isOpen ? listboxId : undefined}
                aria-activedescendant={isOpen && !searchable ? activeOptionId : undefined}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                className={`
                    flex items-center justify-between w-full h-9 px-3 py-2
                    bg-white/85 border rounded-lg text-[13px] font-normal transition-[border-color,box-shadow,background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.992] disabled:active:scale-100
                    focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/15 focus-visible:border-[#111827]
                    ${isOpen ? 'border-[#111827] bg-white ring-[3px] ring-slate-900/[0.08]' : 'border-slate-900/[0.09]'}
                    ${disabled ? 'opacity-60 cursor-not-allowed bg-slate-100/70 text-slate-500' : 'hover:border-slate-900/[0.16] hover:bg-white'}
                    ${error ? 'border-rose-500' : ''}
                    ${isGlass ? 'glass-input' : ''}
                    ${isGlass ? 'text-[color:var(--glass-text)]' : 'text-[#0f172a]'}
                `}
            >
                <div className="flex items-center gap-2 min-w-0 flex-1 text-left">
                    {leftIcon && leftIcon}
                    <span
                        className={`block truncate ${!selectedOption ? (isGlass ? 'text-[color:var(--glass-text-muted)] font-medium' : 'text-slate-500 font-medium') : ''}`}
                        title={selectedOption?.label || undefined}
                    >
                        {selectedOption ? selectedOption.label : placeholder}
                    </span>
                </div>
                <ChevronDown className={`w-3.5 h-3.5 ${isGlass ? 'text-[color:var(--glass-text-muted)]' : 'text-slate-500'} transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>

            {isOpen && (portal ? createPortal(dropdown, document.body) : dropdown)}

            {error && <span id={errorId} className="text-[11.5px] text-rose-600 font-medium mt-1 block">{error}</span>}
        </div>
    );
};
