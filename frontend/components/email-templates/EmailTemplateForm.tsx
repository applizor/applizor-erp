'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2, Mail, RotateCcw, Save, ShieldAlert, Sparkles } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import { Switch } from '@/components/ui/Switch';
import { CustomSelect, SelectOption } from '@/components/ui/CustomSelect';
import { Skeleton } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import AccessDenied from '@/components/AccessDenied';
import { usePermission } from '@/hooks/usePermission';
import { useConfirm } from '@/hooks/useConfirm';
import { useToast } from '@/hooks/useToast';
import {
    emailTemplateApi,
    EmailTemplateCategory,
    EmailTemplateTypeMeta,
} from '@/lib/api/email-templates';
import { EmailPreviewPane, PreviewState } from './EmailPreviewPane';
import { VariablePalette } from './VariablePalette';

const LIST_PATH = '/settings/email-templates';

const CATEGORY_ORDER: EmailTemplateCategory[] = ['Finance', 'Sales', 'Legal', 'Recruitment'];

interface EmailTemplateFormProps {
    mode: 'create' | 'edit';
    /** Required when mode is `edit`. */
    templateId?: string;
}

interface FormState {
    name: string;
    type: string;
    subject: string;
    body: string;
    isActive: boolean;
}

interface FieldErrors {
    name?: string;
    type?: string;
    subject?: string;
    body?: string;
}

/** Pull the server's `{ error }` message out of an axios-shaped failure without importing axios. */
function getApiError(err: unknown, fallback: string): string {
    if (typeof err === 'object' && err !== null && 'response' in err) {
        const response = (err as { response?: { data?: { error?: unknown } } }).response;
        const message = response?.data?.error;
        if (typeof message === 'string' && message) return message;
    }
    return fallback;
}

function EditorSkeleton() {
    return (
        <div className="grid gap-6 lg:grid-cols-2" role="status" aria-label="Loading email template">
            <div className="ent-card space-y-4 p-4 md:p-6">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-[320px] w-full" />
            </div>
            <div className="ent-card p-4 md:p-6">
                <Skeleton className="h-4 w-20" />
                <Skeleton className="mt-3 h-[480px] w-full lg:h-[600px]" />
            </div>
        </div>
    );
}

/**
 * Create/edit form for one email template (§6.3).
 * Used by `/settings/email-templates/new` and `/settings/email-templates/[id]`.
 */
