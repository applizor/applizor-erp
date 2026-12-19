'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import api from '@/lib/api';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Textarea';
import { useCurrency } from '@/context/CurrencyContext';
import type { CreateDealInput, Deal, DealPriority, UpdateDealInput } from '@/lib/api/deals';

/**
 * D8-F2: create/edit dialog for a Deal (spec §5.1, validation §3.8).
 *
 * Presentational: the page owns the API call and passes it as `onSubmit`
 * (which must reject on failure so the dialog can show the server `error`
 * inline). Stage is never edited here - it moves through the board/detail
 * stage control (`PUT /deals/:id/stage`). Edit mode also hides `leadId`
 * (immutable after creation, §3.2).
 */

export interface DealFormSubmitPayloadCreate {
    mode: 'create';
    values: CreateDealInput;
}

export interface DealFormSubmitPayloadEdit {
    mode: 'edit';
    dealId: string;
    values: UpdateDealInput;
}

export type DealFormSubmitPayload = DealFormSubmitPayloadCreate | DealFormSubmitPayloadEdit;

export interface DealFormDialogProps {
    isOpen: boolean;
    onClose: () => void;
    /** `null`/omitted = create mode. */
    deal?: Deal | null;
    /** Performs the save; must reject on failure. */
    onSubmit: (payload: DealFormSubmitPayload) => Promise<void>;
}

interface RelationOption {
    id: string;
    name: string;
}

interface DealFormState {
    name: string;
    description: string;
    value: string;
    currency: string;
    probability: string;
    expectedCloseDate: string;
    source: string;
    priority: DealPriority;
    tags: string;
    ownerId: string;
    clientId: string;
    leadId: string;
}

interface DealFieldErrors {
    name?: string;
    value?: string;
    currency?: string;
    probability?: string;
    expectedCloseDate?: string;
    tags?: string;
}

const MAX_NAME = 200;
const MAX_VALUE = 9999999999.99;
const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 50;

const PRIORITIES: DealPriority[] = ['low', 'medium', 'high'];

const FIELD_IDS: Record<keyof DealFieldErrors, string> = {
    name: 'deal-name',
    value: 'deal-value',
    currency: 'deal-currency',
    probability: 'deal-probability',
    expectedCloseDate: 'deal-expected-close',
    tags: 'deal-tags',
};

const toFormState = (deal: Deal | null | undefined, defaultCurrency: string): DealFormState =>
    deal
        ? {
              name: deal.name,
              description: deal.description ?? '',
              value: deal.value ?? '',
              currency: deal.currency || defaultCurrency,
              probability: String(deal.probability ?? 0),
              // Contract is YYYY-MM-DD; tolerate a full ISO timestamp too.
              expectedCloseDate: deal.expectedCloseDate ? deal.expectedCloseDate.slice(0, 10) : '',
              source: deal.source ?? '',
              priority: deal.priority ?? 'medium',
              tags: (deal.tags ?? []).join(', '),
              ownerId: deal.ownerId ?? '',
              clientId: deal.clientId ?? '',
              leadId: deal.leadId ?? '',
          }
        : {
              name: '',
              description: '',
              value: '',
              currency: defaultCurrency,
              probability: '',
              expectedCloseDate: '',
              source: '',
              priority: 'medium',
              tags: '',
              ownerId: '',
              clientId: '',
              leadId: '',
          };

const parseTags = (raw: string): string[] =>
    raw
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean);

/** §3.8 validation mirrored inline (messages = API contract). */
const validate = (form: DealFormState): DealFieldErrors => {
    const errors: DealFieldErrors = {};

    const name = form.name.trim();
    if (!name) errors.name = 'Deal name is required';
    else if (name.length > MAX_NAME) errors.name = 'Deal name must be 200 characters or less';

    const value = form.value.trim();
    if (value) {
        const numeric = Number(value);
        if (!Number.isFinite(numeric) || numeric < 0 || numeric > MAX_VALUE) {
            errors.value = 'Value must be a non-negative number';
        }
    }

    if (!/^[A-Za-z]{3}$/.test(form.currency.trim())) {
        errors.currency = 'Invalid currency';
    }

    const probability = form.probability.trim();
    if (probability) {
        const numeric = Number(probability);
        if (!Number.isInteger(numeric) || numeric < 0 || numeric > 100) {
            errors.probability = 'Probability must be between 0 and 100';
        }
    }

    const closeDate = form.expectedCloseDate.trim();
    if (
        closeDate &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(closeDate) ||
            Number.isNaN(new Date(`${closeDate}T00:00:00.000Z`).getTime()))
    ) {
        errors.expectedCloseDate = 'Invalid expected close date';
    }

    const tags = parseTags(form.tags);
    if (tags.length > MAX_TAGS || tags.some((tag) => tag.length > MAX_TAG_LENGTH)) {
        errors.tags = 'Invalid tags';
    }

    return errors;
};

