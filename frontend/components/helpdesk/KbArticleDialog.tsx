'use client';

import { FormEvent, useEffect, useState } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { Textarea } from '@/components/ui/Textarea';
import { Switch } from '@/components/ui/Switch';

/**
 * D6-U6: create/edit dialog for a KB article (spec §5.4 / §9.4).
 *
 * Presentational: the page owns the API call and passes it as `onSubmit`
 * (which must reject on failure so the dialog can show the server error
 * inline). Content is plain text (never rendered as HTML) and is capped at
 * 50 000 characters, matching the backend validator.
 */

export interface KbArticleFormValues {
    title: string;
    /** `''` = uncategorized (the page maps it to `null`). */
    categoryId: string;
    excerpt: string;
    content: string;
    status: 'draft' | 'published';
    isPublicForPortal: boolean;
}

/** Full article shape the dialog needs for edit mode. */
export interface KbArticleDialogRecord {
    id: string;
    title: string;
    categoryId: string | null;
    excerpt: string | null;
    content: string;
    status: string;
    isPublicForPortal: boolean;
}

export interface KbCategoryOption {
    id: string;
    name: string;
}

interface KbArticleDialogProps {
    isOpen: boolean;
    onClose: () => void;
    /** `null` = create mode. */
    article: KbArticleDialogRecord | null;
    /** Company categories for the category select. */
    categories: KbCategoryOption[];
    /** Performs the save; must reject on failure. */
    onSubmit: (values: KbArticleFormValues) => Promise<void>;
}

interface ArticleFormState {
    title: string;
    categoryId: string;
    excerpt: string;
    content: string;
    status: 'draft' | 'published';
    isPublicForPortal: boolean;
}

interface ArticleFieldErrors {
    title?: string;
    excerpt?: string;
    content?: string;
}

const MAX_TITLE = 200;
const MAX_EXCERPT = 300;
const MAX_CONTENT = 50000;

const EMPTY_FORM: ArticleFormState = {
    title: '',
    categoryId: '',
    excerpt: '',
    content: '',
    status: 'draft',
    isPublicForPortal: true,
};

const toFormState = (article: KbArticleDialogRecord | null): ArticleFormState =>
    article
        ? {
              title: article.title,
              categoryId: article.categoryId ?? '',
              excerpt: article.excerpt ?? '',
              content: article.content,
              status: article.status === 'published' ? 'published' : 'draft',
              isPublicForPortal: article.isPublicForPortal,
          }
        : { ...EMPTY_FORM };

const validate = (form: ArticleFormState): ArticleFieldErrors => {
    const errors: ArticleFieldErrors = {};
    const title = form.title.trim();
    if (title.length < 3 || title.length > MAX_TITLE) {
        errors.title = `Title must be 3-${MAX_TITLE} characters`;
    }
    if (form.excerpt.length > MAX_EXCERPT) {
        errors.excerpt = `Excerpt must be at most ${MAX_EXCERPT} characters`;
    }
    if (!form.content.trim()) {
        errors.content = 'Content is required';
    } else if (form.content.length > MAX_CONTENT) {
        errors.content = `Content must be at most ${MAX_CONTENT} characters`;
    }
    return errors;
};

const FIELD_IDS: Record<keyof ArticleFieldErrors, string> = {
    title: 'kb-article-title',
    excerpt: 'kb-article-excerpt',
    content: 'kb-article-content',
};

const formatCount = (value: number): string => value.toLocaleString('en-US');

