'use client';

/**
 * Response viewer for server-side executions: status badge, duration, size,
 * headers table and a pretty-printed body with copy + download. Execution
 * history lives in the sibling HistoryPanel.
 */
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Clock, Copy, Download, Inbox } from 'lucide-react';
import type { ApiExecutionResult } from '@/lib/api/api-workspace';

const formatBytes = (bytes: number): string => {
    if (!Number.isFinite(bytes) || bytes < 0) return '—';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const bodyToText = (body: unknown): string => {
    if (body == null) return '';
    if (typeof body === 'string') {
        const trimmed = body.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
            try {
                return JSON.stringify(JSON.parse(trimmed), null, 2);
            } catch {
                return body;
            }
        }
        return body;
    }
    try {
        return JSON.stringify(body, null, 2);
    } catch {
        return String(body);
    }
};

const headerEntries = (headers: unknown): Array<[string, string]> => {
    if (!headers) return [];
    if (Array.isArray(headers)) {
        return headers
            .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
            .map((item): [string, string] => [
                String(item.key ?? item.name ?? ''),
                Array.isArray(item.value) ? item.value.join(', ') : String(item.value ?? ''),
            ])
            .filter(([key]) => key);
    }
    if (typeof headers === 'object') {
        return Object.entries(headers as Record<string, unknown>).map(([key, value]) => [
            key,
            Array.isArray(value) ? value.join(', ') : String(value),
        ]);
    }
    return [];
};

const statusMeta = (status: number): { className: string; dot: string } => {
    if (status >= 200 && status < 300) return { className: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' };
    if (status >= 300 && status < 400) return { className: 'bg-sky-50 text-sky-700 border-sky-200', dot: 'bg-sky-500' };
    if (status >= 400 && status < 500) return { className: 'bg-amber-50 text-amber-700 border-amber-200', dot: 'bg-amber-500' };
    return { className: 'bg-rose-50 text-rose-700 border-rose-200', dot: 'bg-rose-500' };
};

export interface ResponsePanelProps {
    result: ApiExecutionResult | null;
    executing: boolean;
    error: string | null;
    /** Base name for the downloaded .txt body (sanitized here). */
    downloadName?: string;
}

const safeFilename = (name: string): string =>
    name.replace(/[^a-z0-9-_. ]+/gi, '-').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '') ||
    'response';

