'use client';

/**
 * Key-value row editor for query params and headers.
 * Rows carry a stable local id so React keys survive reordering/removal.
 */
import { Plus, Trash2 } from 'lucide-react';
import type { ApiKeyValue } from '@/lib/api/api-workspace';

export interface KeyValueRow extends ApiKeyValue {
    id: string;
    enabled: boolean;
}

let rowCounter = 0;

export const newKeyValueRow = (partial?: Partial<Omit<KeyValueRow, 'id'>>): KeyValueRow => {
    rowCounter += 1;
    return {
        id: `kv-${Date.now().toString(36)}-${rowCounter}`,
        key: '',
        value: '',
        enabled: true,
        ...partial,
    };
};

interface KeyValueEditorProps {
    label: string;
    rows: KeyValueRow[];
    onChange: (rows: KeyValueRow[]) => void;
    disabled?: boolean;
    keyPlaceholder?: string;
    valuePlaceholder?: string;
}

export function KeyValueEditor({
    label,
    rows,
    onChange,
    disabled = false,
    keyPlaceholder = 'Key',
    valuePlaceholder = 'Value',
}: KeyValueEditorProps) {
    const update = (id: string, patch: Partial<KeyValueRow>) => {
        onChange(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
    };

    return (
        <div className="space-y-2">
            <div className="hidden grid-cols-[28px_minmax(0,1fr)_minmax(0,1fr)_32px] items-center gap-2 px-1 text-[9px] font-black uppercase tracking-widest text-slate-400 sm:grid">
                <span aria-hidden="true" />
                <span>{keyPlaceholder}</span>
                <span>{valuePlaceholder}</span>
                <span aria-hidden="true" />
            </div>

            {rows.length === 0 && (
                <p className="rounded-md border border-dashed border-slate-200 px-3 py-3 text-xs font-medium text-slate-400">
                    No {label.toLowerCase()} yet.
                </p>
            )}

            {rows.map((row, index) => (
                <div
                    key={row.id}
                    className="grid grid-cols-[28px_minmax(0,1fr)_minmax(0,1fr)_32px] items-center gap-2"
                >
                    <input
                        type="checkbox"
                        checked={row.enabled}
                        disabled={disabled}
                        onChange={(event) => update(row.id, { enabled: event.target.checked })}
                        aria-label={`Enable ${label} row ${index + 1}`}
                        className="h-4 w-4 rounded border-slate-300 text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-not-allowed"
                    />
                    <input
                        type="text"
                        value={row.key}
                        disabled={disabled}
                        onChange={(event) => update(row.id, { key: event.target.value })}
                        placeholder={keyPlaceholder}
                        aria-label={`${label} key, row ${index + 1}`}
                        className="ent-input h-9 min-w-0 font-mono text-xs disabled:cursor-not-allowed disabled:opacity-60"
                    />
                    <input
                        type="text"
                        value={row.value}
                        disabled={disabled}
                        onChange={(event) => update(row.id, { value: event.target.value })}
                        placeholder={valuePlaceholder}
                        aria-label={`${label} value, row ${index + 1}`}
                        className="ent-input h-9 min-w-0 font-mono text-xs disabled:cursor-not-allowed disabled:opacity-60"
                    />
                    <button
                        type="button"
                        disabled={disabled}
                        onClick={() => onChange(rows.filter((candidate) => candidate.id !== row.id))}
                        aria-label={`Remove ${label} row ${index + 1}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                        <Trash2 size={14} aria-hidden="true" />
                    </button>
                </div>
            ))}

            <button
                type="button"
                disabled={disabled}
                onClick={() => onChange([...rows, newKeyValueRow()])}
                className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1.5 text-[10px] font-black uppercase tracking-wider text-primary-600 transition-colors hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
                <Plus size={12} aria-hidden="true" /> Add row
            </button>
        </div>
    );
}
