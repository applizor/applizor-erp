'use client';

import React, { useId, useRef } from 'react';
import { UploadCloud, FileText, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface FilePickerButtonProps {
    id?: string;
    accept?: string;
    file?: File | null;
    fileName?: string | null;
    onFileSelect: (file: File | null) => void;
    disabled?: boolean;
    variant?: 'inline' | 'dropzone';
    buttonLabel?: string;
    placeholder?: string;
    helperText?: string;
    className?: string;
    ariaLabel?: string;
}

/**
 * Sleek frosted file picker & dropzone matching ui-library.html Section 04.
 * Replaces raw browser `<input type="file">` (`[Choose file] No file chosen`).
 */
export function FilePickerButton({
    id,
    accept,
    file,
    fileName,
    onFileSelect,
    disabled = false,
    variant = 'inline',
    buttonLabel = 'Choose file',
    placeholder = 'No file selected',
    helperText,
    className,
    ariaLabel,
}: FilePickerButtonProps) {
    const generatedId = useId();
    const inputId = id || generatedId;
    const inputRef = useRef<HTMLInputElement>(null);

    const activeName = file?.name || fileName || '';
    const activeSize =
        file && typeof file.size === 'number'
            ? file.size >= 1024 * 1024
                ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
                : `${Math.max(1, Math.round(file.size / 1024))} KB`
            : null;

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const picked = e.target.files?.[0] || null;
        onFileSelect(picked);
    };

    const handleClear = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (inputRef.current) inputRef.current.value = '';
        onFileSelect(null);
    };

    if (variant === 'dropzone') {
        return (
            <div className={cn('w-full', className)}>
                <input
                    ref={inputRef}
                    id={inputId}
                    type="file"
                    accept={accept}
                    disabled={disabled}
                    aria-label={ariaLabel || buttonLabel}
                    onChange={handleChange}
                    className="sr-only"
                />
                <label
                    htmlFor={inputId}
                    className={cn(
                        'flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-900/[0.16] bg-[#f8fafc]/85 px-4 py-4 text-center transition-colors',
                        disabled
                            ? 'cursor-not-allowed opacity-60'
                            : 'cursor-pointer hover:border-[#111827] hover:bg-white'
                    )}
                >
                    <span className="mb-2 flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#111827] shadow-[var(--shadow-pill)]">
                        <UploadCloud size={16} aria-hidden="true" />
                    </span>
                    <span className="max-w-full truncate text-[12.5px] font-semibold text-[#0f172a]">
                        {activeName || buttonLabel}
                    </span>
                    <span className="mt-0.5 text-[11px] text-[#64748b]">
                        {activeSize ? `${activeSize} · click to replace` : helperText || 'Click to browse file'}
                    </span>
                </label>
                {activeName && !disabled && (
                    <div className="mt-1.5 flex justify-end">
                        <button
                            type="button"
                            onClick={handleClear}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#be123c] hover:underline"
                        >
                            <X size={11} aria-hidden="true" /> Remove selection
                        </button>
                    </div>
                )}
            </div>
        );
    }

    return (
        <div className={cn('w-full', className)}>
            <input
                ref={inputRef}
                id={inputId}
                type="file"
                accept={accept}
                disabled={disabled}
                aria-label={ariaLabel || buttonLabel}
                onChange={handleChange}
                className="sr-only"
            />
            <label
                htmlFor={inputId}
                className={cn(
                    'flex items-center justify-between gap-2.5 rounded-lg border border-dashed border-slate-900/[0.16] bg-[#f8fafc]/90 px-3 py-2 transition-colors',
                    disabled
                        ? 'cursor-not-allowed opacity-60'
                        : 'cursor-pointer hover:border-[#111827] hover:bg-white'
                )}
            >
                <span className="flex min-w-0 flex-1 items-center gap-2">
                    <FileText size={14} className="shrink-0 text-[#64748b]" aria-hidden="true" />
                    <span
                        className={cn(
                            'truncate text-[12px]',
                            activeName ? 'font-medium text-[#0f172a]' : 'text-[#64748b]'
                        )}
                        title={activeName || undefined}
                    >
                        {activeName ? `${activeName}${activeSize ? ` (${activeSize})` : ''}` : placeholder}
                    </span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                    {activeName && !disabled && (
                        <button
                            type="button"
                            onClick={handleClear}
                            aria-label="Clear selected file"
                            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[#64748b] hover:bg-[#fdecec] hover:text-[#be123c]"
                        >
                            <X size={12} aria-hidden="true" />
                        </button>
                    )}
                    <span className="btn-secondary h-7 px-2.5 text-[11.5px] whitespace-nowrap">
                        {activeName ? 'Change' : buttonLabel}
                    </span>
                </span>
            </label>
            {helperText && (
                <p className="mt-1 text-[11px] text-[#64748b]">{helperText}</p>
            )}
        </div>
    );
}
