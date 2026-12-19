'use client';

import { FormEvent, useEffect, useState } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { Textarea } from '@/components/ui/Textarea';
import { Switch } from '@/components/ui/Switch';

/**
 * D6-U6: create/edit dialog for a KB category (spec §5.4 / §9.4).
 *
 * Presentational: the page owns the API call and passes it as `onSubmit`
 * (which must reject on failure so the dialog can show the server error
 * inline). Field limits mirror the backend validators exactly:
 * name 2-80, description <= 300, sortOrder 0-9999, isActive boolean.
 */

export interface KbCategoryFormValues {
    name: string;
    description: string;
    sortOrder: number;
    isActive: boolean;
}

/** Minimal category shape the dialog needs (works for list rows). */
export interface KbCategoryDialogRecord {
    id: string;
    name: string;
    description: string | null;
    sortOrder: number;
    isActive: boolean;
}

interface KbCategoryDialogProps {
    isOpen: boolean;
    onClose: () => void;
    /** `null` = create mode. */
    category: KbCategoryDialogRecord | null;
    /** Performs the save; must reject on failure. */
    onSubmit: (values: KbCategoryFormValues) => Promise<void>;
}

interface CategoryFormState {
    name: string;
    description: string;
    sortOrder: string;
    isActive: boolean;
}

interface CategoryFieldErrors {
    name?: string;
    description?: string;
    sortOrder?: string;
}

const MAX_NAME = 80;
const MAX_DESCRIPTION = 300;
const MAX_SORT_ORDER = 9999;

const EMPTY_FORM: CategoryFormState = {
    name: '',
    description: '',
    sortOrder: '0',
    isActive: true,
};

const toFormState = (category: KbCategoryDialogRecord | null): CategoryFormState =>
    category
        ? {
              name: category.name,
              description: category.description ?? '',
              sortOrder: String(category.sortOrder),
              isActive: category.isActive,
          }
        : { ...EMPTY_FORM };

const validate = (form: CategoryFormState): CategoryFieldErrors => {
    const errors: CategoryFieldErrors = {};
    const name = form.name.trim();
    if (name.length < 2 || name.length > MAX_NAME) {
        errors.name = `Category name must be 2-${MAX_NAME} characters`;
    }
    if (form.description.length > MAX_DESCRIPTION) {
        errors.description = `Category description must be at most ${MAX_DESCRIPTION} characters`;
    }
    const sortOrder = form.sortOrder.trim();
    if (!/^\d+$/.test(sortOrder) || Number(sortOrder) > MAX_SORT_ORDER) {
        errors.sortOrder = `Sort order must be a whole number between 0 and ${MAX_SORT_ORDER}`;
    }
    return errors;
};

const FIELD_IDS: Record<keyof CategoryFieldErrors, string> = {
    name: 'kb-category-name',
    description: 'kb-category-description',
    sortOrder: 'kb-category-sort-order',
};