const buildPayload = (form: DealFormState, deal: Deal | null | undefined): DealFormSubmitPayload => {
    const tags = parseTags(form.tags);
    const value = form.value.trim() || null;
    const probability = form.probability.trim() ? Number(form.probability) : null;
    const currency = form.currency.trim().toUpperCase();

    if (deal) {
        const values: UpdateDealInput = {
            name: form.name.trim(),
            description: form.description.trim() || null,
            value,
            currency,
            // Empty = explicit 0 (the field was cleared by the user).
            probability: probability ?? 0,
            expectedCloseDate: form.expectedCloseDate.trim() || null,
            source: form.source.trim() || null,
            priority: form.priority,
            tags,
            ownerId: form.ownerId || null,
            clientId: form.clientId || null,
        };
        return { mode: 'edit', dealId: deal.id, values };
    }

    const values: CreateDealInput = {
        name: form.name.trim(),
        currency,
        priority: form.priority,
        tags,
        // Create sends only filled fields so server defaults apply.
        ...(form.description.trim() ? { description: form.description.trim() } : {}),
        ...(form.leadId ? { leadId: form.leadId } : {}),
        ...(form.clientId ? { clientId: form.clientId } : {}),
        ...(value ? { value } : {}),
        ...(probability !== null ? { probability } : {}),
        ...(form.expectedCloseDate.trim()
            ? { expectedCloseDate: form.expectedCloseDate.trim() }
            : {}),
        ...(form.source.trim() ? { source: form.source.trim() } : {}),
        ...(form.ownerId ? { ownerId: form.ownerId } : {}),
    };
    return { mode: 'create', values };
};

/** Server `{ error }` message when present, else a fallback (spec §3.9). */
const serverErrorMessage = (err: unknown, fallback: string): string => {
    if (axios.isAxiosError(err)) {
        const data = err.response?.data as { error?: string } | undefined;
        if (data?.error) return data.error;
    }
    return fallback;
};

/** Keep the currently selected id in the options if the first page didn't include it. */
const withCurrent = (
    options: RelationOption[],
    id: string | null | undefined,
    name?: string | null
): RelationOption[] =>
    id && !options.some((option) => option.id === id)
        ? [...options, { id, name: name || id }]
        : options;