export function EmailTemplateForm({ mode, templateId }: EmailTemplateFormProps) {
    const isCreate = mode === 'create';
    const router = useRouter();
    const { can } = usePermission();
    const canRead = can('Company', 'read');
    const canUpdate = can('Company', 'update');
    const readOnly = !canUpdate;
    const { confirm } = useConfirm();
    const toast = useToast();

    const [form, setForm] = useState<FormState>({
        name: '',
        type: '',
        subject: '',
        body: '',
        isActive: true,
    });
    const [types, setTypes] = useState<EmailTemplateTypeMeta[]>([]);
    const [typesLoaded, setTypesLoaded] = useState(false);
    const [typesError, setTypesError] = useState('');
    const [loading, setLoading] = useState(!isCreate);
    const [loadError, setLoadError] = useState('');
    const [saving, setSaving] = useState(false);
    const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
    const [preview, setPreview] = useState<PreviewState>({ status: 'idle' });

    const bodyRef = useRef<HTMLTextAreaElement>(null);
    // Monotonic id: a response whose id is no longer current is discarded.
    const previewRequestRef = useRef(0);

    // ── Registry metadata ────────────────────────────────────────────────────
    const loadTypes = useCallback(async () => {
        setTypesError('');
        try {
            const list = await emailTemplateApi.types();
            setTypes(list);
            setTypesLoaded(true);
        } catch (err) {
            setTypesError(getApiError(err, 'Failed to load template types'));
        }
    }, []);

    useEffect(() => {
        if (!canRead) return;
        loadTypes();
    }, [canRead, loadTypes]);

    const selectedMeta = useMemo(
        () => types.find((meta) => meta.key === form.type),
        [types, form.type]
    );

    const typeOptions = useMemo<SelectOption[]>(() => {
        const sorted = [...types].sort((a, b) => {
            const byCategory = CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category);
            return byCategory !== 0 ? byCategory : a.label.localeCompare(b.label);
        });
        const options: SelectOption[] = sorted.map((meta) => ({
            label: `${meta.category} · ${meta.label}`,
            value: meta.key,
            description: meta.status === 'reserved' ? 'No email sender uses this template yet' : undefined,
        }));
        // Keep a legacy stored type visible on edit instead of an empty trigger.
        if (!isCreate && form.type && !sorted.some((meta) => meta.key === form.type)) {
            options.unshift({
                label: `${form.type} (legacy)`,
                value: form.type,
                description: 'Not in the template registry',
            });
        }
        return options;
    }, [types, isCreate, form.type]);

    // ── Template being edited ────────────────────────────────────────────────
    const loadTemplate = useCallback(async () => {
        if (!templateId) return;
        setLoading(true);
        setLoadError('');
        try {
            const data = await emailTemplateApi.get(templateId);
            setForm({
                name: data.name,
                type: data.type,
                subject: data.subject,
                body: data.body,
                isActive: data.isActive,
            });
        } catch (err) {
            setLoadError(getApiError(err, 'Failed to load email template'));
        } finally {
            setLoading(false);
        }
    }, [templateId]);

    useEffect(() => {
        if (!canRead || isCreate) return;
        loadTemplate();
    }, [canRead, isCreate, loadTemplate]);

    // ── Field handlers ───────────────────────────────────────────────────────
    const clearFieldError = (field: keyof FieldErrors) => {
        setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
    };

    const handleTypeChange = (value: string) => {
        const meta = types.find((item) => item.key === value);
        setForm((prev) => ({
            ...prev,
            type: value,
            // Selecting a type on create prefills from the registry defaults.
            ...(meta
                ? {
                      name: meta.defaultTemplate.name,
                      subject: meta.defaultTemplate.subject,
                      body: meta.defaultTemplate.body,
                  }
                : {}),
        }));
        clearFieldError('type');
    };

    const insertVariable = (key: string) => {
        if (readOnly) return;
        const token = `{{${key}}}`;
        const textarea = bodyRef.current;
        const start = textarea?.selectionStart ?? form.body.length;
        const end = textarea?.selectionEnd ?? start;
        setForm((prev) => ({
            ...prev,
            body: prev.body.slice(0, start) + token + prev.body.slice(end),
        }));
        requestAnimationFrame(() => {
            if (!textarea) return;
            textarea.focus();
            const cursor = start + token.length;
            textarea.setSelectionRange(cursor, cursor);
        });
        clearFieldError('body');
    };

    // ── Debounced preview ────────────────────────────────────────────────────
    const runPreview = useCallback(async () => {
        const requestId = ++previewRequestRef.current;
        setPreview({ status: 'loading' });
        try {
            const data = await emailTemplateApi.preview({
                type: form.type,
                subject: form.subject,
                body: form.body,
            });
            if (requestId !== previewRequestRef.current) return;
            setPreview({
                status: 'success',
                subject: data.subject,
                html: data.html,
                unknownPlaceholders: data.unknownPlaceholders,
            });
        } catch (err) {
            if (requestId !== previewRequestRef.current) return;
            setPreview({ status: 'error', message: getApiError(err, 'Failed to render preview') });
        }
    }, [form.type, form.subject, form.body]);

    useEffect(() => {
        // Any content change invalidates an in-flight preview immediately.
        previewRequestRef.current += 1;
        if (!typesLoaded || !form.type || !selectedMeta) {
            setPreview({ status: 'idle' });
            return;
        }
        if (!form.subject.trim() && !form.body.trim()) {
            setPreview({ status: 'idle' });
            return;
        }
        const timeoutId = setTimeout(() => {
            void runPreview();
        }, 500);
        return () => clearTimeout(timeoutId);
    }, [form.type, form.subject, form.body, typesLoaded, selectedMeta, runPreview]);

    useEffect(() => () => {
        // Cancel an in-flight preview result on unmount.
        previewRequestRef.current += 1;
    }, []);

    // ── Save / defaults ─────────────────────────────────────────────────────
    const validate = (): boolean => {
        const errors: FieldErrors = {};
        const name = form.name.trim();
        if (!name) errors.name = 'name is required';
        else if (name.length > 120) errors.name = 'name must be at most 120 characters';

        if (isCreate && !form.type) errors.type = 'type is required';

        if (!form.subject.trim()) errors.subject = 'subject is required';
        else if (form.subject.length > 255) errors.subject = 'subject must be at most 255 characters';
        else if (/[\r\n]/.test(form.subject)) errors.subject = 'subject must be a single line';

        if (!form.body.trim()) errors.body = 'body is required';
        else if (form.body.length > 100000) errors.body = 'body must be at most 100000 characters';

        setFieldErrors(errors);
        return Object.keys(errors).length === 0;
    };

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (readOnly || saving || !validate()) return;
        setSaving(true);
        try {
            if (isCreate) {
                await emailTemplateApi.create({
                    type: form.type,
                    name: form.name.trim(),
                    subject: form.subject,
                    body: form.body,
                    isActive: form.isActive,
                });
            } else if (templateId) {
                await emailTemplateApi.update(templateId, {
                    name: form.name.trim(),
                    subject: form.subject,
                    body: form.body,
                    isActive: form.isActive,
                });
            }
            toast.success(isCreate ? 'Email template created' : 'Email template updated');
            router.push(LIST_PATH);
        } catch (err) {
            // 400/409 and friends: keep the form, surface the server message.
            toast.error(getApiError(err, isCreate ? 'Failed to create template' : 'Failed to update template'));
        } finally {
            setSaving(false);
        }
    };

    const applyLayoutPreset = async (variant: 'structured' | 'minimal' | 'action') => {
        if (!selectedMeta || readOnly) return;
        const ok = await confirm({
            title: 'Apply layout preset',
            message: `Replace the current subject and HTML body with the "${variant}" preset for ${selectedMeta.label}?`,
            type: 'warning',
            confirmText: 'Apply preset',
        });
        if (!ok) return;

        if (variant === 'structured') {
            setForm((prev) => ({
                ...prev,
                subject: selectedMeta.defaultTemplate.subject,
                body: selectedMeta.defaultTemplate.body,
            }));
            setFieldErrors({});
            toast.success('Structured card preset applied');
            return;
        }

        const keys = new Set(selectedMeta.variables.map((v) => v.key));
        const greetingTarget = keys.has('candidateName') ? '{{candidateName}}' : '{{clientName}}';
        const linkKey = ['publicUrl', 'invoiceUrl', 'quotationUrl', 'contractUrl', 'meetingLink'].find((k) => keys.has(k));

        const rows = selectedMeta.variables
            .filter((v) => !['companyName', 'clientName', 'candidateName', 'publicUrl', 'invoiceUrl', 'quotationUrl', 'contractUrl'].includes(v.key))
            .map(
                (v) =>
                    `  <tr><td style="padding:8px 14px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;width:36%;border-bottom:1px solid #F1F5F9;">${v.label}</td><td style="padding:8px 14px;font-size:13px;font-weight:600;color:#0F172A;border-bottom:1px solid #F1F5F9;">{{${v.key}}}</td></tr>`
            )
            .join('\n');

        if (variant === 'minimal') {
            const lines = selectedMeta.variables
                .filter((v) => !['companyName', 'clientName', 'candidateName', 'publicUrl', 'invoiceUrl', 'quotationUrl', 'contractUrl'].includes(v.key))
                .map((v) => `<strong>${v.label}:</strong> {{${v.key}}}`)
                .join('<br>\n  ');
            const minimalBody = [
                `<p style="margin:0 0 12px 0;">Dear <strong>${greetingTarget}</strong>,</p>`,
                `<p style="margin:0 0 14px 0;">Here is a quick update from <strong>{{companyName}}</strong> regarding ${selectedMeta.label.toLowerCase()}:</p>`,
                lines ? `<p style="margin:0 0 14px 0;line-height:1.7;">${lines}</p>` : '',
                linkKey ? `<p style="margin:0 0 14px 0;"><a href="{{${linkKey}}}" style="color:#2563EB;font-weight:600;">View details online &rarr;</a></p>` : '',
                `<p style="margin:0;color:#64748B;">Regards,<br>{{companyName}}</p>`,
            ]
                .filter(Boolean)
                .join('\n');

            setForm((prev) => ({
                ...prev,
                subject: selectedMeta.defaultTemplate.subject,
                body: minimalBody,
            }));
            setFieldErrors({});
            toast.success('Minimalist brief preset applied');
            return;
        }

        // Action-first highlight preset
        const highlightKey = ['amount', 'scheduledAt', 'contractTitle', 'jobTitle'].find((k) => keys.has(k));
        const actionBody = [
            `<p style="margin:0 0 12px 0;">Dear <strong>${greetingTarget}</strong>,</p>`,
            highlightKey
                ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid #C7D2FE;border-radius:10px;background-color:#EEF2FF;margin:0 0 16px 0;">\n  <tr><td style="padding:16px 20px;text-align:center;">\n    <div style="font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#3730A3;">Key Highlight</div>\n    <div style="font-size:20px;font-weight:800;color:#1E1B4B;margin-top:4px;">{{${highlightKey}}}</div>\n  </td></tr>\n</table>`
                : '',
            rows
                ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid #E2E8F0;border-radius:10px;margin:0 0 16px 0;">\n${rows}\n</table>`
                : '',
            linkKey
                ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 16px 0;">\n  <tr><td align="center"><a href="{{${linkKey}}}" style="display:inline-block;padding:11px 24px;border-radius:8px;background-color:#0F172A;color:#FFFFFF;font-size:13px;font-weight:600;text-decoration:none;">Open Link &rarr;</a></td></tr>\n</table>`
                : '',
            `<p style="margin:0;color:#64748B;">Thank you,<br><strong>{{companyName}}</strong></p>`,
        ]
            .filter(Boolean)
            .join('\n');

        setForm((prev) => ({
            ...prev,
            subject: selectedMeta.defaultTemplate.subject,
            body: actionBody,
        }));
        setFieldErrors({});
        toast.success('Action-first highlight preset applied');
    };

    const handleLoadDefault = async () => {
        if (!selectedMeta) return;
        const ok = await confirm({
            title: 'Load default content',
            message: `Replace the current name, subject and body with the default content for "${selectedMeta.label}"? Unsaved changes will be lost.`,
            type: 'warning',
            confirmText: 'Load defaults',
        });
        if (!ok) return;
        setForm((prev) => ({
            ...prev,
            name: selectedMeta.defaultTemplate.name,
            subject: selectedMeta.defaultTemplate.subject,
            body: selectedMeta.defaultTemplate.body,
        }));
        setFieldErrors({});
    };

    // ── Render ──────────────────────────────────────────────────────────────
    if (!canRead) return <AccessDenied />;

    return (
        <div className="space-y-4">
            <PageHeader
                title={isCreate ? 'New Email Template' : 'Edit Email Template'}
                subtitle="Compose the subject and HTML body; variables and preview update as you type"
                icon={Mail}
            />

            {readOnly && (
                <div
                    role="status"
                    className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-800"
                >
                    <ShieldAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                    Read-only access: you can view this template but not change it. Company update
                    permission is required to save.
                </div>
            )}

            {loading ? (
                <EditorSkeleton />
            ) : loadError ? (
                <div className="space-y-3">
                    <ErrorState title="Unable to load email template" message={loadError} onRetry={loadTemplate} />
                    <p className="text-center">
                        <Link
                            href={LIST_PATH}
                            className="text-[11.5px] font-medium text-slate-500 transition-colors hover:text-primary-600"
                        >
                            Back to templates
                        </Link>
                    </p>
                </div>
            ) : (
                <div className="grid gap-6 lg:grid-cols-2">
                    <form
                        onSubmit={handleSubmit}
                        noValidate
                        className="ent-card space-y-5 p-4 md:p-6"
                        aria-label="Email template form"
                    >
                        <div>
                            <label htmlFor="email-template-name" className="ent-label">
                                Name <span className="text-rose-500" aria-hidden="true">*</span>
                            </label>
                            <Input
                                id="email-template-name"
                                value={form.name}
                                maxLength={120}
                                disabled={readOnly}
                                aria-required="true"
                                aria-invalid={fieldErrors.name ? true : undefined}
                                aria-describedby={fieldErrors.name ? 'email-template-name-error' : undefined}
                                onChange={(event) => {
                                    setForm((prev) => ({ ...prev, name: event.target.value }));
                                    clearFieldError('name');
                                }}
                                placeholder="e.g. Standard Invoice Dispatch"
                            />
                            {fieldErrors.name && (
                                <p id="email-template-name-error" className="mt-1 text-[10px] font-bold text-rose-600">
                                    {fieldErrors.name}
                                </p>
                            )}
                        </div>

                        <div>
                            <CustomSelect
                                label="Type"
                                options={typeOptions}
                                value={form.type}
                                onChange={isCreate ? handleTypeChange : () => undefined}
                                disabled={!isCreate || readOnly}
                                error={fieldErrors.type}
                                placeholder="Select a template type"
                                ariaLabel="Template type"
                            />
                            {!isCreate && (
                                <p className="mt-1 text-[10px] font-medium text-slate-500">
                                    Type cannot be changed.
                                </p>
                            )}
                            {typesError && (
                                <p role="alert" className="mt-1 text-[10px] font-bold text-rose-600">
                                    {typesError}{' '}
                                    <button
                                        type="button"
                                        onClick={loadTypes}
                                        className="underline underline-offset-2 hover:text-rose-700"
                                    >
                                        Retry
                                    </button>
                                </p>
                            )}
                        </div>

                        <div>
                            <label htmlFor="email-template-subject" className="ent-label">
                                Subject <span className="text-rose-500" aria-hidden="true">*</span>
                            </label>
                            <Input
                                id="email-template-subject"
                                value={form.subject}
                                maxLength={255}
                                disabled={readOnly}
                                aria-required="true"
                                aria-invalid={fieldErrors.subject ? true : undefined}
                                aria-describedby={fieldErrors.subject ? 'email-template-subject-error' : undefined}
                                onChange={(event) => {
                                    setForm((prev) => ({ ...prev, subject: event.target.value }));
                                    clearFieldError('subject');
                                }}
                                placeholder="e.g. Invoice #{{invoiceNumber}} — {{companyName}}"
                            />
                            {fieldErrors.subject && (
                                <p id="email-template-subject-error" className="mt-1 text-[10px] font-bold text-rose-600">
                                    {fieldErrors.subject}
                                </p>
                            )}
                        </div>

                        <div>
                            <label htmlFor="email-template-body" className="ent-label">
                                Body (HTML) <span className="text-rose-500" aria-hidden="true">*</span>
                            </label>
                            {selectedMeta && (
                                <div className="space-y-2 mb-2">
                                    {!readOnly && (
                                        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200/80 bg-slate-50/90 px-2.5 py-2">
                                            <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-slate-600 mr-1">
                                                <Sparkles size={12} className="text-indigo-600" aria-hidden="true" />
                                                Presets:
                                            </span>
                                            {([
                                                { id: 'structured', label: 'Structured Card' },
                                                { id: 'minimal', label: 'Minimal Brief' },
                                                { id: 'action', label: 'Action Highlight' },
                                            ] as const).map((preset) => (
                                                <button
                                                    key={preset.id}
                                                    type="button"
                                                    onClick={() => void applyLayoutPreset(preset.id)}
                                                    className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10.5px] font-medium text-slate-700 hover:border-indigo-300 hover:text-indigo-700 transition-colors"
                                                >
                                                    {preset.label}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                    <VariablePalette
                                        variables={selectedMeta.variables}
                                        onInsert={insertVariable}
                                        disabled={readOnly}
                                    />
                                </div>
                            )}
                            <Textarea
                                id="email-template-body"
                                ref={bodyRef}
                                value={form.body}
                                maxLength={100000}
                                disabled={readOnly}
                                aria-required="true"
                                aria-invalid={fieldErrors.body ? true : undefined}
                                aria-describedby={`email-template-body-help${fieldErrors.body ? ' email-template-body-error' : ''}`}
                                onChange={(event) => {
                                    setForm((prev) => ({ ...prev, body: event.target.value }));
                                    clearFieldError('body');
                                }}
                                className="mt-2 min-h-[320px] font-mono text-sm"
                                placeholder="<p>Dear {{clientName}},</p>"
                            />
                            <p id="email-template-body-help" className="mt-1 text-[10px] font-medium text-slate-500">
                                HTML fragment only: the shared email layout wraps it with the header and
                                footer.
                            </p>
                            {fieldErrors.body && (
                                <p id="email-template-body-error" className="mt-1 text-[10px] font-bold text-rose-600">
                                    {fieldErrors.body}
                                </p>
                            )}
                        </div>

                        <div className="flex items-center justify-between gap-3 rounded-md border border-slate-200 px-3 py-2">
                            <div>
                                <p className="text-[11px] font-bold text-slate-900">Active</p>
                                <p className="text-[10px] font-medium text-slate-500">
                                    Inactive templates are kept but ignored by senders.
                                </p>
                            </div>
                            <Switch
                                checked={form.isActive}
                                onCheckedChange={(checked) =>
                                    setForm((prev) => ({ ...prev, isActive: checked }))
                                }
                                disabled={readOnly}
                                ariaLabel="Template is active"
                            />
                        </div>

                        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
                            {!readOnly && (
                                <button
                                    type="submit"
                                    disabled={saving}
                                    className="ent-button-primary inline-flex items-center gap-2"
                                >
                                    {saving ? (
                                        <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                                    ) : (
                                        <Save size={14} aria-hidden="true" />
                                    )}
                                    {saving ? 'Saving…' : 'Save'}
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => router.push(LIST_PATH)}
                                className="ent-button-secondary"
                            >
                                Cancel
                            </button>
                            {!readOnly && selectedMeta && (
                                <button
                                    type="button"
                                    onClick={handleLoadDefault}
                                    className="ent-button-secondary inline-flex items-center gap-2 sm:ml-auto"
                                >
                                    <RotateCcw size={14} aria-hidden="true" />
                                    Load default content
                                </button>
                            )}
                        </div>
                    </form>

                    <div className="lg:sticky lg:top-6 lg:self-start">
                        <EmailPreviewPane
                            state={preview}
                            meta={selectedMeta}
                            type={form.type}
                            registryReady={typesLoaded}
                            onRetry={() => {
                                void runPreview();
                            }}
                        />
                    </div>
                </div>
            )}
        </div>
    );
}