export function ResponsePanel({ result, executing, error, downloadName }: ResponsePanelProps) {
    const [activeTab, setActiveTab] = useState<'body' | 'headers'>('body');
    const [copied, setCopied] = useState(false);
    const [copyError, setCopyError] = useState(false);

    useEffect(() => {
        if (!copied && !copyError) return;
        const timeout = setTimeout(() => {
            setCopied(false);
            setCopyError(false);
        }, 2000);
        return () => clearTimeout(timeout);
    }, [copied, copyError]);

    const headers = useMemo(() => headerEntries(result?.headers), [result]);
    const bodyText = useMemo(() => bodyToText(result?.body), [result]);
    const meta = result ? statusMeta(result.status) : null;

    const handleCopy = async () => {
        if (!bodyText) return;
        try {
            await navigator.clipboard.writeText(bodyText);
            setCopied(true);
            setCopyError(false);
        } catch {
            setCopyError(true);
        }
    };

    const handleDownload = () => {
        if (!bodyText) return;
        const blob = new Blob([bodyText], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `${safeFilename(downloadName || 'response')}.txt`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
    };

    return (
        <section className="ent-card p-4 md:p-5" aria-label="Response">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[11px] font-black uppercase tracking-widest text-slate-500">Response</h3>
                {result && meta && (
                    <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold text-slate-500">
                        <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-black uppercase tracking-wider ${meta.className}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} aria-hidden="true" />
                            {result.status} {result.statusText ?? ''}
                        </span>
                        <span className="inline-flex items-center gap-1" title="Duration">
                            <Clock size={11} aria-hidden="true" /> {result.durationMs} ms
                        </span>
                        <span title="Response size">{formatBytes(result.size)}</span>
                    </div>
                )}
            </div>

            {executing && (
                <div className="space-y-2" role="status" aria-label="Executing request">
                    <div className="h-5 w-1/3 shimmer rounded" />
                    <div className="h-24 w-full shimmer rounded" />
                    <span className="sr-only">Executing request…</span>
                </div>
            )}

            {!executing && error && (
                <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2" role="alert">
                    <p className="flex items-center gap-1.5 text-xs font-bold text-rose-700">
                        <AlertTriangle size={13} aria-hidden="true" /> Execution failed
                    </p>
                    <p className="mt-0.5 text-xs text-rose-600">{error}</p>
                </div>
            )}

            {!executing && !error && !result && (
                <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-slate-200 px-4 py-8 text-center">
                    <Inbox size={20} className="mb-2 text-slate-300" aria-hidden="true" />
                    <p className="text-xs font-medium text-slate-400">
                        Send a request to see the response here.
                    </p>
                </div>
            )}

            {!executing && result && (
                <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-1">
                        <div role="tablist" aria-label="Response sections" className="flex items-center gap-1">
                            {([
                                { id: 'body', label: 'Body' },
                                { id: 'headers', label: `Headers (${headers.length})` },
                            ] as const).map((tab) => {
                                const selected = activeTab === tab.id;
                                return (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        role="tab"
                                        aria-selected={selected}
                                        aria-controls="api-response-panel"
                                        onClick={() => setActiveTab(tab.id)}
                                        className={`rounded-t-md px-3 py-1.5 text-[10px] font-black uppercase tracking-widest transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
                                            selected ? 'bg-slate-900 text-white' : 'text-slate-500 hover:bg-slate-50'
                                        }`}
                                    >
                                        {tab.label}
                                    </button>
                                );
                            })}
                        </div>
                        <div className="flex items-center gap-1">
                            <button
                                type="button"
                                onClick={handleCopy}
                                disabled={!bodyText}
                                aria-label="Copy response body"
                                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-black uppercase tracking-wider text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                                <span aria-live="polite">{copied ? 'Copied' : copyError ? 'Copy failed' : 'Copy'}</span>
                            </button>
                            <button
                                type="button"
                                onClick={handleDownload}
                                disabled={!bodyText}
                                aria-label="Download response body as a text file"
                                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-black uppercase tracking-wider text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                                <Download size={12} aria-hidden="true" />
                                Download .txt
                            </button>
                        </div>
                    </div>

                    <div
                        id="api-response-panel"
                        role="tabpanel"
                        aria-label={activeTab === 'body' ? 'Response body' : 'Response headers'}
                        className="pt-3"
                    >
                        {activeTab === 'body' ? (
                            bodyText ? (
                                <pre
                                    tabIndex={0}
                                    aria-label="Response body, scrollable"
                                    className="max-h-[420px] overflow-auto whitespace-pre-wrap break-words rounded-md bg-slate-900 p-4 font-mono text-xs leading-relaxed text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400"
                                >
                                    {bodyText}
                                </pre>
                            ) : (
                                <p className="rounded-md border border-dashed border-slate-200 px-3 py-4 text-xs font-medium text-slate-400">
                                    Empty response body.
                                </p>
                            )
                        ) : headers.length ? (
                            <div className="ent-table-container max-h-[320px] overflow-auto">
                                <table className="ent-table w-full text-xs">
                                    <caption className="sr-only">Response headers</caption>
                                    <thead>
                                        <tr>
                                            <th scope="col" className="w-1/3 text-left">Header</th>
                                            <th scope="col" className="text-left">Value</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {headers.map(([key, value], index) => (
                                            <tr key={`${key}-${index}`}>
                                                <td className="font-mono font-bold text-slate-700">{key}</td>
                                                <td className="break-all font-mono text-slate-600">{value}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        ) : (
                            <p className="rounded-md border border-dashed border-slate-200 px-3 py-4 text-xs font-medium text-slate-400">
                                No response headers.
                            </p>
                        )}
                    </div>
                </div>
            )}
        </section>
    );
}
