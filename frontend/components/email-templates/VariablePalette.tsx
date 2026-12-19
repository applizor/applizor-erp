'use client';

import { EmailTemplateVariable } from '@/lib/api/email-templates';

interface VariablePaletteProps {
    /** Variables declared for the selected template type (registry contract). */
    variables: EmailTemplateVariable[];
    /** Inserts `{{key}}` at the textarea cursor. */
    onInsert: (key: string) => void;
    disabled?: boolean;
}

/**
 * Grouped `{{variable}}` chips for the HTML body editor.
 * Clicking a chip inserts the token at the cursor; the visible key is the token,
 * the human label lives in `title`. Hidden by the parent when the type is
 * unknown/legacy (no declared variables).
 */
export function VariablePalette({ variables, onInsert, disabled = false }: VariablePaletteProps) {
    if (variables.length === 0) return null;

    return (
        <fieldset className="rounded-md border border-slate-200 bg-slate-50/60 px-3 py-2">
            <legend className="px-1 text-[9px] font-black uppercase tracking-widest text-slate-400">
                Variables
            </legend>
            <div className="flex flex-wrap gap-1.5">
                {variables.map((variable) => (
                    <button
                        key={variable.key}
                        type="button"
                        onClick={() => onInsert(variable.key)}
                        disabled={disabled}
                        title={variable.label}
                        className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600 transition-colors hover:border-primary-200 hover:bg-primary-50 hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {`{{${variable.key}}}`}
                    </button>
                ))}
            </div>
        </fieldset>
    );
}
