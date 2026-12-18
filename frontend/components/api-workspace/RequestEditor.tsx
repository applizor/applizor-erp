'use client';

/**
 * Request editor: method + URL + Send, and Params / Headers / Body / Auth /
 * Docs tabs. Loads the request detail from `GET /api-workspace/requests/:id`
 * (Phase A5) and saves with a partial `PUT`.
 *
 * Auth values arrive masked from the server (`************`). Masked secrets
 * are never saved back: if auth settings changed while a secret field is still
 * masked, the save is blocked until the secret is re-entered (or auth is set
 * to "No auth"). Untouched sections are not sent at all.
 *
 * Send is gated by execute-level access (`access >= execute`); the server
 * enforces the same rule, this is only the UI affordance.
 */
import { useEffect, useState, type KeyboardEvent } from 'react';
import {
    AlertTriangle, Lock, Save, Send, RefreshCw, Share2, Trash2,
} from 'lucide-react';
import { Select } from '@/components/ui/Select';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useToast } from '@/hooks/useToast';
import {
    apiErrorMessage, apiWorkspaceApi, fromKeyValueRows, hasApiAccess, isMaskedSecret, toKeyValueRows,
    type ApiAccessLevel, type ApiRequestDetail, type ApiRequestInput, type ApiRequestSummary,
} from '@/lib/api/api-workspace';
import { KeyValueEditor, newKeyValueRow, type KeyValueRow } from './KeyValueEditor';
import { MarkdownDocPanel } from './MarkdownView';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

const AUTH_TYPES = [
    { value: 'none', label: 'No auth' },
    { value: 'bearer', label: 'Bearer token' },
    { value: 'basic', label: 'Basic auth' },
    { value: 'api-key', label: 'API key' },
];

type EditorTab = 'params' | 'headers' | 'body' | 'auth' | 'docs';

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const bodyToText = (body: unknown): string => {
    if (body == null) return '';
    if (typeof body === 'string') return body;
    try {
        return JSON.stringify(body, null, 2);
    } catch {
        return '';
    }
};

const validateBodyJson = (text: string): string | null => {
    if (!text.trim()) return null;
    try {
        const parsed = JSON.parse(text);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            return 'Body must be a JSON object';
        }
        return null;
    } catch {
        return 'Invalid JSON';
    }
};

const countActive = (rows: KeyValueRow[]): number =>
    rows.filter((row) => row.enabled && row.key.trim()).length;

export interface RequestEditorProps {
    requestId: string;
    summary: ApiRequestSummary;
    detail: ApiRequestDetail | null;
    loading: boolean;
    error: string | null;
    onRetry: () => void;
    /** Resolved access for this request (tree level, detail fallback). */
    access: ApiAccessLevel | null;
    /** Fired after a successful save so the page can refresh tree + detail. */
    onSaved: () => void;
    onExecute: () => void;
    executing: boolean;
    /** Portal surface: fields stay disabled even with edit-level grants. */
    readOnly?: boolean;
    /**
     * Persists request changes. Defaults to the staff workspace route; the
     * portal page passes its project-scoped wrapper instead.
     */
    updateRequest?: (requestId: string, input: ApiRequestInput) => Promise<unknown>;
    /** Share action for the owning collection (manage-level only). */
    onShare?: () => void;
    /** Why sharing is unavailable (renders the button disabled with a lock). */
    shareDisabledReason?: string;
    /** Delete action (manage-level only; the page confirms first). */
    onDelete?: () => void;
    deleting?: boolean;
}

