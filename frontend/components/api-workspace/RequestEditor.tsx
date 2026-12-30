'use client';

/**
 * Enterprise API Request Editor (Postman-class):
 * - Fixes masked header corruption (`************` preserved cleanly when untouched!)
 * - JSON body accepts objects, arrays, AND primitives (+ Format JSON button!)
 * - Body modes: none | raw (JSON/XML/HTML/Text) | urlencoded | formdata | graphql
 * - Auth modes: inherit | none | bearer | basic | api-key | oauth2
 * - Dual Execution Mode selector: Server Proxy vs Browser Direct (Localhost) + auto-hint badge!
 * - `Cmd/Ctrl+S` (Save) and `Cmd/Ctrl+Enter` (Send) + unsaved dirty dot + `beforeunload` guard
 * - Does NOT wipe unsaved edits on background tree refresh
 * - Path variable `:id` detection + variable quick-insert
 * - Copy as cURL + Examples viewer + Timeout/Redirects settings + Delete & Duplicate actions!
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Copy,
    Eye,
    EyeOff,
    Laptop,
    Play,
    RotateCcw,
    Save,
    Server,
    Square,
    Terminal,
    Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/context/ConfirmationContext';
import {
    fromKeyValueRows,
    hasApiAccess,
    isMaskedSecret,
    toKeyValueRows,
    type ApiAccessLevel,
    type ApiAuth,
    type ApiKeyValue,
    type ApiRequestBody,
    type ApiRequestDetail,
    type ApiRequestInput,
    type ApiRequestSummary,
    type ApiSavedExample,
} from '@/lib/api/api-workspace';
import { isLocalOrPrivateUrl } from '@/lib/api/browser-executor';
import { KeyValueEditor, newKeyValueRow, type KeyValueRow } from './KeyValueEditor';
import { MarkdownDocPanel } from './MarkdownView';

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
const HEADER_PRESETS = [
    'Accept',
    'Authorization',
    'Cache-Control',
    'Content-Type',
    'Idempotency-Key',
    'User-Agent',
    'X-API-Key',
    'X-Request-Id',
];

const METHOD_COLORS: Record<string, string> = {
    GET: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    POST: 'text-blue-700 bg-blue-50 border-blue-200',
    PUT: 'text-amber-800 bg-amber-50 border-amber-200',
    PATCH: 'text-violet-700 bg-violet-50 border-violet-200',
    DELETE: 'text-rose-700 bg-rose-50 border-rose-200',
    HEAD: 'text-slate-700 bg-slate-100 border-slate-200',
    OPTIONS: 'text-slate-700 bg-slate-100 border-slate-200',
};

export type ExecutionMode = 'server' | 'browser';
type EditorTab = 'params' | 'headers' | 'body' | 'auth' | 'docs' | 'examples' | 'settings';

export interface RequestEditorProps {
    summary: ApiRequestSummary;
    detail: ApiRequestDetail | null;
    loading: boolean;
    error: string | null;
    onRetry?: () => void;
    myAccess: ApiAccessLevel;
    executing: boolean;
    executionMode?: ExecutionMode;
    onExecutionModeChange?: (mode: ExecutionMode) => void;
    onCancelExecute?: () => void;
    availableEnvVars?: Record<string, string>;
    onSave: (input: ApiRequestInput) => Promise<void>;
    onExecute: (options: {
        method: string;
        url: string;
        headers: ApiKeyValue[];
        queryParams: ApiKeyValue[];
        body: ApiRequestBody | null;
        auth: ApiAuth;
        timeoutMs: number;
        followRedirects: boolean;
        mode: ExecutionMode;
        isDirty?: boolean;
    }) => void;
    onDuplicate?: () => Promise<void> | void;
    onDelete?: () => Promise<void> | void;
    onCopyCurl?: () => Promise<void> | void;
    onDirtyChange?: (dirty: boolean) => void;
    onRemoveExample?: (exampleId: string) => Promise<void>;
}

function parseBodyState(body: unknown): {
    mode: 'none' | 'raw' | 'urlencoded' | 'formdata' | 'graphql';
    language: 'json' | 'text' | 'xml' | 'html';
    raw: string;
    urlencoded: KeyValueRow[];
    formdata: KeyValueRow[];
    gqlQuery: string;
    gqlVars: string;
} {
    if (!body || typeof body !== 'object') {
        return {
            mode: 'none',
            language: 'json',
            raw: typeof body === 'string' ? body : '',
            urlencoded: [],
            formdata: [],
            gqlQuery: '',
            gqlVars: '',
        };
    }
    const rec = body as Record<string, any>;
    const mode = rec.mode;
    if (mode === 'none') {
        return { mode: 'none', language: 'json', raw: '', urlencoded: [], formdata: [], gqlQuery: '', gqlVars: '' };
    }
    if (mode === 'graphql') {
        const g = rec.graphql ?? rec;
        const vars = g.variables;
        return {
            mode: 'graphql',
            language: 'json',
            raw: '',
            urlencoded: [],
            formdata: [],
            gqlQuery: typeof g.query === 'string' ? g.query : '',
            gqlVars:
                typeof vars === 'string'
                    ? vars
                    : vars && typeof vars === 'object'
                    ? JSON.stringify(vars, null, 2)
                    : '',
        };
    }
    if (mode === 'urlencoded') {
        return {
            mode: 'urlencoded',
            language: 'text',
            raw: typeof rec.raw === 'string' ? rec.raw : '',
            urlencoded: toKeyValueRows(rec.urlencoded).map((r) => newKeyValueRow(r)),
            formdata: [],
            gqlQuery: '',
            gqlVars: '',
        };
    }
    if (mode === 'formdata') {
        return {
            mode: 'formdata',
            language: 'text',
            raw: '',
            urlencoded: [],
            formdata: toKeyValueRows(rec.formdata).map((r) => newKeyValueRow(r)),
            gqlQuery: '',
            gqlVars: '',
        };
    }
    if (typeof rec.raw === 'string' || mode === 'raw' || mode === 'json') {
        const lang = rec.language === 'xml' || rec.language === 'html' || rec.language === 'text' ? rec.language : 'json';
        return {
            mode: 'raw',
            language: lang,
            raw: typeof rec.raw === 'string' ? rec.raw : JSON.stringify(rec.raw ?? '', null, 2),
            urlencoded: [],
            formdata: [],
            gqlQuery: '',
            gqlVars: '',
        };
    }
    return {
        mode: 'raw',
        language: 'json',
        raw: JSON.stringify(body, null, 2),
        urlencoded: [],
        formdata: [],
        gqlQuery: '',
        gqlVars: '',
    };
}

function buildBodyPayload(state: ReturnType<typeof parseBodyState>): { ok: true; value: ApiRequestBody | null } | { ok: false; error: string } {
    if (state.mode === 'none') return { ok: true, value: { mode: 'none' } };
    if (state.mode === 'urlencoded') {
        return { ok: true, value: { mode: 'urlencoded', urlencoded: fromKeyValueRows(state.urlencoded) } };
    }
    if (state.mode === 'formdata') {
        return { ok: true, value: { mode: 'formdata', formdata: fromKeyValueRows(state.formdata) } };
    }
    if (state.mode === 'graphql') {
        let variables: any = undefined;
        if (state.gqlVars.trim()) {
            try {
                variables = JSON.parse(state.gqlVars);
            } catch {
                return { ok: false, error: 'GraphQL variables must be valid JSON' };
            }
        }
        return { ok: true, value: { mode: 'graphql', graphql: { query: state.gqlQuery, variables } } };
    }
    // raw mode: validate JSON if json selected (ALLOW arrays, objects, primitives!)
    if (state.language === 'json' && state.raw.trim()) {
        try {
            JSON.parse(state.raw);
        } catch {
            return { ok: false, error: 'Body JSON is invalid. Fix syntax or switch language to Text.' };
        }
    }
    return { ok: true, value: { mode: 'raw', language: state.language, raw: state.raw } };
}

export function RequestEditor({
    summary,
    detail,
    loading,
    error,
    onRetry,
    myAccess,
    executing,
    executionMode = 'server',
    onExecutionModeChange,
    onCancelExecute,
    availableEnvVars = {},
    onSave,
    onExecute,
    onDuplicate,
    onDelete,
    onCopyCurl,
    onDirtyChange,
    onRemoveExample,
}: RequestEditorProps) {
    const toast = useToast();
    const { confirm } = useConfirm();
    const canEdit = hasApiAccess(myAccess, 'edit');
    const canExecute = hasApiAccess(myAccess, 'execute');
    const canDelete = hasApiAccess(myAccess, 'manage');

    const [activeTab, setActiveTab] = useState<EditorTab>('params');
    const [name, setName] = useState(summary.name);
    const [method, setMethod] = useState(summary.method);
    const [url, setUrl] = useState(summary.url ?? '');
    const [paramRows, setParamRows] = useState<KeyValueRow[]>([]);
    const [headerRows, setHeaderRows] = useState<KeyValueRow[]>([]);
    const [bodyState, setBodyState] = useState(() => parseBodyState(null));
    const [auth, setAuth] = useState<ApiAuth>({ type: 'inherit' });
    const [revealAuth, setRevealAuth] = useState(false);
    const [timeoutMs, setTimeoutMs] = useState(30000);
    const [followRedirects, setFollowRedirects] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const loadedIdRef = useRef<string | null>(null);
    const loadedVersionRef = useRef<number | undefined>(undefined);

    const hydrate = useCallback((d: ApiRequestDetail | null, s: ApiRequestSummary) => {
        setName(d?.name ?? s.name);
        setMethod(d?.method ?? s.method);
        setUrl(d?.url ?? s.url ?? '');
        setParamRows(toKeyValueRows(d?.queryParams).map((r) => newKeyValueRow(r)));
        setHeaderRows(toKeyValueRows(d?.headers).map((r) => newKeyValueRow(r)));
        setBodyState(parseBodyState(d?.body));
        const rawAuth = d?.auth && typeof d.auth === 'object' && !Array.isArray(d.auth)
            ? ({ ...(d.auth as ApiAuth) })
            : { type: 'inherit' };
        setAuth(rawAuth);
        setDirty(false);
        loadedIdRef.current = d?.id ?? s.id;
        loadedVersionRef.current = d?.version;
    }, []);

    // Only hydrate when switching to a DIFFERENT request OR when clean detail finishes loading!
    useEffect(() => {
        const nextId = detail?.id ?? summary.id;
        if (nextId !== loadedIdRef.current) {
            hydrate(detail, summary);
        } else if (!dirty && detail && detail.version !== loadedVersionRef.current) {
            hydrate(detail, summary);
        }
    }, [detail, summary, dirty, hydrate]);

    useEffect(() => {
        onDirtyChange?.(dirty);
    }, [dirty, onDirtyChange]);

    // Protect browser reload / tab close when unsaved
    useEffect(() => {
        if (!dirty) return;
        const handler = (e: BeforeUnloadEvent) => {
            e.preventDefault();
            e.returnValue = '';
        };
        window.addEventListener('beforeunload', handler);
        return () => window.removeEventListener('beforeunload', handler);
    }, [dirty]);

    const markDirty = () => {
        if (canEdit) setDirty(true);
    };

    const resolvedPreviewUrl = useMemo(() => {
        return url.replace(/\{\{\s*([A-Za-z0-9_$-]+)\s*\}\}/g, (match, key: string) =>
            Object.prototype.hasOwnProperty.call(availableEnvVars, key) ? availableEnvVars[key] : match
        );
    }, [url, availableEnvVars]);

    const looksLocal = useMemo(() => isLocalOrPrivateUrl(resolvedPreviewUrl), [resolvedPreviewUrl]);

    const pathParams = useMemo(() => {
        const out = new Set<string>();
        const pathOnly = url.split('?')[0].replace(/^https?:\/\/[^/]+/i, '');
        const matches = pathOnly.matchAll(/:([A-Za-z_][A-Za-z0-9_]*)/g);
        for (const m of matches) out.add(m[1]);
        return Array.from(out);
    }, [url]);

    const examples: ApiSavedExample[] = useMemo(() => {
        return Array.isArray(detail?.examples) ? (detail.examples as ApiSavedExample[]) : [];
    }, [detail]);

    const handleSave = useCallback(async () => {
        if (!canEdit || saving) return;
        const bodyRes = buildBodyPayload(bodyState);
        if (!bodyRes.ok) {
            toast.error(bodyRes.error);
            setActiveTab('body');
            return;
        }
        setSaving(true);
        try {
            const payload: ApiRequestInput = {
                name: name.trim() || summary.name,
                method,
                url: url.trim(),
                headers: fromKeyValueRows(headerRows),
                queryParams: fromKeyValueRows(paramRows),
                body: bodyRes.value,
                auth,
                expectedVersion: detail?.version,
            };
            await onSave(payload);
            setDirty(false);
        } finally {
            setSaving(false);
        }
    }, [canEdit, saving, bodyState, name, summary.name, method, url, headerRows, paramRows, auth, detail?.version, onSave, toast]);

    const handleSend = useCallback(() => {
        if (!canExecute) return;
        const bodyRes = buildBodyPayload(bodyState);
        if (!bodyRes.ok) {
            toast.error(bodyRes.error);
            return;
        }
        onExecute({
            method,
            url,
            headers: fromKeyValueRows(headerRows),
            queryParams: fromKeyValueRows(paramRows),
            body: bodyRes.value,
            auth,
            timeoutMs,
            followRedirects,
            mode: executionMode,
            isDirty: dirty,
        });
    }, [canExecute, bodyState, method, url, headerRows, paramRows, auth, timeoutMs, followRedirects, executionMode, dirty, onExecute, toast]);

    // Global keyboard shortcuts: Cmd/Ctrl+S (save) & Cmd/Ctrl+Enter (send)
    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                if (canEdit && dirty) handleSave();
            } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                if (canExecute && !executing) handleSend();
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [canEdit, dirty, handleSave, canExecute, executing, handleSend]);

    const handleFormatJson = () => {
        try {
            const parsed = JSON.parse(bodyState.raw);
            setBodyState((prev) => ({ ...prev, raw: JSON.stringify(parsed, null, 2) }));
            markDirty();
        } catch {
            toast.error('Cannot format invalid JSON');
        }
    };

    const handleDelete = async () => {
        if (!onDelete) return;
        const ok = await confirm({
            title: 'Delete request',
            message: `Delete "${name}"? This cannot be undone.`,
            confirmText: 'Delete',
            type: 'danger',
        });
        if (!ok) return;
        await onDelete();
    };

    const tabs: Array<{ key: EditorTab; label: string }> = [
        { key: 'params', label: `Params (${paramRows.filter((r) => r.key.trim()).length})` },
        { key: 'headers', label: `Headers (${headerRows.filter((r) => r.key.trim()).length})` },
        { key: 'body', label: 'Body' },
        { key: 'auth', label: 'Auth' },
        { key: 'docs', label: 'Docs' },
        { key: 'examples', label: `Examples (${examples.length})` },
        { key: 'settings', label: 'Settings' },
    ];

    const onTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
        if (e.key === 'ArrowRight') {
            e.preventDefault();
            setActiveTab(tabs[(idx + 1) % tabs.length].key);
        } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            setActiveTab(tabs[(idx - 1 + tabs.length) % tabs.length].key);
        }
    };

    if (loading) {
        return (
            <div className="ent-card p-6 animate-pulse space-y-4">
                <div className="h-6 w-1/3 bg-slate-100 rounded" />
                <div className="h-10 w-full bg-slate-100 rounded" />
                <div className="h-44 w-full bg-slate-100 rounded" />
            </div>
        );
    }

    if (error) {
        return (
            <div role="alert" className="ent-card p-6 text-center space-y-3">
                <p className="text-sm font-medium text-rose-700">{error}</p>
                {onRetry && (
                    <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                        <RotateCcw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                        Retry
                    </Button>
                )}
            </div>
        );
    }

    const renderAuthSecretInput = (field: 'token' | 'password' | 'value' | 'accessToken', label: string, placeholder: string) => {
        const val = typeof auth[field] === 'string' ? (auth[field] as string) : '';
        const masked = isMaskedSecret(val);
        return (
            <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">{label}</span>
                <div className="relative">
                    <input
                        type={revealAuth || masked ? 'text' : 'password'}
                        disabled={!canEdit}
                        value={masked ? '' : val}
                        onChange={(e) => {
                            setAuth((prev) => ({ ...prev, [field]: e.target.value }));
                            markDirty();
                        }}
                        placeholder={masked ? '•••••• (stored secret kept — type to replace)' : placeholder}
                        className="ent-input w-full text-xs font-mono pr-8"
                    />
                    {!masked && (
                        <button
                            type="button"
                            onClick={() => setRevealAuth((v) => !v)}
                            aria-label={revealAuth ? 'Hide secret' : 'Show secret'}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                        >
                            {revealAuth ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                    )}
                </div>
            </label>
        );
    };

    return (
        <section className="ent-card overflow-hidden" aria-label="Request editor">
            {/* Title + Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                    <input
                        type="text"
                        value={name}
                        disabled={!canEdit}
                        onChange={(e) => {
                            setName(e.target.value);
                            markDirty();
                        }}
                        aria-label="Request name"
                        className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500 rounded px-1 -ml-1 truncate"
                    />
                    {dirty && (
                        <span className="shrink-0 rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                            Unsaved
                        </span>
                    )}
                    {detail?.version && (
                        <span className="shrink-0 text-[11px] text-slate-400 font-mono">v{detail.version}</span>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                    {onCopyCurl && (
                        <Button type="button" variant="outline" size="sm" onClick={onCopyCurl} title="Copy as cURL">
                            <Terminal className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                            cURL
                        </Button>
                    )}
                    {canEdit && onDuplicate && (
                        <Button type="button" variant="outline" size="sm" onClick={onDuplicate} title="Duplicate request">
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                    )}
                    {canEdit && (
                        <Button type="button" variant="outline" size="sm" onClick={handleSave} disabled={saving || !dirty}>
                            <Save className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                            {saving ? 'Saving...' : 'Save'}
                        </Button>
                    )}
                    {canDelete && onDelete && (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={handleDelete}
                            aria-label="Delete request"
                            className="text-rose-600 hover:bg-rose-50 hover:border-rose-200"
                        >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                    )}
                </div>
            </div>

            {/* URL Bar + Execution Mode + Send */}
            <div className="p-4 space-y-2 border-b border-slate-100">
                <div className="flex flex-col sm:flex-row gap-2">
                    <CustomSelect
                        searchable={false}
                        value={method}
                        disabled={!canEdit}
                        onChange={(val) => {
                            setMethod(val);
                            markDirty();
                        }}
                        ariaLabel="HTTP method"
                        className="w-[120px] font-mono shrink-0"
                        options={HTTP_METHODS.map((m) => ({ label: m, value: m }))}
                    />

                    <input
                        type="text"
                        value={url}
                        disabled={!canEdit}
                        onChange={(e) => {
                            setUrl(e.target.value);
                            markDirty();
                        }}
                        placeholder="https://api.example.com/v1/users  or  {{baseUrl}}/users/:id"
                        aria-label="Request URL"
                        className="ent-input h-10 flex-1 min-w-0 font-mono text-xs"
                    />

                    {executing && onCancelExecute ? (
                        <Button type="button" variant="outline" onClick={onCancelExecute} className="h-10 shrink-0 text-rose-600 border-rose-200">
                            <Square className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                            Cancel
                        </Button>
                    ) : (
                        <Button type="button" onClick={handleSend} disabled={!canExecute || executing} className="h-10 shrink-0 px-5">
                            <Play className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                            Send
                        </Button>
                    )}
                </div>

                {/* Execution Mode Switcher & Localhost Hint */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                        {resolvedPreviewUrl !== url && (
                            <span className="font-mono text-[11px] text-slate-500 truncate max-w-md" title={resolvedPreviewUrl}>
                                → {resolvedPreviewUrl}
                            </span>
                        )}
                        {looksLocal && executionMode === 'server' && (
                            <button
                                type="button"
                                onClick={() => onExecutionModeChange?.('browser')}
                                className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
                            >
                                <Laptop className="h-3 w-3" aria-hidden="true" />
                                Localhost detected — switch to Browser Direct
                            </button>
                        )}
                    </div>

                    {onExecutionModeChange && (
                        <div className="inline-flex rounded-lg border border-slate-900/[0.08] overflow-hidden shrink-0" role="group" aria-label="Execution mode">
                            <button
                                type="button"
                                onClick={() => onExecutionModeChange('server')}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium ${
                                    executionMode === 'server' ? 'bg-[#111827] text-white' : 'bg-white text-slate-600 hover:bg-slate-50'
                                }`}
                                title="Route through ERP backend (server secrets decrypted safely, no CORS)"
                            >
                                <Server className="h-3 w-3" aria-hidden="true" />
                                Server Proxy
                            </button>
                            <button
                                type="button"
                                onClick={() => onExecutionModeChange('browser')}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium ${
                                    executionMode === 'browser' ? 'bg-emerald-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'
                                }`}
                                title="Call directly from your browser (works with http://localhost & local VPNs!)"
                            >
                                <Laptop className="h-3 w-3" aria-hidden="true" />
                                Browser Direct
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {/* Tabs */}
            <div className="px-3 pt-2 pb-1 border-b border-slate-900/[0.06]">
                <div role="tablist" aria-label="Request options" className="ent-seg-tabs overflow-x-auto max-w-full">
                    {tabs.map((t, idx) => (
                        <button
                            key={t.key}
                            id={`req-tab-${t.key}`}
                            type="button"
                            role="tab"
                            aria-selected={activeTab === t.key}
                            aria-controls={`req-panel-${t.key}`}
                            data-active={activeTab === t.key}
                            tabIndex={activeTab === t.key ? 0 : -1}
                            onKeyDown={(e) => onTabKeyDown(e, idx)}
                            onClick={() => setActiveTab(t.key)}
                            className="ent-seg-tab shrink-0"
                        >
                            {t.label}
                        </button>
                    ))}
                </div>
            </div>

            {/* Tab Panels */}
            <div className="p-4">
                {activeTab === 'params' && (
                    <div id="req-panel-params" role="tabpanel" aria-labelledby="req-tab-params" className="space-y-4">
                        {pathParams.length > 0 && (
                            <div className="rounded-lg border border-blue-100 bg-blue-50/50 p-3 space-y-1.5">
                                <p className="text-xs font-semibold text-blue-900">Path Variables detected</p>
                                <div className="flex flex-wrap gap-1.5">
                                    {pathParams.map((p) => (
                                        <span key={p} className="rounded bg-white border border-blue-200 px-2 py-0.5 font-mono text-[11px] text-blue-800">
                                            :{p}
                                        </span>
                                    ))}
                                </div>
                                <p className="text-[11px] text-blue-700">Add a parameter row with key <code>:{pathParams[0]}</code> or define it in your environment.</p>
                            </div>
                        )}
                        <KeyValueEditor
                            rows={paramRows}
                            onChange={(next) => {
                                setParamRows(next);
                                markDirty();
                            }}
                            disabled={!canEdit}
                            keyPlaceholder="Param name"
                            valuePlaceholder="Value"
                            addLabel="Add query param"
                        />
                    </div>
                )}

                {activeTab === 'headers' && (
                    <div id="req-panel-headers" role="tabpanel" aria-labelledby="req-tab-headers">
                        <KeyValueEditor
                            rows={headerRows}
                            onChange={(next) => {
                                setHeaderRows(next);
                                markDirty();
                            }}
                            disabled={!canEdit}
                            keyPlaceholder="Header name"
                            valuePlaceholder="Value"
                            maskSensitiveKeys
                            presets={HEADER_PRESETS}
                            addLabel="Add header"
                        />
                    </div>
                )}

                {activeTab === 'body' && (
                    <div id="req-panel-body" role="tabpanel" aria-labelledby="req-tab-body" className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                                {(['none', 'raw', 'urlencoded', 'formdata', 'graphql'] as const).map((m) => (
                                    <label key={m} className="inline-flex items-center gap-1.5 cursor-pointer">
                                        <input
                                            type="radio"
                                            name="body-mode"
                                            checked={bodyState.mode === m}
                                            disabled={!canEdit}
                                            onChange={() => {
                                                setBodyState((prev) => ({ ...prev, mode: m }));
                                                markDirty();
                                            }}
                                            className="text-primary-600"
                                        />
                                        <span className="capitalize font-medium text-slate-700">
                                            {m === 'urlencoded' ? 'x-www-form-urlencoded' : m === 'formdata' ? 'form-data' : m}
                                        </span>
                                    </label>
                                ))}
                            </div>

                            {bodyState.mode === 'raw' && (
                                <div className="flex items-center gap-2">
                                    <CustomSelect
                                        searchable={false}
                                        value={bodyState.language}
                                        disabled={!canEdit}
                                        onChange={(val) => {
                                            setBodyState((prev) => ({ ...prev, language: val as any }));
                                            markDirty();
                                        }}
                                        ariaLabel="Raw body format"
                                        className="w-[100px]"
                                        options={[
                                            { label: 'JSON', value: 'json' },
                                            { label: 'Text', value: 'text' },
                                            { label: 'XML', value: 'xml' },
                                            { label: 'HTML', value: 'html' },
                                        ]}
                                    />
                                    {bodyState.language === 'json' && canEdit && (
                                        <Button type="button" variant="outline" size="sm" onClick={handleFormatJson}>
                                            Beautify
                                        </Button>
                                    )}
                                </div>
                            )}
                        </div>

                        {bodyState.mode === 'none' && (
                            <p className="text-xs text-slate-500 py-4 text-center">This request does not have a body.</p>
                        )}

                        {bodyState.mode === 'raw' && (
                            <textarea
                                value={bodyState.raw}
                                disabled={!canEdit}
                                onChange={(e) => {
                                    setBodyState((prev) => ({ ...prev, raw: e.target.value }));
                                    markDirty();
                                }}
                                placeholder={bodyState.language === 'json' ? '{\n  "name": "Alice"\n}' : 'Request body...'}
                                className="ent-textarea w-full min-h-[200px] font-mono text-xs"
                            />
                        )}

                        {bodyState.mode === 'urlencoded' && (
                            <KeyValueEditor
                                rows={bodyState.urlencoded}
                                onChange={(next) => {
                                    setBodyState((prev) => ({ ...prev, urlencoded: next }));
                                    markDirty();
                                }}
                                disabled={!canEdit}
                                addLabel="Add field"
                            />
                        )}

                        {bodyState.mode === 'formdata' && (
                            <KeyValueEditor
                                rows={bodyState.formdata}
                                onChange={(next) => {
                                    setBodyState((prev) => ({ ...prev, formdata: next }));
                                    markDirty();
                                }}
                                disabled={!canEdit}
                                addLabel="Add form field"
                            />
                        )}

                        {bodyState.mode === 'graphql' && (
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                                <label className="block space-y-1">
                                    <span className="text-xs font-medium text-slate-600">Query / Mutation</span>
                                    <textarea
                                        value={bodyState.gqlQuery}
                                        disabled={!canEdit}
                                        onChange={(e) => {
                                            setBodyState((prev) => ({ ...prev, gqlQuery: e.target.value }));
                                            markDirty();
                                        }}
                                        placeholder={'query GetUser($id: ID!) {\n  user(id: $id) { id name }\n}'}
                                        className="ent-textarea w-full min-h-[180px] font-mono text-xs"
                                    />
                                </label>
                                <label className="block space-y-1">
                                    <span className="text-xs font-medium text-slate-600">Variables (JSON)</span>
                                    <textarea
                                        value={bodyState.gqlVars}
                                        disabled={!canEdit}
                                        onChange={(e) => {
                                            setBodyState((prev) => ({ ...prev, gqlVars: e.target.value }));
                                            markDirty();
                                        }}
                                        placeholder={'{\n  "id": "123"\n}'}
                                        className="ent-textarea w-full min-h-[180px] font-mono text-xs"
                                    />
                                </label>
                            </div>
                        )}
                    </div>
                )}

                {activeTab === 'auth' && (
                    <div id="req-panel-auth" role="tabpanel" aria-labelledby="req-tab-auth" className="space-y-4 max-w-xl">
                        <div className="space-y-1">
                            <span className="text-xs font-medium text-slate-700 block">Auth Type</span>
                            <CustomSelect
                                searchable={false}
                                ariaLabel="Auth Type"
                                value={auth.type || 'inherit'}
                                disabled={!canEdit}
                                onChange={(val) => {
                                    setAuth({ type: val });
                                    markDirty();
                                }}
                                options={[
                                    { label: 'Inherit auth from folder / collection', value: 'inherit' },
                                    { label: 'No Auth', value: 'none' },
                                    { label: 'Bearer Token', value: 'bearer' },
                                    { label: 'Basic Auth', value: 'basic' },
                                    { label: 'API Key', value: 'api-key' },
                                    { label: 'OAuth 2.0 (Access Token)', value: 'oauth2' },
                                ]}
                            />
                        </div>

                        {auth.type === 'bearer' && renderAuthSecretInput('token', 'Token', 'Bearer token or {{authToken}}')}
                        {auth.type === 'oauth2' && renderAuthSecretInput('accessToken', 'Access Token', 'OAuth2 access token or {{accessToken}}')}
                        {auth.type === 'basic' && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <label className="block space-y-1">
                                    <span className="text-xs font-medium text-slate-700">Username</span>
                                    <input
                                        value={typeof auth.username === 'string' ? auth.username : ''}
                                        disabled={!canEdit}
                                        onChange={(e) => {
                                            setAuth((prev) => ({ ...prev, username: e.target.value }));
                                            markDirty();
                                        }}
                                        className="ent-input w-full text-xs font-mono"
                                    />
                                </label>
                                {renderAuthSecretInput('password', 'Password', 'Password or {{password}}')}
                            </div>
                        )}
                        {(auth.type === 'api-key' || auth.type === 'apikey') && (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <label className="block space-y-1">
                                    <span className="text-xs font-medium text-slate-700">Key Name</span>
                                    <input
                                        value={typeof auth.key === 'string' ? auth.key : ''}
                                        disabled={!canEdit}
                                        placeholder="X-API-Key"
                                        onChange={(e) => {
                                            setAuth((prev) => ({ ...prev, key: e.target.value }));
                                            markDirty();
                                        }}
                                        className="ent-input w-full text-xs font-mono"
                                    />
                                </label>
                                <div className="sm:col-span-1">
                                    {renderAuthSecretInput('value', 'Value', 'Key value or {{apiKey}}')}
                                </div>
                                <div className="space-y-1">
                                    <span className="text-xs font-medium text-slate-700 block">Add to</span>
                                    <CustomSelect
                                        searchable={false}
                                        ariaLabel="Add API key to"
                                        value={auth.in === 'query' ? 'query' : 'header'}
                                        disabled={!canEdit}
                                        onChange={(val) => {
                                            setAuth((prev) => ({ ...prev, in: val }));
                                            markDirty();
                                        }}
                                        options={[
                                            { label: 'Header', value: 'header' },
                                            { label: 'Query Params', value: 'query' },
                                        ]}
                                    />
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {activeTab === 'docs' && (
                    <div id="req-panel-docs" role="tabpanel" aria-labelledby="req-tab-docs">
                        <MarkdownDocPanel
                            title="Request Documentation"
                            markdown={detail?.documentation ?? ''}
                            canEdit={canEdit}
                            onSave={async (next) => {
                                await onSave({ documentation: next, expectedVersion: detail?.version });
                            }}
                        />
                    </div>
                )}

                {activeTab === 'examples' && (
                    <div id="req-panel-examples" role="tabpanel" aria-labelledby="req-tab-examples" className="space-y-3">
                        {examples.length === 0 ? (
                            <p className="text-xs text-slate-500 py-4 text-center">
                                No saved examples yet. Run a request and click <strong>Save Example</strong> in the response panel.
                            </p>
                        ) : (
                            examples.map((ex) => (
                                <div key={ex.id} className="rounded-lg border border-slate-200 p-3 space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2 text-xs">
                                            <span className="font-semibold text-slate-900">{ex.name}</span>
                                            {ex.status !== null && (
                                                <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px]">{ex.status}</span>
                                            )}
                                        </div>
                                        {canEdit && onRemoveExample && (
                                            <button
                                                type="button"
                                                onClick={() => onRemoveExample(ex.id)}
                                                aria-label={`Remove example ${ex.name}`}
                                                className="text-slate-400 hover:text-rose-600"
                                            >
                                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                            </button>
                                        )}
                                    </div>
                                    {ex.body && (
                                        <pre className="max-h-48 overflow-auto rounded bg-slate-900 p-2.5 font-mono text-[11px] text-slate-100">
                                            {ex.body}
                                        </pre>
                                    )}
                                </div>
                            ))
                        )}
                    </div>
                )}

                {activeTab === 'settings' && (
                    <div id="req-panel-settings" role="tabpanel" aria-labelledby="req-tab-settings" className="space-y-4 max-w-md text-xs">
                        <label className="block space-y-1">
                            <span className="font-medium text-slate-700">Request Timeout (ms)</span>
                            <input
                                type="number"
                                min={1000}
                                max={60000}
                                step={1000}
                                value={timeoutMs}
                                onChange={(e) => setTimeoutMs(Math.min(60000, Math.max(1000, Number(e.target.value) || 30000)))}
                                className="ent-input w-44 text-xs font-mono"
                            />
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={followRedirects}
                                onChange={(e) => setFollowRedirects(e.target.checked)}
                                className="h-4 w-4 rounded border-slate-300 text-[#111827] focus:ring-slate-900/20"
                            />
                            <span className="text-slate-700">
                                Follow HTTP redirects (max 5; each redirect URL is re-validated against SSRF rules)
                            </span>
                        </label>
                    </div>
                )}
            </div>
        </section>
    );
}
