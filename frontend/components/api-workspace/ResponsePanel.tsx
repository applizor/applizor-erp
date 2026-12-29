'use client';

/**
 * Enterprise Response Panel:
 * - Actionable SSRF / Localhost error card with 1-click "Run via Browser Direct" fallback!
 * - `truncated` 2MB warning banner!
 * - Pretty / Raw / Preview (sandboxed HTML iframe / Image preview) tabs with full ARIA!
 * - Search inside response body!
 * - Expanded Headers + Cookies tabs + MobileCardList responsive layout!
 * - Copy, Download (text or binary base64!), and Save as Example!
 */

import React, { useMemo, useState } from 'react';
import {
    AlertTriangle,
    BookmarkPlus,
    Check,
    Copy,
    Download,
    Globe,
    Laptop,
    Search,
    Server,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
    MobileCard,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
} from '@/components/ui/MobileCardList';
import { useToast } from '@/hooks/useToast';
import type { ApiExecutionResult } from '@/lib/api/api-workspace';

export interface ResponsePanelProps {
    result: ApiExecutionResult | null;
    executing: boolean;
    error: string | null;
    errorCode?: string | null;
    errorSuggestion?: string | null;
    downloadName?: string;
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

function formatBody(body: unknown, isBinary?: boolean): { text: string; isJson: boolean } {
    if (isBinary) return { text: typeof body === 'string' ? body : '', isJson: false };
    if (body === null || body === undefined) return { text: '', isJson: false };
    if (typeof body === 'object') {
        try {
            return { text: JSON.stringify(body, null, 2), isJson: true };
        } catch {
            return { text: String(body), isJson: false };
        }
    }
    const str = String(body);
    try {
        const parsed = JSON.parse(str);
        return { text: JSON.stringify(parsed, null, 2), isJson: true };
    } catch {
        return { text: str, isJson: false };
    }
}

export function ResponsePanel({
    result,
    executing,
    error,
    errorCode,
    errorSuggestion,
    downloadName = 'response',
    onRetryBrowserDirect,
    onSaveExample,
}: ResponsePanelProps) {
    const toast = useToast();
    const [tab, setTab] = useState<'body' | 'headers' | 'cookies'>('body');
    const [bodyMode, setBodyMode] = useState<'pretty' | 'raw' | 'preview'>('pretty');
    const [searchQuery, setSearchQuery] = useState('');
    const [copied, setCopied] = useState(false);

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

    const displayBody = bodyMode === 'raw' ? rawText : formatted.text;
    const filteredLines = useMemo(() => {
        if (!searchQuery.trim() || result?.isBinary) return null;
        const q = searchQuery.toLowerCase();
        const lines = displayBody.split('\n');
        return lines.filter((line) => line.toLowerCase().includes(q));
    }, [displayBody, searchQuery, result?.isBinary]);

    const isImage = Boolean(result?.isBinary && contentType.startsWith('image/'));
    const isHtml = contentType.includes('text/html');
    const cookies = result?.cookies ?? [];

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

    const onTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
        const order: Array<'body' | 'headers' | 'cookies'> = ['body', 'headers', 'cookies'];
        if (e.key === 'ArrowRight') {
            e.preventDefault();
            setTab(order[(idx + 1) % order.length]);
        } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            setTab(order[(idx - 1 + order.length) % order.length]);
        }
    };

    if (executing) {
        return (
            <section className="ent-card p-6 flex items-center justify-center gap-3 text-xs text-slate-600" role="status">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#111827] border-t-transparent" aria-hidden="true" />
                Sending request…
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
                        <div role="tablist" aria-label="Response sections" className="flex items-center gap-1">
                            {([
                                ['body', 'Body'],
                                ['headers', `Headers (${headerRows.length})`],
                                ['cookies', `Cookies (${cookies.length})`],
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

                        {tab === 'body' && !result.isBinary && (
                            <div className="flex flex-wrap items-center gap-2">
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
                                <div className="inline-flex rounded-lg border border-slate-900/[0.08] bg-slate-100/80 p-0.5 text-xs">
                                    {(['pretty', 'raw', ...(isHtml ? ['preview'] : [])] as Array<'pretty' | 'raw' | 'preview'>).map((m) => (
                                        <button
                                            key={m}
                                            type="button"
                                            onClick={() => setBodyMode(m)}
                                            className={`px-2.5 py-1 rounded-md capitalize transition-colors ${
                                                bodyMode === m ? 'bg-[#111827] text-white font-medium shadow-sm' : 'text-slate-600 hover:text-slate-900'
                                            }`}
                                        >
                                            {m}
                                        </button>
                                    ))}
                                </div>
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
                            ) : (
                                <>
                                    {filteredLines && (
                                        <p className="text-[11px] text-slate-500 mb-2">
                                            Showing {filteredLines.length} matching line(s)
                                        </p>
                                    )}
                                    <pre className="max-h-[420px] overflow-auto rounded-lg bg-slate-900 p-4 font-mono text-xs text-slate-100 whitespace-pre-wrap break-words">
                                        {filteredLines ? filteredLines.join('\n') || '(no matching lines)' : displayBody || '(empty response body)'}
                                    </pre>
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
                                                    <td className="font-mono text-slate-500">{c.flags || '—'}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    )}
                </>
            )}
        </section>
    );
}
