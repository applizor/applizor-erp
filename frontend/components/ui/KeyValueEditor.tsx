'use client';

import { Plus, Trash2 } from 'lucide-react';

/**
 * One editable row of a free-form JSON identifier object
 * (Company.taxRegistrations / Employee.statutoryIdentifiers).
 *
 * `placeholder` + `masked` represent a value the server returned masked: the
 * input starts empty so an untouched row is omitted from the payload and the
 * stored value is preserved.
 */
export interface KeyValueRow {
    key: string;
    value: string;
    placeholder?: string;
    masked?: boolean;
}

interface KeyValueEditorProps {
    rows: KeyValueRow[];
    onChange: (rows: KeyValueRow[]) => void;
    /** Country-suggested keys, offered as add-chips when not already present. */
    suggestedKeys?: string[];
    disabled?: boolean;
    keyPlaceholder?: string;
    valuePlaceholder?: string;
    addLabel?: string;
    emptyText?: string;
    helperText?: string;
    /** Accessible-name prefix for the row inputs, e.g. 'Tax registration'. */
    label: string;
}

/** JSON object → rows. With `masked`, server values become placeholders and values start empty. */
export function objectToKeyValueRows(
    obj: Record<string, unknown> | null | undefined,
    options: { masked?: boolean } = {}
): KeyValueRow[] {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
    return Object.entries(obj).map(([key, value]) => {
        const text = value === null || value === undefined ? '' : String(value);
        return options.masked
            ? { key, value: '', placeholder: text, masked: true }
            : { key, value: text };
    });
}

/** Rows → JSON object. Rows without a key or a value are dropped (masked rows stay preserved server-side). */
export function keyValueRowsToRecord(rows: KeyValueRow[]): Record<string, string> {
    const record: Record<string, string> = {};
    for (const row of rows) {
        const key = row.key.trim();
        const value = row.value.trim();
        if (!key || !value) continue;
        record[key] = value;
    }
    return record;
}

export function KeyValueEditor({
    rows,
    onChange,
    suggestedKeys = [],
    disabled = false,
    keyPlaceholder = 'Key',
    valuePlaceholder = 'Value',
    addLabel = 'Add entry',
    emptyText = 'No identifiers configured yet.',
    helperText,
    label,
}: KeyValueEditorProps) {
    const presentKeys = new Set(rows.map((row) => row.key.trim()).filter(Boolean));
    const availableSuggestions = suggestedKeys.filter((key) => !presentKeys.has(key));

    const updateRow = (index: number, patch: Partial<KeyValueRow>) => {
        onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
    };

    const removeRow = (index: number) => {
        onChange(rows.filter((_, i) => i !== index));
    };

    const addRow = (key = '') => {
        onChange([...rows, { key, value: '' }]);
    };

    return (
        <div className="space-y-4">
            {availableSuggestions.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-medium text-[#64748b]">Suggested</span>
                    {availableSuggestions.map((key) => (
                        <button
                            key={key}
                            type="button"
                            disabled={disabled}
                            onClick={() => addRow(key)}
                            aria-label={`Add ${key}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-900/[0.08] bg-[#f1f5f9] text-[11px] font-medium text-[#334155] hover:bg-[#e2e8f0] hover:text-[#0f172a] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            <Plus size={10} aria-hidden="true" /> {key}
                        </button>
                    ))}
                </div>
            )}

            {rows.length === 0 ? (
                <p className="text-[12.5px] font-normal text-[#64748b] py-2">{emptyText}</p>
            ) : (
                <div className="space-y-2">
                    {rows.map((row, index) => (
                        <div key={index} className="flex flex-col sm:flex-row sm:items-center gap-2">
                            <input
                                type="text"
                                value={row.key}
                                disabled={disabled}
                                onChange={(e) => updateRow(index, { key: e.target.value })}
                                placeholder={keyPlaceholder}
                                aria-label={`${label} key ${index + 1}`}
                                className="ent-input w-full sm:w-48 h-9 text-[12.5px] font-mono"
                            />
                            <input
                                type="text"
                                value={row.value}
                                disabled={disabled}
                                onChange={(e) => updateRow(index, { value: e.target.value })}
                                placeholder={row.placeholder || valuePlaceholder}
                                aria-label={`${label} value ${row.key || index + 1}`}
                                className="ent-input w-full flex-1 h-9 text-[12.5px] font-mono"
                            />
                            <button
                                type="button"
                                disabled={disabled}
                                onClick={() => removeRow(index)}
                                aria-label={`Remove ${row.key || `entry ${index + 1}`}`}
                                className="self-end sm:self-auto p-2 text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                <Trash2 size={14} aria-hidden="true" />
                            </button>
                        </div>
                    ))}
                </div>
            )}

            <div className="flex items-center justify-between gap-3">
                <button
                    type="button"
                    disabled={disabled}
                    onClick={() => addRow()}
                    className="btn-secondary h-8 px-3 text-[12px] gap-1.5"
                >
                    <Plus size={12} aria-hidden="true" /> {addLabel}
                </button>
                {helperText && (
                    <span className="text-[11.5px] font-normal text-[#64748b] text-right">{helperText}</span>
                )}
            </div>
        </div>
    );
}