export function RequestEditor({
    requestId, summary, detail, loading, error, onRetry, access, onSaved, onExecute, executing,
    readOnly = false, updateRequest, onShare, shareDisabledReason, onDelete, deleting = false,
}: RequestEditorProps) {
    const toast = useToast();
    const canEdit = !readOnly && hasApiAccess(access, 'edit');
    const canExecute = hasApiAccess(access, 'execute');
    const persistRequest = updateRequest ?? apiWorkspaceApi.updateRequest;

    const [name, setName] = useState(summary.name);
    const [method, setMethod] = useState(summary.method || 'GET');
    const [url, setUrl] = useState('');
    const [paramRows, setParamRows] = useState<KeyValueRow[]>([]);
    const [headerRows, setHeaderRows] = useState<KeyValueRow[]>([]);
    const [bodyText, setBodyText] = useState('');
    const [bodyError, setBodyError] = useState<string | null>(null);
    const [nameError, setNameError] = useState<string | null>(null);

    const [authType, setAuthType] = useState('none');
    const [authToken, setAuthToken] = useState('');
    const [authUsername, setAuthUsername] = useState('');
    const [authPassword, setAuthPassword] = useState('');
    const [authKeyName, setAuthKeyName] = useState('');
    const [authKeyValue, setAuthKeyValue] = useState('');
    const [authKeyIn, setAuthKeyIn] = useState<'header' | 'query'>('header');
    const [authDirty, setAuthDirty] = useState(false);
    const [authError, setAuthError] = useState<string | null>(null);

    const [docsMarkdown, setDocsMarkdown] = useState('');
    const [activeTab, setActiveTab] = useState<EditorTab>('params');
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    // Section-level dirty flags: untouched sections are not sent, so masked
    // server values (auth, sensitive headers) are never overwritten blindly.
    const [paramsDirty, setParamsDirty] = useState(false);
    const [headersDirty, setHeadersDirty] = useState(false);
    const [bodyDirty, setBodyDirty] = useState(false);

    const touch = () => {
        setDirty(true);
        setAuthError(null);
    };

    // ⌘/Ctrl+Enter sends the saved request; scoped to the editor so an open
    // dialog elsewhere on the page is not hijacked. The docs tab is excluded:
    // there the shortcut would be a surprising way to fire a request.
    const handleEditorKeyDown = (event: KeyboardEvent<HTMLElement>) => {
        if (activeTab === 'docs') return;
        if (!(event.metaKey || event.ctrlKey) || event.key !== 'Enter') return;
        event.preventDefault();
        if (canExecute && !executing) onExecute();
    };

    // Reset the draft whenever a fresh detail arrives (initial load / refetch).
    useEffect(() => {
        if (!detail) return;
        setName(detail.name ?? summary.name);
        setMethod(detail.method ?? summary.method ?? 'GET');
        setUrl(detail.url ?? '');
        setParamRows(toKeyValueRows(detail.queryParams).map((row) => newKeyValueRow(row)));
        setHeaderRows(toKeyValueRows(detail.headers).map((row) => newKeyValueRow(row)));
        setBodyText(bodyToText(detail.body));
        setBodyError(null);
        setNameError(null);
        setParamsDirty(false);
        setHeadersDirty(false);
        setBodyDirty(false);

        const auth = isRecord(detail.auth) ? detail.auth : {};
        setAuthType(typeof auth.type === 'string' && auth.type ? auth.type : 'none');
        setAuthToken(typeof auth.token === 'string' ? auth.token : '');
        setAuthUsername(typeof auth.username === 'string' ? auth.username : '');
        setAuthPassword(typeof auth.password === 'string' ? auth.password : '');
        setAuthKeyName(typeof auth.key === 'string' ? auth.key : '');
        setAuthKeyValue(typeof auth.value === 'string' ? auth.value : '');
        setAuthKeyIn(auth.in === 'query' ? 'query' : 'header');
        setAuthDirty(false);
        setAuthError(null);

        setDocsMarkdown(detail.documentation ?? '');
        setDirty(false);
    }, [detail, summary.name, summary.method]);

    /** Masked secret fields of the auth type currently being edited. */
    const maskedAuthFields = (): string[] => {
        const masked: string[] = [];
        if (authType === 'bearer' && isMaskedSecret(authToken)) masked.push('token');
        if (authType === 'basic' && isMaskedSecret(authPassword)) masked.push('password');
        if (authType === 'api-key' && isMaskedSecret(authKeyValue)) masked.push('key value');
        return masked;
    };

    const buildAuthPayload = (): Record<string, unknown> => {
        if (authType === 'none') return { type: 'none' };
        if (authType === 'bearer') return { type: 'bearer', token: authToken };
        if (authType === 'basic') return { type: 'basic', username: authUsername, password: authPassword };
        return { type: 'api-key', key: authKeyName, value: authKeyValue, in: authKeyIn };
    };

    const handleSave = async () => {
        if (!canEdit || !detail) return;
        const trimmedName = name.trim();
        if (!trimmedName) {
            setNameError('Name is required');
            return;
        }
        const bodyValidation = validateBodyJson(bodyText);
        if (bodyValidation) {
            setBodyError(bodyValidation);
            setActiveTab('body');
            return;
        }
        // Never persist the server mask sentinel: a changed auth section with an
        // untouched masked secret needs the real value re-entered first.
        if (authDirty) {
            const masked = maskedAuthFields();
            if (masked.length) {
                setAuthError(`Re-enter the secret to change auth settings (${masked.join(', ')} is masked).`);
                setActiveTab('auth');
                return;
            }
        }

        let parsedBody: Record<string, unknown> | null = null;
        if (bodyText.trim()) parsedBody = JSON.parse(bodyText) as Record<string, unknown>;

        const payload: ApiRequestInput = {
            name: trimmedName,
            method,
            url,
        };
        if (paramsDirty) payload.queryParams = fromKeyValueRows(paramRows);
        if (headersDirty) payload.headers = fromKeyValueRows(headerRows);
        if (bodyDirty) payload.body = parsedBody;
        if (authDirty) payload.auth = buildAuthPayload();

        setSaving(true);
        try {
            await persistRequest(requestId, payload);
            toast.success('Request saved');
            setDirty(false);
            setAuthDirty(false);
            setAuthError(null);
            setParamsDirty(false);
            setHeadersDirty(false);
            setBodyDirty(false);
            onSaved();
        } catch (saveError) {
            toast.error(apiErrorMessage(saveError, 'Failed to save request'));
        } finally {
            setSaving(false);
        }
    };

    const handleSaveDocs = async (next: string) => {
        await persistRequest(requestId, { documentation: next });
        setDocsMarkdown(next);
        toast.success('Documentation saved');
        onSaved();
    };

    const tabs: Array<{ id: EditorTab; label: string; count?: number }> = [
        { id: 'params', label: 'Params', count: countActive(paramRows) },
        { id: 'headers', label: 'Headers', count: countActive(headerRows) },
        { id: 'body', label: 'Body' },
        { id: 'auth', label: 'Auth' },
        { id: 'docs', label: 'Docs' },
    ];

    const canEditNow = canEdit && Boolean(detail);
    const saveTitle = !canEdit
        ? 'You need edit access to change this request'
        : !detail
        ? 'Request detail is not loaded yet'
        : 'Save request';

    return (
        <section
            className="ent-card p-4 md:p-5"
            aria-label={`Request editor: ${summary.name}`}
            onKeyDown={handleEditorKeyDown}
        >
            {/* Name + Save */}
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                    <label htmlFor="api-request-name" className="sr-only">
                        Request name
                    </label>
                    <input
                        id="api-request-name"
                        type="text"
                        value={name}
                        disabled={!canEditNow}
                        onChange={(event) => {
                            setName(event.target.value);
                            setNameError(null);
                            touch();
                        }}
                        aria-invalid={nameError ? true : undefined}
                        aria-describedby={nameError ? 'api-request-name-error' : undefined}
                        className="ent-input h-9 w-full max-w-md text-sm font-bold disabled:cursor-not-allowed disabled:opacity-60"
                    />
                    {nameError && (
                        <p id="api-request-name-error" className="mt-1 text-xs font-medium text-rose-600" role="alert">
                            {nameError}
                        </p>
                    )}
                </div>
                <div className="flex items-center gap-2">
                    {dirty && (
                        <span className="inline-flex items-center gap-1" title="Unsaved changes">
                            <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden="true" />
                            <span className="sr-only">Unsaved changes</span>
                        </span>
                    )}
                    {onShare && (
                        <button
                            type="button"
                            onClick={onShare}
                            disabled={Boolean(shareDisabledReason)}
                            title={shareDisabledReason ?? 'Share the collection that owns this request'}
                            aria-disabled={Boolean(shareDisabledReason)}
                            className="ent-button-secondary inline-flex items-center gap-1.5 !px-3 !py-1.5 text-[10px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {shareDisabledReason ? <Lock size={12} aria-hidden="true" /> : <Share2 size={12} aria-hidden="true" />}
                            Share
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={!canEditNow || saving}
                        title={saveTitle}
                        className="ent-button-primary inline-flex items-center gap-1.5 !px-3 !py-1.5 text-[10px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {saving ? <LoadingSpinner size="sm" /> : <Save size={12} aria-hidden="true" />}
                        Save
                    </button>
                    {onDelete && (
                        <button
                            type="button"
                            onClick={onDelete}
                            disabled={deleting}
                            title="Delete this request"
                            aria-label="Delete this request"
                            className="ent-button-danger inline-flex items-center gap-1.5 !px-3 !py-1.5 text-[10px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {deleting ? <LoadingSpinner size="sm" /> : <Trash2 size={12} aria-hidden="true" />}
                            Delete
                        </button>
                    )}
                </div>
            </div>

            {/* Method + URL + Send */}
            <div className="flex flex-wrap items-center gap-2 md:flex-nowrap">
                <div className="w-28 shrink-0">
                    <label htmlFor="api-request-method" className="sr-only">
                        HTTP method
                    </label>
                    <Select
                        id="api-request-method"
                        value={method}
                        onChange={(event) => {
                            setMethod(event.target.value);
                            touch();
                        }}
                        disabled={!canEditNow}
                        className="h-10 font-mono text-xs font-bold disabled:cursor-not-allowed disabled:opacity-60"
                    >
                        {METHODS.map((candidate) => (
                            <option key={candidate} value={candidate}>
                                {candidate}
                            </option>
                        ))}
                    </Select>
                </div>
                <div className="min-w-0 flex-1">
                    <label htmlFor="api-request-url" className="sr-only">
                        Request URL
                    </label>
                    <input
                        id="api-request-url"
                        type="text"
                        value={url}
                        disabled={!canEditNow}
                        onChange={(event) => {
                            setUrl(event.target.value);
                            touch();
                        }}
                        placeholder="{{baseUrl}}/v1/resource or https://api.example.com/v1/resource"
                        className="ent-input h-10 w-full font-mono text-xs disabled:cursor-not-allowed disabled:opacity-60"
                    />
                </div>
                <button
                    type="button"
                    onClick={onExecute}
                    disabled={executing || !canExecute}
                    title={
                        !canExecute
                            ? 'You need run (execute) access to send this request'
                            : 'Send the saved request through the server-side execution engine (⌘/Ctrl+Enter)'
                    }
                    className="ent-button-primary inline-flex h-10 shrink-0 items-center gap-1.5 !px-4 text-[10px] uppercase tracking-wider disabled:cursor-not-allowed disabled:opacity-60"
                >
                    {executing ? <LoadingSpinner size="sm" /> : <Send size={13} aria-hidden="true" />}
                    Send
                </button>
            </div>

            <p className="mt-2 flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-slate-400">
                <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[9px]">⌘/Ctrl</kbd>
                <span aria-hidden="true">+</span>
                <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[9px]">Enter</kbd>
                <span>to send</span>
            </p>

            {!canExecute && (
                <p className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <Lock size={11} aria-hidden="true" /> Send needs run (execute) access.
                </p>
            )}

            {dirty && (
                <p className="mt-2 text-[10px] font-bold uppercase tracking-wider text-amber-600">
                    Send runs the saved request — save first to include your edits.
                </p>
            )}

            {/* Detail loading / error states */}
            {loading && (
                <div className="mt-4 flex items-center gap-2 rounded-md border border-slate-100 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-500" role="status">
                    <LoadingSpinner size="sm" /> Loading request configuration…
                </div>
            )}

            {!loading && error && (
                <div className="mt-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-2" role="alert">
                    <p className="flex items-center gap-1.5 text-xs font-bold text-rose-700">
                        <AlertTriangle size={13} aria-hidden="true" /> Could not load request configuration
                    </p>
                    <p className="mt-0.5 text-xs text-rose-600">{error}</p>
                    <button
                        type="button"
                        onClick={onRetry}
                        className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-rose-700 hover:text-rose-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                    >
                        <RefreshCw size={11} aria-hidden="true" /> Retry
                    </button>
                </div>
            )}

            {!canEdit && (
                <p className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <Lock size={11} aria-hidden="true" /> View-only access
                </p>
            )}

            {/* Tabs */}
            <div
                role="tablist"
                aria-label="Request configuration"
                className="mt-4 flex flex-wrap items-center gap-1 border-b border-slate-100 pb-1"
            >
                {tabs.map((tab) => {
                    const selected = activeTab === tab.id;
                    return (
                        <button
                            key={tab.id}
                            id={`api-request-tab-${tab.id}`}
                            type="button"
                            role="tab"
                            aria-selected={selected}
                            aria-controls="api-request-panel"
                            onClick={() => setActiveTab(tab.id)}
                            className={`inline-flex items-center gap-1.5 rounded-t-md px-3 py-2 text-[10px] font-black uppercase tracking-widest transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                                selected
                                    ? 'bg-slate-900 text-white'
                                    : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'
                            }`}
                        >
                            {tab.label}
                            {typeof tab.count === 'number' && tab.count > 0 && (
                                <span
                                    className={`rounded-full px-1.5 text-[9px] ${
                                        selected ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                                    }`}
                                >
                                    {tab.count}
                                </span>
                            )}
                        </button>
                    );
                })}
            </div>

            <div
                id="api-request-panel"
                role="tabpanel"
                aria-labelledby={`api-request-tab-${activeTab}`}
                className="pt-4"
            >
                {activeTab === 'params' && (
                    <KeyValueEditor
                        label="Query params"
                        rows={paramRows}
                        onChange={(rows) => {
                            setParamRows(rows);
                            setParamsDirty(true);
                            touch();
                        }}
                        disabled={!canEditNow}
                        keyPlaceholder="param"
                        valuePlaceholder="value"
                    />
                )}

                {activeTab === 'headers' && (
                    <KeyValueEditor
                        label="Headers"
                        rows={headerRows}
                        onChange={(rows) => {
                            setHeaderRows(rows);
                            setHeadersDirty(true);
                            touch();
                        }}
                        disabled={!canEditNow}
                        keyPlaceholder="Header-Name"
                        valuePlaceholder="value"
                    />
                )}

                {activeTab === 'body' && (
                    <div>
                        <label
                            htmlFor="api-request-body"
                            className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500"
                        >
                            Request body (JSON object)
                        </label>
                        <textarea
                            id="api-request-body"
                            value={bodyText}
                            disabled={!canEditNow}
                            onChange={(event) => {
                                setBodyText(event.target.value);
                                setBodyError(validateBodyJson(event.target.value));
                                setBodyDirty(true);
                                touch();
                            }}
                            spellCheck={false}
                            placeholder={'{\n  "key": "value"\n}'}
                            aria-invalid={bodyError ? true : undefined}
                            aria-describedby={bodyError ? 'api-request-body-error' : 'api-request-body-help'}
                            className="ent-textarea min-h-[220px] w-full font-mono text-xs disabled:cursor-not-allowed disabled:opacity-60"
                        />
                        {bodyError ? (
                            <p id="api-request-body-error" className="mt-1 text-xs font-medium text-rose-600" role="alert">
                                {bodyError}
                            </p>
                        ) : (
                            <p id="api-request-body-help" className="mt-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                Pretty JSON · stored as the request body object
                            </p>
                        )}
                    </div>
                )}

                {activeTab === 'auth' && (
                    <div className="max-w-lg space-y-3">
                        <div>
                            <label htmlFor="api-request-auth-type" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                                Auth type
                            </label>
                            <Select
                                id="api-request-auth-type"
                                value={authType}
                                disabled={!canEditNow}
                                onChange={(event) => {
                                    setAuthType(event.target.value);
                                    setAuthDirty(true);
                                    touch();
                                }}
                                className="disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                {AUTH_TYPES.map((type) => (
                                    <option key={type.value} value={type.value}>
                                        {type.label}
                                    </option>
                                ))}
                            </Select>
                        </div>

                        {authType === 'bearer' && (
                            <AuthField
                                id="api-request-auth-token"
                                label="Token"
                                type="password"
                                value={authToken}
                                masked={isMaskedSecret(authToken)}
                                disabled={!canEditNow}
                                onChange={(value) => {
                                    setAuthToken(value);
                                    setAuthDirty(true);
                                    touch();
                                }}
                            />
                        )}

                        {authType === 'basic' && (
                            <>
                                <AuthField
                                    id="api-request-auth-username"
                                    label="Username"
                                    value={authUsername}
                                    disabled={!canEditNow}
                                    onChange={(value) => {
                                        setAuthUsername(value);
                                        setAuthDirty(true);
                                        touch();
                                    }}
                                />
                                <AuthField
                                    id="api-request-auth-password"
                                    label="Password"
                                    type="password"
                                    value={authPassword}
                                    masked={isMaskedSecret(authPassword)}
                                    disabled={!canEditNow}
                                    onChange={(value) => {
                                        setAuthPassword(value);
                                        setAuthDirty(true);
                                        touch();
                                    }}
                                />
                            </>
                        )}

                        {authType === 'api-key' && (
                            <>
                                <AuthField
                                    id="api-request-auth-key-name"
                                    label="Key name"
                                    value={authKeyName}
                                    disabled={!canEditNow}
                                    onChange={(value) => {
                                        setAuthKeyName(value);
                                        setAuthDirty(true);
                                        touch();
                                    }}
                                />
                                <AuthField
                                    id="api-request-auth-key-value"
                                    label="Key value"
                                    type="password"
                                    value={authKeyValue}
                                    masked={isMaskedSecret(authKeyValue)}
                                    disabled={!canEditNow}
                                    onChange={(value) => {
                                        setAuthKeyValue(value);
                                        setAuthDirty(true);
                                        touch();
                                    }}
                                />
                                <div>
                                    <label htmlFor="api-request-auth-key-in" className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">
                                        Add to
                                    </label>
                                    <Select
                                        id="api-request-auth-key-in"
                                        value={authKeyIn}
                                        disabled={!canEditNow}
                                        onChange={(event) => {
                                            setAuthKeyIn(event.target.value === 'query' ? 'query' : 'header');
                                            setAuthDirty(true);
                                            touch();
                                        }}
                                        className="disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                        <option value="header">Header</option>
                                        <option value="query">Query param</option>
                                    </Select>
                                </div>
                            </>
                        )}

                        {authError && (
                            <p className="text-xs font-medium text-rose-600" role="alert">{authError}</p>
                        )}
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Secrets are masked by the server · re-enter a masked secret to change auth settings
                        </p>
                    </div>
                )}

                {activeTab === 'docs' && (
                    <MarkdownDocPanel
                        title="Request documentation"
                        markdown={docsMarkdown}
                        canEdit={canEdit}
                        onSave={handleSaveDocs}
                        emptyLabel="No documentation for this request yet."
                        className="!border-0 !p-0 !shadow-none"
                    />
                )}
            </div>
        </section>
    );
}

function AuthField({
    id, label, value, onChange, disabled, type = 'text', masked = false,
}: {
    id: string;
    label: string;
    value: string;
    onChange: (value: string) => void;
    disabled?: boolean;
    type?: 'text' | 'password';
    masked?: boolean;
}) {
    return (
        <div>
            <label htmlFor={id} className="mb-1 flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-slate-500">
                {label}
                {masked && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[8px] text-slate-500">
                        <Lock size={8} aria-hidden="true" /> masked
                    </span>
                )}
            </label>
            <input
                id={id}
                type={type}
                value={value}
                disabled={disabled}
                autoComplete="off"
                onChange={(event) => onChange(event.target.value)}
                className="ent-input h-9 w-full font-mono text-xs disabled:cursor-not-allowed disabled:opacity-60"
            />
        </div>
    );
}
