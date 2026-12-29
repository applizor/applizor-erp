'use client';

/**
 * Responsive Key-Value Editor (Params, Headers, Form-Data, URL-Encoded).
 * Fixes:
 * - Mobile 320px responsive stacking (no more crushed 4-column inputs!)
 * - Preserves `description` field cleanly!
 * - `maskSensitiveKeys`: masks sensitive header inputs (`Authorization`, `Cookie`, `X-API-Key`, etc.)
 *   with `type="password"` + eye toggle + safe placeholder when server stores a secret!
 */

import React, { useState } from 'react';
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import type { ApiKeyValue } from '@/lib/api/api-workspace';

export interface KeyValueRow extends ApiKeyValue {
    id: string;
}

let rowCounter = 0;
export const newKeyValueRow = (partial?: Partial<Omit<KeyValueRow, 'id'>>): KeyValueRow => {
    rowCounter += 1;
    return {
        id: `kv-${rowCounter}-${Math.random().toString(36).slice(2, 6)}`,
        key: partial?.key ?? '',
        value: partial?.value ?? '',
        enabled: partial?.enabled !== false,
        description: partial?.description ?? '',
    };
};

const SENSITIVE_KEY_RE = /(?:^|[-_])(authorization|cookie|token|secret|password|passwd|apikey|api[-_]?key|private[-_]?key|signature)(?:$|[-_])/i;

interface KeyValueEditorProps {
    rows: KeyValueRow[];
    onChange: (rows: KeyValueRow[]) => void;
    disabled?: boolean;
    keyPlaceholder?: string;
    valuePlaceholder?: string;
    showDescription?: boolean;
    maskSensitiveKeys?: boolean;
    addLabel?: string;
    presets?: string[];
}

export function KeyValueEditor({
    rows,
    onChange,
    disabled = false,
    keyPlaceholder = 'Key',
    valuePlaceholder = 'Value',
    showDescription = true,
    maskSensitiveKeys = false,
    addLabel = 'Add row',
    presets,
}: KeyValueEditorProps) {
    const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());

    const updateRow = (id: string, patch: Partial<KeyValueRow>) => {
        onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    };

    const removeRow = (id: string) => {
        onChange(rows.filter((r) => r.id !== id));
    };

    const toggleReveal = (id: string) => {
        setRevealedIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const datalistId = presets?.length ? `kv-presets-${keyPlaceholder.replace(/\W+/g, '')}` : undefined;

    return (
        <div className="space-y-2">
            {datalistId && presets && (
                <datalist id={datalistId}>
                    {presets.map((p) => (
                        <option key={p} value={p} />
                    ))}
                </datalist>
            )}

            {rows.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">No entries yet.</p>
            ) : (
                <div className="space-y-2">
                    {rows.map((row) => {
                        const isSensitive = maskSensitiveKeys && SENSITIVE_KEY_RE.test(row.key.trim());
                        const isMaskedSentinel = row.value === '************';
                        const isRevealed = revealedIds.has(row.id);

                        return (
                            <div
                                key={row.id}
                                className="rounded-lg border border-slate-200 p-2 grid grid-cols-1 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.2fr)_auto] gap-2 items-center"
                            >
                                <div className="flex items-center gap-2 sm:contents">
                                    <input
                                        type="checkbox"
                                        checked={row.enabled !== false}
                                        disabled={disabled}
                                        onChange={(e) => updateRow(row.id, { enabled: e.target.checked })}
                                        aria-label={`Enable ${row.key || 'row'}`}
                                        className="h-4 w-4 rounded border-slate-300 text-primary-600 shrink-0"
                                    />
                                    <input
                                        type="text"
                                        list={datalistId}
                                        value={row.key}
                                        disabled={disabled}
                                        onChange={(e) => updateRow(row.id, { key: e.target.value })}
                                        placeholder={keyPlaceholder}
                                        className="ent-input w-full text-xs font-mono"
                                    />
                                </div>

                                <div className="relative flex items-center gap-1 min-w-0">
                                    <input
                                        type={isSensitive && !isRevealed && !isMaskedSentinel ? 'password' : 'text'}
                                        autoComplete="off"
                                        value={isMaskedSentinel ? '' : row.value}
                                        disabled={disabled}
                                        onChange={(e) => updateRow(row.id, { value: e.target.value })}
                                        placeholder={
                                            isMaskedSentinel
                                                ? '•••••• (stored secret kept — type to replace)'
                                                : valuePlaceholder
                                        }
                                        className="ent-input w-full text-xs font-mono pr-8"
                                    />
                                    {isSensitive && !isMaskedSentinel && (
                                        <button
                                            type="button"
                                            onClick={() => toggleReveal(row.id)}
                                            aria-label={isRevealed ? 'Hide value' : 'Show value'}
                                            className="absolute right-2 text-slate-400 hover:text-slate-700"
                                        >
                                            {isRevealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                                        </button>
                                    )}
                                </div>

                                <div className="flex items-center justify-end gap-1">
                                    {!disabled && (
                                        <button
                                            type="button"
                                            onClick={() => removeRow(row.id)}
                                            aria-label={`Remove ${row.key || 'row'}`}
                                            className="rounded-lg border border-slate-900/[0.08] bg-white p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                                        >
                                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                        </button>
                                    )}
                                </div>

                                {showDescription && (
                                    <div className="sm:col-start-2 sm:col-span-2">
                                        <input
                                            type="text"
                                            value={row.description ?? ''}
                                            disabled={disabled}
                                            onChange={(e) => updateRow(row.id, { description: e.target.value })}
                                            placeholder="Description (optional)"
                                            className="w-full rounded-lg border border-slate-900/[0.08] bg-white/75 px-2.5 py-1 text-[11px] text-slate-600 focus:border-[#111827] focus:outline-none"
                                        />
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {!disabled && (
                <button
                    type="button"
                    onClick={() => onChange([...rows, newKeyValueRow()])}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-900/[0.16] bg-white/60 px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-slate-400 hover:bg-white hover:text-slate-900 transition-colors"
                >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    {addLabel}
                </button>
            )}
        </div>
    );
}
