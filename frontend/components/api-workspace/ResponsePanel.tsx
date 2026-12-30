'use client';

/**
 * Enterprise Response Panel:
 * - Syntax-highlighted Pretty JSON + Interactive Tree with 1-click "Set Env" extractor!
 * - Multi-variable Save-to-Environment modal (+ 1-click "Save & Add Auto-Script")!
 * - Postman Script `Tests` & `Console` tabs + Env-Mutation confirmation banner!
 * - Actionable SSRF / Localhost error card with 1-click "Run via Browser Direct" fallback!
 * - `truncated` 2MB warning banner + headers/cookies inspection + Copy & Download!
 */

import React, { useDeferredValue, useMemo, useState } from 'react';
import {
    AlertTriangle,
    BookmarkPlus,
    Check,
    CheckCircle2,
    Code2,
    Copy,
    Download,
    FlaskConical,
    Globe,
    Laptop,
    Palette,
    Plus,
    Search,
    Server,
    Terminal,
    Trash2,
    Variable,
    WrapText,
    XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import {
    MobileCard,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
} from '@/components/ui/MobileCardList';
import { useToast } from '@/hooks/useToast';
import {
    environmentVariables,
    type ApiEnvironmentRecord,
    type ApiExecutionResult,
} from '@/lib/api/api-workspace';
import {
    buildAutoExtractScript,
    DEFAULT_RESPONSE_BG,
    flattenJsonFields,
    getCodeSurfacePalette,
    getJsonValueAtPath,
    InteractiveJsonTree,
    PrettyJsonCode,
    RESPONSE_BG_PRESETS,
    useResponseSurfaceBg,
} from './ResponseJsonView';

export interface EnvExtractMappingRow {
    id: string;
    jsonPath: string;
    prefix: string;
    varKey: string;
    secret: boolean;
}

export interface ResponsePanelProps {
    result: ApiExecutionResult | null;
    executing: boolean;
    error: string | null;
    errorCode?: string | null;
    errorSuggestion?: string | null;
    downloadName?: string;
    activeEnv?: ApiEnvironmentRecord | null;
    environments?: ApiEnvironmentRecord[];
    canSaveToEnv?: (env: ApiEnvironmentRecord) => boolean;
    canEditRequest?: boolean;
    onSaveEnvVariables?: (
        envId: string,
        entries: Array<{ key: string; value: string; secret?: boolean }>
    ) => Promise<void>;
    onSaveLocalVariables?: (
        envId: string,
        entries: Array<{ key: string; value: string; secret?: boolean }>
    ) => Promise<void> | void;
    onAppendPostScript?: (code: string) => void;
    onRetryBrowserDirect?: () => void;
    onSaveExample?: (result: ApiExecutionResult) => void;
}

function statusBadgeClass(status: number | null): string {
    if (status === null) return 'bg-rose-50 text-rose-700 border-rose-200';
    if (status >= 200 && status < 300) return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (status >= 300 && status < 400) return 'bg-blue-50 text-blue-700 border-blue-200';
    if (status >= 400 && status < 500) return 'bg-amber-50 text-amber-800 border-amber-200';
    return 'bg-rose-50 text-rose-700 border-rose-200';
}

function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatBody(
    body: unknown,
    isBinary?: boolean
): { text: string; isJson: boolean; parsedJson: unknown } {
    if (isBinary) return { text: typeof body === 'string' ? body : '', isJson: false, parsedJson: undefined };
    if (body === null || body === undefined) return { text: '', isJson: false, parsedJson: undefined };
    if (typeof body === 'object') {
        try {
            return { text: JSON.stringify(body, null, 2), isJson: true, parsedJson: body };
        } catch {
            return { text: String(body), isJson: false, parsedJson: undefined };
        }
    }
    const str = String(body);
    try {
        const parsed = JSON.parse(str);
        return { text: JSON.stringify(parsed, null, 2), isJson: true, parsedJson: parsed };
    } catch {
        return { text: str, isJson: false, parsedJson: undefined };
    }
}

const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
let rowSeq = 0;
const makeExtractRow = (partial?: Partial<EnvExtractMappingRow>): EnvExtractMappingRow => {
    rowSeq += 1;
    return {
        id: `ext-${rowSeq}`,
        jsonPath: partial?.jsonPath ?? '',
        prefix: partial?.prefix ?? '',
        varKey: partial?.varKey ?? '',
        secret: partial?.secret ?? false,
    };
};

export const ResponsePanel = React.memo(function ResponsePanel({
    result,
    executing,
    error,
    errorCode,
    errorSuggestion,
    downloadName = 'response',
    activeEnv = null,
    environments = [],
    canSaveToEnv,
    canEditRequest = false,
    onSaveEnvVariables,
    onSaveLocalVariables,
    onAppendPostScript,
    onRetryBrowserDirect,
    onSaveExample,
}: ResponsePanelProps) {
    const toast = useToast();
    const [tab, setTab] = useState<'body' | 'headers' | 'cookies' | 'tests' | 'console'>('body');
    const [bodyMode, setBodyMode] = useState<'pretty' | 'tree' | 'raw' | 'preview'>('pretty');
    const [wrapLines, setWrapLines] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');
    const [copied, setCopied] = useState(false);
    const [surfaceBg, setSurfaceBg] = useResponseSurfaceBg();
    const [bgPickerOpen, setBgPickerOpen] = useState(false);
    const surfacePalette = useMemo(() => getCodeSurfacePalette(surfaceBg), [surfaceBg]);

    // Save-to-Env modal state
    const [extractOpen, setExtractOpen] = useState(false);
    const [targetEnvId, setTargetEnvId] = useState('');
    const [saveDestination, setSaveDestination] = useState<'local' | 'remote'>('local');
    const [extractRows, setExtractRows] = useState<EnvExtractMappingRow[]>([]);
    const [savingVars, setSavingVars] = useState(false);

    const effectiveError = error || result?.error || null;
    const effectiveCode = errorCode || result?.errorCode || null;
    const effectiveSuggestion = errorSuggestion || result?.suggestion || null;

    const headerRows = useMemo(() => {
        const h = result?.headers;
        if (!h || typeof h !== 'object' || Array.isArray(h)) return [] as Array<[string, string]>;
        return Object.entries(h as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]);
    }, [result]);

    const contentType = useMemo(() => {
        if (result?.contentType) return result.contentType.toLowerCase();
        const found = headerRows.find(([k]) => k.toLowerCase() === 'content-type');
        return (found?.[1] ?? '').toLowerCase();
    }, [result, headerRows]);

    const formatted = useMemo(
        () => formatBody(result?.body, result?.isBinary),
        [result?.body, result?.isBinary]
    );

    const rawText = useMemo(() => {
        if (result?.body === null || result?.body === undefined) return '';
        return typeof result.body === 'string' ? result.body : JSON.stringify(result.body);
    }, [result?.body]);

    const deferredSearch = useDeferredValue(searchQuery);
    const displayBody = bodyMode === 'raw' ? rawText : formatted.text;
    const filteredLines = useMemo(() => {
        if (!deferredSearch.trim() || result?.isBinary) return null;
        const q = deferredSearch.toLowerCase();
        return displayBody.split('\n').filter((line) => line.toLowerCase().includes(q));
    }, [displayBody, deferredSearch, result?.isBinary]);

    const flattenedFields = useMemo(
        () => (extractOpen && formatted.isJson ? flattenJsonFields(formatted.parsedJson) : []),
        [extractOpen, formatted.isJson, formatted.parsedJson]
    );

    const canWriteRemoteForEnv = (env: ApiEnvironmentRecord | null) =>
        Boolean(env && onSaveEnvVariables && (!canSaveToEnv || canSaveToEnv(env)));

    const selectableEnvs = useMemo(() => {
        if (onSaveLocalVariables) return environments;
        if (!canSaveToEnv) return environments;
        return environments.filter((env) => canSaveToEnv(env));
    }, [environments, canSaveToEnv, onSaveLocalVariables]);

    const targetEnvObj = useMemo(
        () => selectableEnvs.find((e) => e.id === targetEnvId) ?? selectableEnvs[0] ?? null,
        [selectableEnvs, targetEnvId]
    );

    const canTargetRemoteDb = canWriteRemoteForEnv(targetEnvObj);

    const existingEnvVars = useMemo(
        () => (targetEnvObj ? environmentVariables(targetEnvObj) : []),
        [targetEnvObj]
    );

    const existingVarKeys = useMemo(
        () => existingEnvVars.map((v) => v.key).filter(Boolean),
        [existingEnvVars]
    );

    const isImage = Boolean(result?.isBinary && contentType.startsWith('image/'));
    const isHtml = contentType.includes('text/html');
    const cookies = result?.cookies ?? [];
    const testResults = result?.testResults ?? [];
    const passedTests = testResults.filter((t) => t.passed).length;
    const scriptLogs = result?.scriptLogs ?? [];
    const envUpdates = result?.envUpdates ?? [];

    const openExtractDialog = (initialField?: { path: string; keyName: string; value: string }) => {
        const preferredEnv =
            (activeEnv && selectableEnvs.find((e) => e.id === activeEnv.id)) ?? selectableEnvs[0] ?? null;
        setTargetEnvId(preferredEnv?.id ?? '');
        const defaultDest: 'local' | 'remote' =
            preferredEnv?.scope === 'personal' && canWriteRemoteForEnv(preferredEnv)
                ? 'remote'
                : onSaveLocalVariables
                  ? 'local'
                  : 'remote';
        setSaveDestination(defaultDest);
        const preferredVars = preferredEnv ? environmentVariables(preferredEnv) : [];
        const isExistingSecret = (key: string) => Boolean(preferredVars.find((v) => v.key === key)?.secret);

        if (initialField) {
            const cleanVar = initialField.keyName.replace(/[^A-Za-z0-9_]/g, '_') || 'extractedVar';
            const needsBearer = cleanVar.toLowerCase() === 'token' && !initialField.value.startsWith('Bearer ');
            setExtractRows([
                makeExtractRow({
                    jsonPath: initialField.path,
                    prefix: needsBearer ? 'Bearer ' : '',
                    varKey: cleanVar,
                    secret: isExistingSecret(cleanVar),
                }),
            ]);
        } else {
            const suggested: EnvExtractMappingRow[] = [];
            const tokenCandidate = flattenedFields.find((f) => /^(token|accessToken|access_token|jwt)$/i.test(f.keyName));
            if (tokenCandidate) {
                suggested.push(
                    makeExtractRow({
                        jsonPath: tokenCandidate.path,
                        prefix: tokenCandidate.value.startsWith('Bearer ') ? '' : 'Bearer ',
                        varKey: 'token',
                        secret: isExistingSecret('token'),
                    })
                );
            } else if (flattenedFields[0]) {
                const firstKey = flattenedFields[0].keyName.replace(/[^A-Za-z0-9_]/g, '_') || 'value';
                suggested.push(
                    makeExtractRow({
                        jsonPath: flattenedFields[0].path,
                        prefix: '',
                        varKey: firstKey,
                        secret: isExistingSecret(firstKey),
                    })
                );
            } else {
                suggested.push(makeExtractRow());
            }
            setExtractRows(suggested);
        }
        setExtractOpen(true);
    };

    const resolveRowPreview = (row: EnvExtractMappingRow): { found: boolean; finalValue: string } => {
        if (!formatted.isJson || !row.jsonPath.trim()) return { found: false, finalValue: '' };
        const val = getJsonValueAtPath(formatted.parsedJson, row.jsonPath);
        if (val === undefined || val === null) return { found: false, finalValue: '' };
        const rawStr = typeof val === 'object' ? JSON.stringify(val) : String(val);
        return { found: true, finalValue: `${row.prefix}${rawStr}` };
    };

    const handleCommitExtract = async (alsoAppendScript: boolean) => {
        if (!targetEnvObj) {
            toast.error('Create or select an Environment first');
            return;
        }
        const effectiveDest: 'local' | 'remote' =
            saveDestination === 'remote' && canTargetRemoteDb ? 'remote' : 'local';
        if (effectiveDest === 'local' && !onSaveLocalVariables) {
            toast.error('Local variable save is unavailable');
            return;
        }
        if (effectiveDest === 'remote' && !onSaveEnvVariables) {
            toast.error('You do not have permission to write directly to this Environment DB');
            return;
        }
        const entries: Array<{ key: string; value: string; secret?: boolean }> = [];
        const scriptMappings: Array<{ jsonPath: string; prefix: string; varKey: string }> = [];

        for (const row of extractRows) {
            const varKey = row.varKey.trim();
            if (!varKey) continue;
            if (!ENV_KEY_PATTERN.test(varKey)) {
                toast.error(`Invalid variable key "${varKey}". Use letters, digits, and underscores.`);
                return;
            }
            const { found, finalValue } = resolveRowPreview(row);
            if (!found) {
                toast.error(`JSON path "${row.jsonPath}" did not resolve to a value in this response.`);
                return;
            }
            const prevSecret = Boolean(existingEnvVars.find((v) => v.key === varKey)?.secret);
            entries.push({ key: varKey, value: finalValue, secret: row.secret || prevSecret });
            scriptMappings.push({ jsonPath: row.jsonPath.trim(), prefix: row.prefix, varKey });
        }

        if (entries.length === 0) {
            toast.error('Add at least one valid field -> variable mapping');
            return;
        }

        setSavingVars(true);
        try {
            if (effectiveDest === 'local' && onSaveLocalVariables) {
                await onSaveLocalVariables(targetEnvObj.id, entries);
            } else if (onSaveEnvVariables) {
                await onSaveEnvVariables(targetEnvObj.id, entries);
            }
            const destLabel =
                effectiveDest === 'local'
                    ? `"${targetEnvObj.name}" (saved locally on your device)`
                    : `"${targetEnvObj.name}"`;
            if (alsoAppendScript && onAppendPostScript && canEditRequest) {
                onAppendPostScript(buildAutoExtractScript(scriptMappings));
                toast.success(
                    `Saved ${entries.length} variable(s) to ${destLabel} & added After-response script`
                );
            } else {
                toast.success(`Saved ${entries.length} variable(s) to ${destLabel}`);
            }
            setExtractOpen(false);
        } finally {
            setSavingVars(false);
        }
    };

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(displayBody);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
            toast.success('Response copied');
        } catch {
            toast.error('Clipboard copy failed');
        }
    };

    const handleDownload = () => {
        if (!result) return;
        let blob: Blob;
        let ext = formatted.isJson ? 'json' : isHtml ? 'html' : 'txt';
        if (result.isBinary && result.bodyEncoding === 'base64' && typeof result.body === 'string') {
            const binary = atob(result.body);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            blob = new Blob([bytes], { type: contentType || 'application/octet-stream' });
            ext = contentType.includes('png') ? 'png' : contentType.includes('jpeg') ? 'jpg' : contentType.includes('pdf') ? 'pdf' : 'bin';
        } else {
            blob = new Blob([displayBody], { type: contentType || 'text/plain;charset=utf-8' });
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${downloadName}.${ext}`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const isLocalhostBlocked =
        effectiveCode === 'SSRF_LOCALHOST_BLOCKED' || effectiveCode === 'SSRF_PRIVATE_BLOCKED';

    const tabOrder: Array<'body' | 'headers' | 'cookies' | 'tests' | 'console'> = [
        'body',
        'headers',
        'cookies',
        'tests',
        'console',
    ];

    const onTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
        if (e.key === 'ArrowRight') {
            e.preventDefault();
            setTab(tabOrder[(idx + 1) % tabOrder.length]);
        } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            setTab(tabOrder[(idx - 1 + tabOrder.length) % tabOrder.length]);
        }
    };

    if (executing) {
        return (
            <section className="ent-card p-6 flex items-center justify-center gap-3 text-xs text-slate-600" role="status">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#111827] border-t-transparent" aria-hidden="true" />
                Sending request &amp; running scripts…
            </section>
        );
    }

    if (!result && !effectiveError) {
        return (
            <section className="ent-card p-8 text-center text-xs text-slate-500">
                <Globe className="h-7 w-7 text-slate-300 mx-auto mb-2" aria-hidden="true" />
                Hit <strong>Send</strong> (<kbd className="rounded border border-slate-900/[0.08] bg-white px-1.5 py-0.5 font-mono text-[11px]">Ctrl/Cmd + Enter</kbd>) to inspect the live response here.
            </section>
        );
    }

    return (
        <section className="ent-card overflow-hidden" aria-label="Response">
            {/* Status Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/[0.06] px-4 py-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                    {result && (
                        <>
                            <span
                                className={`inline-flex items-center rounded-[6px] border px-2 py-0.5 font-mono font-semibold ${statusBadgeClass(
                                    result.status
                                )}`}
                            >
                                {result.status !== null ? `${result.status}${result.statusText ? ` ${result.statusText}` : ''}` : 'ERROR'}
                            </span>
                            <span className="font-mono text-slate-600">{result.durationMs} ms</span>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono text-slate-600">{formatBytes(result.size)}</span>
                            <span
                                className="inline-flex items-center gap-1 rounded-[6px] border border-slate-900/[0.08] bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600"
                                title="Execution mode used"
                            >
                                {result.executionMode === 'browser' ? (
                                    <><Laptop className="h-3 w-3 text-emerald-600" aria-hidden="true" /> Browser Direct</>
                                ) : (
                                    <><Server className="h-3 w-3 text-[#111827]" aria-hidden="true" /> Server Proxy</>
                                )}
                            </span>
                        </>
                    )}
                </div>

                {result && !effectiveError && (
                    <div className="flex flex-wrap items-center gap-1.5">
                        {formatted.isJson && (onSaveLocalVariables || onSaveEnvVariables) && (
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => openExtractDialog()}
                                title="Save JSON fields to your local device or Environment variables"
                            >
                                <Variable className="h-3.5 w-3.5 mr-1 text-emerald-600" aria-hidden="true" />
                                Save to Env
                            </Button>
                        )}
                        {onSaveExample && (
                            <Button type="button" variant="outline" size="sm" onClick={() => onSaveExample(result)}>
                                <BookmarkPlus className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                                Save Example
                            </Button>
                        )}
                        <Button type="button" variant="outline" size="sm" onClick={handleCopy} aria-label="Copy response">
                            {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                        </Button>
                        <Button type="button" variant="outline" size="sm" onClick={handleDownload} aria-label="Download response">
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                    </div>
                )}
            </div>

            {/* Truncated Banner */}
            {result?.truncated && (
                <div role="alert" className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
                    <span>Response exceeded the 2 MB display limit and was truncated. Download from the target directly for the full payload.</span>
                </div>
            )}

            {/* Script Env Update Confirmation Banner */}
            {envUpdates.length > 0 && (() => {
                const localKeys = envUpdates.filter((u) => u.target === 'local').map((u) => u.key);
                const dbKeys = envUpdates.filter((u) => u.target === 'environment' || u.target === 'collection').map((u) => u.key);
                const sessKeys = envUpdates.filter((u) => u.target === 'session').map((u) => u.key);
                return (
                    <div className="flex flex-wrap items-center gap-2 border-b border-emerald-200 bg-emerald-50/80 px-4 py-2 text-xs text-emerald-900">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                        <span>
                            {localKeys.length > 0 && (
                                <>
                                    Script updated <span className="font-mono font-semibold">{localKeys.join(', ')}</span> → saved locally on your device (other team members unaffected)
                                </>
                            )}
                            {dbKeys.length > 0 && (
                                <>
                                    {localKeys.length > 0 ? ' • ' : 'Script updated '}
                                    <span className="font-mono font-semibold">{dbKeys.join(', ')}</span> → saved to {activeEnv?.name || 'Personal environment'}
                                </>
                            )}
                            {sessKeys.length > 0 && (
                                <>
                                    {(localKeys.length > 0 || dbKeys.length > 0) ? ' • ' : 'Script updated '}
                                    <span className="font-mono font-semibold">{sessKeys.join(', ')}</span> (session only — select an environment to persist)
                                </>
                            )}
                        </span>
                    </div>
                );
            })()}

            {/* Script Error Banner (non-fatal to response inspection) */}
            {result?.scriptError && !effectiveError && (
                <div role="alert" className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
                    <span className="font-mono">Script error: {result.scriptError}</span>
                </div>
            )}

            {/* Error Card with Actionable Localhost 1-Click Switch */}
            {effectiveError && (
                <div role="alert" className="m-4 rounded-xl border border-rose-200 bg-rose-50/70 p-4 space-y-2.5">
                    <div className="flex items-start gap-2.5">
                        <AlertTriangle className="h-4 w-4 text-rose-600 mt-0.5 shrink-0" aria-hidden="true" />
                        <div className="min-w-0 space-y-1">
                            <p className="text-xs font-semibold text-rose-900">{effectiveError}</p>
                            {effectiveCode && (
                                <p className="text-[11px] font-mono text-rose-700">Code: {effectiveCode}</p>
                            )}
                            {effectiveSuggestion && (
                                <p className="text-xs text-slate-700">{effectiveSuggestion}</p>
                            )}
                        </div>
                    </div>
                    {isLocalhostBlocked && onRetryBrowserDirect && (
                        <div className="pt-1 flex flex-wrap items-center gap-2">
                            <Button type="button" size="sm" onClick={onRetryBrowserDirect}>
                                <Laptop className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                                Run via Browser Direct (Localhost)
                            </Button>
                            <span className="text-[11px] text-slate-600">
                                Calls your local backend straight from your browser — zero server SSRF risk.
                            </span>
                        </div>
                    )}
                </div>
            )}

            {/* Tabs */}
            {result && !effectiveError && (
                <>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2">
                        <div role="tablist" aria-label="Response sections" className="flex flex-wrap items-center gap-1">
                            {([
                                ['body', 'Body'],
                                ['headers', `Headers (${headerRows.length})`],
                                ['cookies', `Cookies (${cookies.length})`],
                                ['tests', `Tests (${testResults.length ? `${passedTests}/${testResults.length}` : '0'})`],
                                ['console', `Console (${scriptLogs.length})`],
                            ] as const).map(([key, label], idx) => (
                                <button
                                    key={key}
                                    id={`resp-tab-${key}`}
                                    type="button"
                                    role="tab"
                                    aria-selected={tab === key}
                                    aria-controls={`resp-panel-${key}`}
                                    tabIndex={tab === key ? 0 : -1}
                                    onKeyDown={(e) => onTabKeyDown(e, idx)}
                                    onClick={() => setTab(key)}
                                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                                        tab === key
                                            ? 'bg-[#111827] text-white'
                                            : 'text-slate-600 hover:bg-slate-100'
                                    }`}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>

                        {((tab === 'body' && !result.isBinary) || tab === 'console') && (
                            <div className="flex flex-wrap items-center gap-2">
                                {tab === 'body' && (
                                    <>
                                        <div className="relative">
                                            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" aria-hidden="true" />
                                            <input
                                                type="search"
                                                value={searchQuery}
                                                onChange={(e) => setSearchQuery(e.target.value)}
                                                placeholder="Filter lines..."
                                                aria-label="Filter response lines"
                                                className="ent-input h-8 pl-7 text-xs w-36"
                                            />
                                        </div>
                                        {bodyMode !== 'tree' && bodyMode !== 'preview' && (
                                            <Button
                                                type="button"
                                                variant={wrapLines ? 'secondary' : 'outline'}
                                                size="sm"
                                                onClick={() => setWrapLines((w) => !w)}
                                                title="Toggle line wrap"
                                                aria-label="Toggle line wrap"
                                            >
                                                <WrapText className="h-3.5 w-3.5" aria-hidden="true" />
                                            </Button>
                                        )}
                                    </>
                                )}
                                <div className="relative">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => setBgPickerOpen((o) => !o)}
                                        title="Change response background color"
                                        aria-label="Change response background color"
                                        className="gap-1.5"
                                    >
                                        <span
                                            className="h-3 w-3 rounded-full border border-slate-300 shrink-0"
                                            style={{ backgroundColor: surfaceBg }}
                                            aria-hidden="true"
                                        />
                                        <Palette className="h-3.5 w-3.5" aria-hidden="true" />
                                    </Button>
                                    {bgPickerOpen && (
                                        <>
                                            <div className="fixed inset-0 z-30" onClick={() => setBgPickerOpen(false)} />
                                            <div className="absolute right-0 top-9 z-40 w-56 rounded-xl border border-slate-200 bg-white p-3 shadow-lg text-xs space-y-2.5">
                                                <div className="flex items-center justify-between">
                                                    <span className="font-semibold text-slate-800">Viewer Background</span>
                                                    {surfaceBg !== DEFAULT_RESPONSE_BG && (
                                                        <button
                                                            type="button"
                                                            onClick={() => setSurfaceBg(DEFAULT_RESPONSE_BG)}
                                                            className="text-[11px] text-primary-600 hover:underline font-medium"
                                                        >
                                                            Reset White
                                                        </button>
                                                    )}
                                                </div>
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    {RESPONSE_BG_PRESETS.map((preset) => {
                                                        const active = surfaceBg.toLowerCase() === preset.hex.toLowerCase();
                                                        return (
                                                            <button
                                                                key={preset.hex}
                                                                type="button"
                                                                onClick={() => setSurfaceBg(preset.hex)}
                                                                title={preset.label}
                                                                aria-label={preset.label}
                                                                className={`h-6 w-6 rounded-full border transition-transform ${
                                                                    active
                                                                        ? 'ring-2 ring-[#111827] ring-offset-1 scale-105 border-slate-400'
                                                                        : 'border-slate-300 hover:scale-105'
                                                                }`}
                                                                style={{ backgroundColor: preset.hex }}
                                                            />
                                                        );
                                                    })}
                                                    <label
                                                        title="Pick custom color"
                                                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-1.5 py-0.5 cursor-pointer hover:bg-slate-50 text-[11px] text-slate-600"
                                                    >
                                                        <input
                                                            type="color"
                                                            value={surfaceBg}
                                                            onChange={(e) => setSurfaceBg(e.target.value)}
                                                            aria-label="Custom response background color"
                                                            className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
                                                        />
                                                        Custom
                                                    </label>
                                                </div>
                                                <p className="text-[10px] text-slate-500">
                                                    Syntax contrast adapts automatically for light &amp; dark colors.
                                                </p>
                                            </div>
                                        </>
                                    )}
                                </div>
                                {tab === 'body' && (
                                    <div className="inline-flex rounded-lg border border-slate-900/[0.08] bg-slate-100/80 p-0.5 text-xs">
                                        {([
                                            ['pretty', 'Pretty'],
                                            ...(formatted.isJson ? [['tree', 'Tree & Map']] : []),
                                            ['raw', 'Raw'],
                                            ...(isHtml ? [['preview', 'Preview']] : []),
                                        ] as Array<['pretty' | 'tree' | 'raw' | 'preview', string]>).map(([m, label]) => (
                                            <button
                                                key={m}
                                                type="button"
                                                onClick={() => setBodyMode(m)}
                                                className={`px-2.5 py-1 rounded-md transition-colors ${
                                                    bodyMode === m ? 'bg-[#111827] text-white font-medium shadow-sm' : 'text-slate-600 hover:text-slate-900'
                                                }`}
                                            >
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {tab === 'body' && (
                        <div id="resp-panel-body" role="tabpanel" aria-labelledby="resp-tab-body" className="p-4">
                            {isImage && typeof result.body === 'string' ? (
                                <div className="flex flex-col items-center gap-2">
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                        src={`data:${contentType};base64,${result.body}`}
                                        alt="API image response"
                                        className="max-h-96 rounded-lg border border-slate-200"
                                    />
                                </div>
                            ) : result.isBinary ? (
                                <div className="text-center py-6 text-xs text-slate-600 space-y-2">
                                    <p>Binary response ({contentType || 'application/octet-stream'}, {formatBytes(result.size)}).</p>
                                    <Button type="button" size="sm" variant="outline" onClick={handleDownload}>
                                        <Download className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                                        Download File
                                    </Button>
                                </div>
                            ) : bodyMode === 'preview' && isHtml ? (
                                <iframe
                                    title="HTML Response Preview"
                                    sandbox=""
                                    srcDoc={rawText}
                                    className="w-full h-80 rounded-lg border border-slate-200 bg-white"
                                />
                            ) : bodyMode === 'tree' && formatted.isJson && !filteredLines ? (
                                <InteractiveJsonTree
                                    data={formatted.parsedJson}
                                    surfaceBg={surfaceBg}
                                    onPickEnvField={(onSaveLocalVariables || onSaveEnvVariables) ? (f) => openExtractDialog(f) : undefined}
                                />
                            ) : (
                                <>
                                    {filteredLines && (
                                        <p className="text-[11px] text-slate-500 mb-2">
                                            Showing {filteredLines.length} matching line(s)
                                        </p>
                                    )}
                                    <PrettyJsonCode
                                        text={filteredLines ? filteredLines.join('\n') || '(no matching lines)' : displayBody}
                                        isJson={bodyMode === 'pretty' && formatted.isJson}
                                        wrapLines={wrapLines}
                                        surfaceBg={surfaceBg}
                                    />
                                </>
                            )}
                        </div>
                    )}

                    {tab === 'headers' && (
                        <div id="resp-panel-headers" role="tabpanel" aria-labelledby="resp-tab-headers">
                            {headerRows.length === 0 ? (
                                <p className="p-6 text-center text-xs text-slate-500">No response headers returned.</p>
                            ) : (
                                <>
                                    <div className="ent-table-container hidden md:block">
                                        <table className="ent-table w-full text-xs">
                                            <caption className="sr-only">Response headers</caption>
                                            <thead>
                                                <tr>
                                                    <th>Header</th>
                                                    <th>Value</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {headerRows.map(([k, v]) => (
                                                    <tr key={k}>
                                                        <td className="font-mono font-semibold text-slate-800 whitespace-nowrap">{k}</td>
                                                        <td className="font-mono text-slate-600 break-all">{v}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                    <MobileCardList label="Response headers">
                                        {headerRows.map(([k, v]) => (
                                            <MobileCard key={k}>
                                                <MobileCardHeader primary={<span className="font-mono">{k}</span>} />
                                                <MobileCardFields>
                                                    <MobileCardField label="Value" className="col-span-2" value={<span className="font-mono break-all whitespace-normal">{v}</span>} />
                                                </MobileCardFields>
                                            </MobileCard>
                                        ))}
                                    </MobileCardList>
                                </>
                            )}
                        </div>
                    )}

                    {tab === 'cookies' && (
                        <div id="resp-panel-cookies" role="tabpanel" aria-labelledby="resp-tab-cookies">
                            {cookies.length === 0 ? (
                                <p className="p-6 text-center text-xs text-slate-500">No Set-Cookie headers in this response.</p>
                            ) : (
                                <div className="ent-table-container">
                                    <table className="ent-table w-full text-xs">
                                        <caption className="sr-only">Response cookies</caption>
                                        <thead>
                                            <tr>
                                                <th>Name</th>
                                                <th>Value</th>
                                                <th>Attributes</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {cookies.map((c, idx) => (
                                                <tr key={`${c.name}-${idx}`}>
                                                    <td className="font-mono font-semibold text-slate-800">{c.name}</td>
                                                    <td className="font-mono text-slate-600 break-all">{c.value}</td>
                                                    <td className="font-mono text-slate-500">{Array.isArray(c.flags) ? c.flags.join('; ') : c.flags || '—'}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    )}

                    {tab === 'tests' && (
                        <div id="resp-panel-tests" role="tabpanel" aria-labelledby="resp-tab-tests" className="p-4 space-y-2">
                            {testResults.length === 0 ? (
                                <div className="py-6 text-center text-xs text-slate-500 space-y-1">
                                    <FlaskConical className="h-6 w-6 text-slate-300 mx-auto" aria-hidden="true" />
                                    <p>No <code className="font-mono">pm.test(...)</code> assertions ran for this response.</p>
                                </div>
                            ) : (
                                testResults.map((t, idx) => (
                                    <div
                                        key={`${t.name}-${idx}`}
                                        className={`rounded-lg border px-3 py-2.5 text-xs ${
                                            t.passed
                                                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                                                : 'border-rose-200 bg-rose-50/70 text-rose-950'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-2 min-w-0">
                                                {t.passed ? (
                                                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
                                                ) : (
                                                    <XCircle className="h-4 w-4 text-rose-600 shrink-0" aria-hidden="true" />
                                                )}
                                                <span className="font-semibold truncate">{t.name}</span>
                                                <span
                                                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                                        t.passed ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                                                    }`}
                                                >
                                                    {t.passed ? 'PASS' : 'FAIL'}
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-2 shrink-0 text-[11px] text-slate-500 font-mono">
                                                {t.source && <span>{t.source}</span>}
                                                {typeof t.durationMs === 'number' && <span>{t.durationMs} ms</span>}
                                            </div>
                                        </div>
                                        {t.error && (
                                            <p className="mt-1.5 pl-6 font-mono text-[11px] text-rose-800">{t.error}</p>
                                        )}
                                    </div>
                                ))
                            )}
                        </div>
                    )}

                    {tab === 'console' && (
                        <div id="resp-panel-console" role="tabpanel" aria-labelledby="resp-tab-console" className="p-4">
                            {scriptLogs.length === 0 ? (
                                <div className="py-6 text-center text-xs text-slate-500 space-y-1">
                                    <Terminal className="h-6 w-6 text-slate-300 mx-auto" aria-hidden="true" />
                                    <p>No script console output yet. Use <code className="font-mono">console.log(...)</code> inside your scripts.</p>
                                </div>
                            ) : (
                                <div
                                    data-surface={surfacePalette.isDark ? 'dark' : 'light'}
                                    className="api-code-surface max-h-[360px] overflow-auto rounded-lg border p-3 font-mono text-xs space-y-1.5"
                                    style={{
                                        backgroundColor: surfacePalette.bg,
                                        color: surfacePalette.text,
                                        borderColor: surfacePalette.border,
                                    }}
                                >
                                    {scriptLogs.map((entry, idx) => (
                                        <div
                                            key={idx}
                                            className={`flex items-start gap-2 border-b pb-1 last:border-0 ${
                                                surfacePalette.isDark ? 'border-slate-800/70' : 'border-slate-200/80'
                                            }`}
                                        >
                                            <span
                                                className="uppercase text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0"
                                                style={{
                                                    color:
                                                        entry.level === 'error'
                                                            ? surfacePalette.logError
                                                            : entry.level === 'warn'
                                                              ? surfacePalette.logWarn
                                                              : surfacePalette.logInfo,
                                                }}
                                            >
                                                {entry.level}
                                            </span>
                                            <span className="break-all whitespace-pre-wrap flex-1" style={{ color: surfacePalette.muted }}>
                                                {entry.message}
                                            </span>
                                            {entry.source && (
                                                <span className="text-[10px] shrink-0" style={{ color: surfacePalette.gutter }}>
                                                    {entry.source}
                                                </span>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </>
            )}

            {/* Save Multiple Response Fields to Environment Dialog */}
            <Dialog
                isOpen={extractOpen}
                onClose={() => setExtractOpen(false)}
                title="Save Response Values to Environment"
                subtitle="Extract one or multiple fields into Environment variables for subsequent API requests."
                maxWidth="xl"
            >
                <div className="space-y-4">
                    {selectableEnvs.length === 0 ? (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                            No Environment found. Open the <strong>Environments</strong> tab and create a Project or Personal environment first.
                        </div>
                    ) : (
                        <>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                                <label className="block space-y-1">
                                    <span className="ent-label">Target Environment</span>
                                    <CustomSelect
                                        searchable={false}
                                        value={targetEnvObj?.id ?? ''}
                                        onChange={(nextEnvId) => {
                                            setTargetEnvId(nextEnvId);
                                            const picked = selectableEnvs.find((e) => e.id === nextEnvId) ?? null;
                                            if (picked?.scope === 'personal' && canWriteRemoteForEnv(picked)) {
                                                setSaveDestination('remote');
                                            } else if (onSaveLocalVariables) {
                                                setSaveDestination('local');
                                            }
                                        }}
                                        ariaLabel="Target Environment"
                                        options={selectableEnvs.map((e) => ({
                                            label: e.scope === 'personal' ? `Personal: ${e.name}` : e.name,
                                            value: e.id,
                                        }))}
                                    />
                                </label>
                                <div className="flex justify-end">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() => setExtractRows((prev) => [...prev, makeExtractRow()])}
                                    >
                                        <Plus className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                                        Add Field
                                    </Button>
                                </div>
                            </div>

                            {onSaveLocalVariables && (
                                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-semibold text-slate-700">Save to:</span>
                                        <button
                                            type="button"
                                            onClick={() => setSaveDestination('local')}
                                            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium border ${
                                                saveDestination === 'local' || !canTargetRemoteDb
                                                    ? 'border-[#111827] bg-[#111827] text-white'
                                                    : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                                            }`}
                                        >
                                            <Laptop className="h-3 w-3" aria-hidden="true" />
                                            Local Device Only (Safe for Team)
                                        </button>
                                        {canTargetRemoteDb && (
                                            <button
                                                type="button"
                                                onClick={() => setSaveDestination('remote')}
                                                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium border ${
                                                    saveDestination === 'remote'
                                                        ? 'border-[#111827] bg-[#111827] text-white'
                                                        : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                                                }`}
                                            >
                                                <Server className="h-3 w-3" aria-hidden="true" />
                                                {targetEnvObj?.scope === 'personal' ? 'My Personal Env (DB)' : 'Team Shared Default (DB)'}
                                            </button>
                                        )}
                                    </div>
                                    <span className="text-[11px] text-slate-500">
                                        {(saveDestination === 'local' || !canTargetRemoteDb)
                                            ? 'Only stored on your device — teammates unaffected.'
                                            : targetEnvObj?.scope === 'personal'
                                              ? 'Saved to your private Personal environment.'
                                              : 'Updates the shared variable for all project members.'}
                                    </span>
                                </div>
                            )}

                            <datalist id="resp-json-paths-list">
                                {flattenedFields.map((f) => (
                                    <option key={f.path} value={f.path} />
                                ))}
                            </datalist>
                            <datalist id="env-var-keys-list">
                                {existingVarKeys.map((k) => (
                                    <option key={k} value={k} />
                                ))}
                            </datalist>

                            <div className="space-y-2">
                                {extractRows.map((row) => {
                                    const preview = resolveRowPreview(row);
                                    return (
                                        <div
                                            key={row.id}
                                            className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 space-y-2"
                                        >
                                            <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                                                <div className="md:col-span-4 space-y-1">
                                                    <span className="text-[11px] font-medium text-slate-600">JSON Path</span>
                                                    <input
                                                        type="text"
                                                        list="resp-json-paths-list"
                                                        value={row.jsonPath}
                                                        onChange={(e) =>
                                                            setExtractRows((prev) =>
                                                                prev.map((r) =>
                                                                    r.id === row.id ? { ...r, jsonPath: e.target.value } : r
                                                                )
                                                            )
                                                        }
                                                        placeholder="e.g. token or franchise.franchiseId"
                                                        className="ent-input w-full text-xs font-mono"
                                                    />
                                                </div>
                                                <div className="md:col-span-3 space-y-1">
                                                    <span className="text-[11px] font-medium text-slate-600">Prefix (optional)</span>
                                                    <input
                                                        type="text"
                                                        value={row.prefix}
                                                        onChange={(e) =>
                                                            setExtractRows((prev) =>
                                                                prev.map((r) =>
                                                                    r.id === row.id ? { ...r, prefix: e.target.value } : r
                                                                )
                                                            )
                                                        }
                                                        placeholder='e.g. Bearer '
                                                        className="ent-input w-full text-xs font-mono"
                                                    />
                                                </div>
                                                <div className="md:col-span-3 space-y-1">
                                                    <span className="text-[11px] font-medium text-slate-600">Env Variable</span>
                                                    <input
                                                        type="text"
                                                        list="env-var-keys-list"
                                                        value={row.varKey}
                                                        onChange={(e) => {
                                                            const nextKey = e.target.value;
                                                            const matchSecret = Boolean(existingEnvVars.find((v) => v.key === nextKey)?.secret);
                                                            setExtractRows((prev) =>
                                                                prev.map((r) =>
                                                                    r.id === row.id
                                                                        ? { ...r, varKey: nextKey, secret: matchSecret ? true : r.secret }
                                                                        : r
                                                                )
                                                            );
                                                        }}
                                                        placeholder="e.g. token"
                                                        className="ent-input w-full text-xs font-mono"
                                                    />
                                                </div>
                                                <div className="md:col-span-2 flex items-center justify-end gap-2 pt-4">
                                                    <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
                                                        <input
                                                            type="checkbox"
                                                            checked={row.secret}
                                                            onChange={(e) =>
                                                                setExtractRows((prev) =>
                                                                    prev.map((r) =>
                                                                        r.id === row.id ? { ...r, secret: e.target.checked } : r
                                                                    )
                                                                )
                                                            }
                                                            className="rounded border-slate-300"
                                                        />
                                                        Secret
                                                    </label>
                                                    {extractRows.length > 1 && (
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                setExtractRows((prev) => prev.filter((r) => r.id !== row.id))
                                                            }
                                                            aria-label="Remove mapping"
                                                            className="text-slate-400 hover:text-rose-600"
                                                        >
                                                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="text-[11px] font-mono truncate">
                                                {preview.found ? (
                                                    <span className="text-emerald-700">
                                                        Preview: <span className="bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">{preview.finalValue}</span>
                                                    </span>
                                                ) : (
                                                    <span className="text-amber-700">Path not matched in current JSON response</span>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </>
                    )}

                    <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-100">
                        <Button type="button" variant="secondary" onClick={() => setExtractOpen(false)}>
                            Cancel
                        </Button>
                        {selectableEnvs.length > 0 && (
                            <>
                                {canEditRequest && onAppendPostScript && (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        disabled={savingVars}
                                        onClick={() => handleCommitExtract(true)}
                                    >
                                        <Code2 className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                                        Save &amp; Add Auto-Script
                                    </Button>
                                )}
                                <Button
                                    type="button"
                                    disabled={savingVars}
                                    onClick={() => handleCommitExtract(false)}
                                >
                                    {savingVars ? 'Saving...' : 'Save to Env'}
                                </Button>
                            </>
                        )}
                    </div>
                </div>
            </Dialog>
        </section>
    );
});