export function KbCategoryDialog({ isOpen, onClose, category, onSubmit }: KbCategoryDialogProps) {
    const [form, setForm] = useState<CategoryFormState>(EMPTY_FORM);
    const [fieldErrors, setFieldErrors] = useState<CategoryFieldErrors>({});
    const [formError, setFormError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    // Re-initialize each time the dialog opens (create vs edit, different row).
    useEffect(() => {
        if (!isOpen) return;
        setForm(toFormState(category));
        setFieldErrors({});
        setFormError('');
        setSubmitting(false);
    }, [isOpen, category]);

    const update = (patch: Partial<CategoryFormState>) => {
        setForm((prev) => ({ ...prev, ...patch }));
        // An edited field drops its stale error; it re-validates on save.
        setFieldErrors((prev) => {
            const next = { ...prev };
            (Object.keys(patch) as (keyof CategoryFieldErrors)[]).forEach((key) => {
                if (key in FIELD_IDS) delete next[key];
            });
            return next;
        });
    };

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const errors = validate(form);
        if (Object.keys(errors).length > 0) {
            setFieldErrors(errors);
            const first = (Object.keys(FIELD_IDS) as (keyof CategoryFieldErrors)[]).find((key) => errors[key]);
            if (first) document.getElementById(FIELD_IDS[first])?.focus();
            return;
        }

        setSubmitting(true);
        setFormError('');
        try {
            await onSubmit({
                name: form.name.trim(),
                description: form.description.trim(),
                sortOrder: Number(form.sortOrder),
                isActive: form.isActive,
            });
        } catch (err: any) {
            setFormError(err?.response?.data?.error || 'Failed to save category');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title={category ? 'Edit Category' : 'New Category'}
        >
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                <div className="space-y-1.5">
                    <Label htmlFor="kb-category-name">
                        Name <span className="text-rose-500" aria-hidden="true">*</span>
                    </Label>
                    <Input
                        id="kb-category-name"
                        value={form.name}
                        maxLength={MAX_NAME}
                        onChange={(e) => update({ name: e.target.value })}
                        placeholder="e.g. Billing & Invoices"
                        disabled={submitting}
                        aria-invalid={fieldErrors.name ? true : undefined}
                        aria-describedby={fieldErrors.name ? 'kb-category-name-error' : undefined}
                        className={fieldErrors.name ? 'ent-input-error' : ''}
                    />
                    {fieldErrors.name && (
                        <p id="kb-category-name-error" className="text-[10px] font-bold text-rose-600">
                            {fieldErrors.name}
                        </p>
                    )}
                </div>

                <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3">
                        <Label htmlFor="kb-category-description">Description</Label>
                        <span
                            className={`text-[10px] font-bold tabular-nums ${
                                form.description.length > MAX_DESCRIPTION ? 'text-rose-600' : 'text-slate-400'
                            }`}
                        >
                            {form.description.length} / {MAX_DESCRIPTION}
                        </span>
                    </div>
                    <Textarea
                        id="kb-category-description"
                        rows={3}
                        value={form.description}
                        onChange={(e) => update({ description: e.target.value })}
                        placeholder="Optional summary shown on the help center"
                        disabled={submitting}
                        aria-invalid={fieldErrors.description ? true : undefined}
                        aria-describedby={fieldErrors.description ? 'kb-category-description-error' : undefined}
                        className={fieldErrors.description ? 'ent-input-error' : ''}
                    />
                    {fieldErrors.description && (
                        <p id="kb-category-description-error" className="text-[10px] font-bold text-rose-600">
                            {fieldErrors.description}
                        </p>
                    )}
                </div>

                <div className="space-y-1.5">
                    <Label htmlFor="kb-category-sort-order">Sort order</Label>
                    <Input
                        id="kb-category-sort-order"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={MAX_SORT_ORDER}
                        step={1}
                        value={form.sortOrder}
                        onChange={(e) => update({ sortOrder: e.target.value })}
                        disabled={submitting}
                        aria-invalid={fieldErrors.sortOrder ? true : undefined}
                        aria-describedby={
                            fieldErrors.sortOrder ? 'kb-category-sort-order-error' : 'kb-category-sort-order-hint'
                        }
                        className={fieldErrors.sortOrder ? 'ent-input-error' : ''}
                    />
                    {fieldErrors.sortOrder ? (
                        <p id="kb-category-sort-order-error" className="text-[10px] font-bold text-rose-600">
                            {fieldErrors.sortOrder}
                        </p>
                    ) : (
                        <p id="kb-category-sort-order-hint" className="text-[10px] font-medium text-slate-500">
                            Lower numbers appear first (0–{MAX_SORT_ORDER}).
                        </p>
                    )}
                </div>

                <div className="flex items-start justify-between gap-4 rounded-md border border-slate-200 px-3 py-2.5">
                    <div className="min-w-0">
                        <p className="text-[11px] font-bold text-slate-800">Active</p>
                        <p className="text-[10px] font-medium text-slate-500">
                            Inactive categories stay here but are hidden from the help center.
                        </p>
                    </div>
                    <Switch
                        checked={form.isActive}
                        onCheckedChange={(checked) => update({ isActive: checked })}
                        ariaLabel="Category active"
                        disabled={submitting}
                    />
                </div>

                {formError && (
                    <p role="alert" className="text-[11px] font-bold text-rose-600">
                        {formError}
                    </p>
                )}

                <div className="flex justify-end gap-2 pt-2">
                    <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
                        Cancel
                    </Button>
                    <Button type="submit" isLoading={submitting}>
                        {category ? 'Save Category' : 'Create Category'}
                    </Button>
                </div>
            </form>
        </Dialog>
    );
}

export default KbCategoryDialog;