export function DealFormDialog({ isOpen, onClose, deal, onSubmit }: DealFormDialogProps) {
    const { currency: companyCurrency } = useCurrency();
    const isEdit = !!deal;

    const [form, setForm] = useState<DealFormState>(() => toFormState(null, 'INR'));
    const [fieldErrors, setFieldErrors] = useState<DealFieldErrors>({});
    const [formError, setFormError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    const [owners, setOwners] = useState<RelationOption[]>([]);
    const [clients, setClients] = useState<RelationOption[]>([]);
    const [leads, setLeads] = useState<RelationOption[]>([]);
    const [optionsLoading, setOptionsLoading] = useState(false);
    const [optionsError, setOptionsError] = useState('');

    // Read the latest company currency on open without re-initializing the
    // form if the async currency fetch resolves while the dialog is open.
    const currencyRef = useRef(companyCurrency);
    currencyRef.current = companyCurrency;

    // Re-initialize each time the dialog opens (create vs edit, different row).
    useEffect(() => {
        if (!isOpen) return;
        setForm(toFormState(deal, currencyRef.current));
        setFieldErrors({});
        setFormError('');
        setSubmitting(false);
    }, [isOpen, deal]);

    // Relation selects load company data on open (owner users, clients, leads).
    useEffect(() => {
        if (!isOpen) return;
        let cancelled = false;
        setOptionsLoading(true);
        setOptionsError('');

        (async () => {
            try {
                const [usersRes, clientsRes, leadsRes] = await Promise.all([
                    api.get('/auth'),
                    api.get('/clients', { params: { limit: 100 } }),
                    api.get('/leads', { params: { limit: 100 } }),
                ]);
                if (cancelled) return;

                const users: Array<{ id: string; name?: string }> = Array.isArray(usersRes.data)
                    ? usersRes.data
                    : [];
                setOwners(users.map((user) => ({ id: user.id, name: user.name || user.id })));

                const clientRows: Array<{ id: string; name: string }> =
                    clientsRes.data?.clients ?? [];
                setClients(clientRows.map((client) => ({ id: client.id, name: client.name })));

                const leadRows: Array<{ id: string; name: string }> = leadsRes.data?.leads ?? [];
                setLeads(leadRows.map((lead) => ({ id: lead.id, name: lead.name })));
            } catch {
                if (!cancelled) {
                    setOptionsError('Could not load company users, clients or leads.');
                }
            } finally {
                if (!cancelled) setOptionsLoading(false);
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [isOpen]);

    const ownerOptions = withCurrent(owners, deal?.ownerId, deal?.owner?.name);
    const clientOptions = withCurrent(clients, deal?.clientId, deal?.client?.name);

    const update = (patch: Partial<DealFormState>) => {
        const normalized =
            patch.currency !== undefined
                ? { ...patch, currency: patch.currency.toUpperCase() }
                : patch;
        setForm((prev) => ({ ...prev, ...normalized }));
        // An edited field drops its stale error; it re-validates on save.
        setFieldErrors((prev) => {
            const next = { ...prev };
            (Object.keys(normalized) as (keyof DealFieldErrors)[]).forEach((key) => {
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
            setFormError('');
            const first = (Object.keys(FIELD_IDS) as (keyof DealFieldErrors)[]).find(
                (key) => errors[key]
            );
            if (first) document.getElementById(FIELD_IDS[first])?.focus();
            return;
        }

        setSubmitting(true);
        setFormError('');
        try {
            await onSubmit(buildPayload(form, deal));
        } catch (err: unknown) {
            setFormError(serverErrorMessage(err, 'Failed to save deal'));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title={isEdit ? 'Edit Deal' : 'New Deal'}
            maxWidth="2xl"
        >
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                <div className="space-y-1.5">
                    <Label htmlFor="deal-name">
                        Name{' '}
                        <span className="text-rose-500" aria-hidden="true">
                            *
                        </span>
                    </Label>
                    <Input
                        id="deal-name"
                        value={form.name}
                        onChange={(e) => update({ name: e.target.value })}
                        placeholder="e.g. Acme ERP rollout"
                        disabled={submitting}
                        required
                        aria-invalid={fieldErrors.name ? true : undefined}
                        aria-describedby={fieldErrors.name ? 'deal-name-error' : undefined}
                        className={fieldErrors.name ? 'ent-input-error' : ''}
                    />
                    {fieldErrors.name && (
                        <p id="deal-name-error" className="text-[10px] font-bold text-rose-600">
                            {fieldErrors.name}
                        </p>
                    )}
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                        <Label htmlFor="deal-value">Value</Label>
                        <Input
                            id="deal-value"
                            inputMode="decimal"
                            value={form.value}
                            onChange={(e) => update({ value: e.target.value })}
                            placeholder="0.00"
                            disabled={submitting}
                            aria-invalid={fieldErrors.value ? true : undefined}
                            aria-describedby={fieldErrors.value ? 'deal-value-error' : undefined}
                            className={fieldErrors.value ? 'ent-input-error' : ''}
                        />
                        {fieldErrors.value && (
                            <p id="deal-value-error" className="text-[10px] font-bold text-rose-600">
                                {fieldErrors.value}
                            </p>
                        )}
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="deal-currency">Currency</Label>
                        <Input
                            id="deal-currency"
                            value={form.currency}
                            maxLength={3}
                            onChange={(e) => update({ currency: e.target.value })}
                            placeholder="INR"
                            disabled={submitting}
                            aria-invalid={fieldErrors.currency ? true : undefined}
                            aria-describedby={
                                fieldErrors.currency ? 'deal-currency-error' : 'deal-currency-hint'
                            }
                            className={fieldErrors.currency ? 'ent-input-error' : ''}
                        />
                        {fieldErrors.currency ? (
                            <p id="deal-currency-error" className="text-[10px] font-bold text-rose-600">
                                {fieldErrors.currency}
                            </p>
                        ) : (
                            <p id="deal-currency-hint" className="text-[10px] font-medium text-slate-500">
                                3-letter ISO code.
                            </p>
                        )}
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="deal-probability">Probability (%)</Label>
                        <Input
                            id="deal-probability"
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={100}
                            step={1}
                            value={form.probability}
                            onChange={(e) => update({ probability: e.target.value })}
                            placeholder="0"
                            disabled={submitting}
                            aria-invalid={fieldErrors.probability ? true : undefined}
                            aria-describedby={
                                fieldErrors.probability
                                    ? 'deal-probability-error'
                                    : 'deal-probability-hint'
                            }
                            className={fieldErrors.probability ? 'ent-input-error' : ''}
                        />
                        {fieldErrors.probability ? (
                            <p id="deal-probability-error" className="text-[10px] font-bold text-rose-600">
                                {fieldErrors.probability}
                            </p>
                        ) : (
                            <p id="deal-probability-hint" className="text-[10px] font-medium text-slate-500">
                                0–100. Forced to 100 on Won and 0 on Lost.
                            </p>
                        )}
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="deal-expected-close">Expected close</Label>
                        <Input
                            id="deal-expected-close"
                            type="date"
                            value={form.expectedCloseDate}
                            onChange={(e) => update({ expectedCloseDate: e.target.value })}
                            disabled={submitting}
                            aria-invalid={fieldErrors.expectedCloseDate ? true : undefined}
                            aria-describedby={
                                fieldErrors.expectedCloseDate ? 'deal-expected-close-error' : undefined
                            }
                            className={fieldErrors.expectedCloseDate ? 'ent-input-error' : ''}
                        />
                        {fieldErrors.expectedCloseDate && (
                            <p id="deal-expected-close-error" className="text-[10px] font-bold text-rose-600">
                                {fieldErrors.expectedCloseDate}
                            </p>
                        )}
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="deal-priority">Priority</Label>
                        <Select
                            id="deal-priority"
                            value={form.priority}
                            onChange={(e) => update({ priority: e.target.value as DealPriority })}
                            disabled={submitting}
                        >
                            {PRIORITIES.map((priority) => (
                                <option key={priority} value={priority}>
                                    {priority.charAt(0).toUpperCase() + priority.slice(1)}
                                </option>
                            ))}
                        </Select>
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="deal-source">Source</Label>
                        <Input
                            id="deal-source"
                            value={form.source}
                            onChange={(e) => update({ source: e.target.value })}
                            placeholder="e.g. inbound"
                            disabled={submitting}
                        />
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="deal-owner">Owner</Label>
                        <Select
                            id="deal-owner"
                            value={form.ownerId}
                            onChange={(e) => update({ ownerId: e.target.value })}
                            disabled={submitting || optionsLoading}
                        >
                            <option value="">{isEdit ? 'Unassigned' : 'Default (me)'}</option>
                            {ownerOptions.map((owner) => (
                                <option key={owner.id} value={owner.id}>
                                    {owner.name}
                                </option>
                            ))}
                        </Select>
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="deal-client">Client</Label>
                        <Select
                            id="deal-client"
                            value={form.clientId}
                            onChange={(e) => update({ clientId: e.target.value })}
                            disabled={submitting || optionsLoading}
                        >
                            <option value="">No client</option>
                            {clientOptions.map((client) => (
                                <option key={client.id} value={client.id}>
                                    {client.name}
                                </option>
                            ))}
                        </Select>
                    </div>

                    {!isEdit && (
                        <div className="space-y-1.5">
                            <Label htmlFor="deal-lead">Lead</Label>
                            <Select
                                id="deal-lead"
                                value={form.leadId}
                                onChange={(e) => update({ leadId: e.target.value })}
                                disabled={submitting || optionsLoading}
                            >
                                <option value="">No lead</option>
                                {leads.map((lead) => (
                                    <option key={lead.id} value={lead.id}>
                                        {lead.name}
                                    </option>
                                ))}
                            </Select>
                        </div>
                    )}
                </div>

                {optionsError && (
                    <p role="alert" className="text-[10px] font-bold text-amber-600">
                        {optionsError}
                    </p>
                )}

                <div className="space-y-1.5">
                    <Label htmlFor="deal-description">Description</Label>
                    <Textarea
                        id="deal-description"
                        rows={3}
                        value={form.description}
                        onChange={(e) => update({ description: e.target.value })}
                        placeholder="Optional notes about this opportunity"
                        disabled={submitting}
                    />
                </div>

                <div className="space-y-1.5">
                    <Label htmlFor="deal-tags">Tags</Label>
                    <Input
                        id="deal-tags"
                        value={form.tags}
                        onChange={(e) => update({ tags: e.target.value })}
                        placeholder="enterprise, renewal"
                        disabled={submitting}
                        aria-invalid={fieldErrors.tags ? true : undefined}
                        aria-describedby={fieldErrors.tags ? 'deal-tags-error' : 'deal-tags-hint'}
                        className={fieldErrors.tags ? 'ent-input-error' : ''}
                    />
                    {fieldErrors.tags ? (
                        <p id="deal-tags-error" className="text-[10px] font-bold text-rose-600">
                            {fieldErrors.tags}
                        </p>
                    ) : (
                        <p id="deal-tags-hint" className="text-[10px] font-medium text-slate-500">
                            Comma-separated, up to {MAX_TAGS} tags of {MAX_TAG_LENGTH} characters each.
                        </p>
                    )}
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
                        {isEdit ? 'Save Deal' : 'Create Deal'}
                    </Button>
                </div>
            </form>
        </Dialog>
    );
}

export default DealFormDialog;