export function KbArticleDialog({
    isOpen,
    onClose,
    article,
    categories,
    onSubmit,
}: KbArticleDialogProps) {
    const [form, setForm] = useState<ArticleFormState>(EMPTY_FORM);
    const [fieldErrors, setFieldErrors] = useState<ArticleFieldErrors>({});
    const [formError, setFormError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    // Re-initialize each time the dialog opens (create vs edit, different row).
    useEffect(() => {
        if (!isOpen) return;
        setForm(toFormState(article));
        setFieldErrors({});
        setFormError('');
        setSubmitting(false);
    }, [isOpen, article]);

    const update = (patch: Partial<ArticleFormState>) => {
        setForm((prev) => ({ ...prev, ...patch }));
        // An edited field drops its stale error; it re-validates on save.
        setFieldErrors((prev) => {
            const next = { ...prev };
            (Object.keys(patch) as (keyof ArticleFieldErrors)[]).forEach((key) => {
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
            const first = (Object.keys(FIELD_IDS) as (keyof ArticleFieldErrors)[]).find((key) => errors[key]);
            if (first) document.getElementById(FIELD_IDS[first])?.focus();
            return;
        }

        setSubmitting(true);
        setFormError('');
        try {
            await onSubmit({
                title: form.title.trim(),
                categoryId: form.categoryId,
                excerpt: form.excerpt.trim(),
                content: form.content,
                status: form.status,
                isPublicForPortal: form.isPublicForPortal,
            });
        } catch (err: any) {
            setFormError(err?.response?.data?.error || 'Failed to save article');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title={article ? 'Edit Article' : 'New Article'}
            maxWidth="2xl"
        >
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3">
                        <Label htmlFor="kb-article-title">
                            Title <span className="text-rose-500" aria-hidden="true">*</span>
                        </Label>
                        <span
                            className={`text-[10px] font-bold tabular-nums ${
                                form.title.length > MAX_TITLE ? 'text-rose-600' : 'text-slate-400'
                            }`}
                        >
                            {form.title.length} / {MAX_TITLE}
                        </span>
                    </div>
                    <Input
                        id="kb-article-title"
                        value={form.title}
                        onChange={(e) => update({ title: e.target.value })}
                        placeholder="e.g. How to reset your password"
                        disabled={submitting}
                        aria-invalid={fieldErrors.title ? true : undefined}
                        aria-describedby={fieldErrors.title ? 'kb-article-title-error' : undefined}
                        className={fieldErrors.title ? 'ent-input-error' : ''}
                    />
                    {fieldErrors.title && (
                        <p id="kb-article-title-error" className="text-[10px] font-bold text-rose-600">
                            {fieldErrors.title}
                        </p>
                    )}
                </div>

                <div className="space-y-1.5">
                    <Label>Category</Label>
                    <CustomSelect
                        searchable
                        ariaLabel="Article category"
                        value={form.categoryId}
                        onChange={(val) => update({ categoryId: val })}
                        disabled={submitting}
                        options={[
                            { label: 'Uncategorized', value: '' },
                            ...(form.categoryId && !categories.some((category) => category.id === form.categoryId)
                                ? [{ label: 'Current category (not in list)', value: form.categoryId }]
                                : []),
                            ...categories.map((category) => ({
                                label: category.name,
                                value: category.id,
                            })),
                        ]}
                    />
                </div>

                <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3">
                        <Label htmlFor="kb-article-excerpt">Excerpt</Label>
                        <span
                            className={`text-[10px] font-bold tabular-nums ${
                                form.excerpt.length > MAX_EXCERPT ? 'text-rose-600' : 'text-slate-400'
                            }`}
                        >
                            {form.excerpt.length} / {MAX_EXCERPT}
                        </span>
                    </div>
                    <Textarea
                        id="kb-article-excerpt"
                        rows={2}
                        value={form.excerpt}
                        onChange={(e) => update({ excerpt: e.target.value })}
                        placeholder="Optional one-line summary shown in the help center list"
                        disabled={submitting}
                        aria-invalid={fieldErrors.excerpt ? true : undefined}
                        aria-describedby={fieldErrors.excerpt ? 'kb-article-excerpt-error' : undefined}
                        className={fieldErrors.excerpt ? 'ent-input-error' : ''}
                    />
                    {fieldErrors.excerpt && (
                        <p id="kb-article-excerpt-error" className="text-[10px] font-bold text-rose-600">
                            {fieldErrors.excerpt}
                        </p>
                    )}
                </div>

                <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3">
                        <Label htmlFor="kb-article-content">
                            Content <span className="text-rose-500" aria-hidden="true">*</span>
                        </Label>
                        <span
                            className={`text-[10px] font-bold tabular-nums ${
                                form.content.length > MAX_CONTENT ? 'text-rose-600' : 'text-slate-400'
                            }`}
                        >
                            {formatCount(form.content.length)} / {formatCount(MAX_CONTENT)}
                        </span>
                    </div>
                    <Textarea
                        id="kb-article-content"
                        rows={10}
                        value={form.content}
                        onChange={(e) => update({ content: e.target.value })}
                        placeholder="Plain-text article body. Line breaks are preserved; HTML is not rendered."
                        disabled={submitting}
                        aria-invalid={fieldErrors.content ? true : undefined}
                        aria-describedby={fieldErrors.content ? 'kb-article-content-error' : undefined}
                        className={fieldErrors.content ? 'ent-input-error' : ''}
                    />
                    {fieldErrors.content && (
                        <p id="kb-article-content-error" className="text-[10px] font-bold text-rose-600">
                            {fieldErrors.content}
                        </p>
                    )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="flex items-start justify-between gap-3 rounded-md border border-slate-200 px-3 py-2.5">
                        <div className="min-w-0">
                            <p className="text-[11px] font-bold text-slate-800">Published</p>
                            <p className="text-[10px] font-medium text-slate-500">
                                Drafts are staff-only.
                            </p>
                        </div>
                        <Switch
                            checked={form.status === 'published'}
                            onCheckedChange={(checked) =>
                                update({ status: checked ? 'published' : 'draft' })
                            }
                            ariaLabel="Published"
                            disabled={submitting}
                        />
                    </div>

                    <div className="flex items-start justify-between gap-3 rounded-md border border-slate-200 px-3 py-2.5">
                        <div className="min-w-0">
                            <p className="text-[11px] font-bold text-slate-800">Visible in portal</p>
                            <p className="text-[10px] font-medium text-slate-500">
                                Show published articles to clients.
                            </p>
                        </div>
                        <Switch
                            checked={form.isPublicForPortal}
                            onCheckedChange={(checked) => update({ isPublicForPortal: checked })}
                            ariaLabel="Visible in portal help center"
                            disabled={submitting}
                        />
                    </div>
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
                        {article ? 'Save Article' : 'Create Article'}
                    </Button>
                </div>
            </form>
        </Dialog>
    );
}

export default KbArticleDialog;
