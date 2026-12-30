'use client';

/**
 * Syntax-highlighted JSON renderer + Interactive Collapsible JSON Tree
 * with 1-click "Copy value" and "Save field to Environment Variable" extraction.
 */

import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Copy, Variable } from 'lucide-react';
import { useToast } from '@/hooks/useToast';

export interface FlattenedJsonField {
    path: string;
    keyName: string;
    value: string;
    rawType: string;
}

const MAX_FLATTEN_FIELDS = 150;
const MAX_HIGHLIGHT_CHARS = 250_000;

export function getJsonValueAtPath(root: unknown, dotPath: string): unknown {
    if (!dotPath.trim() || root === undefined || root === null) return undefined;
    const parts = dotPath
        .trim()
        .replace(/\[(\d+)\]/g, '.$1')
        .split('.')
        .filter(Boolean);
    let cur: any = root;
    for (const part of parts) {
        if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
        cur = cur[part];
    }
    return cur;
}

export function flattenJsonFields(root: unknown): FlattenedJsonField[] {
    const out: FlattenedJsonField[] = [];
    const walk = (node: unknown, path: string, keyName: string, depth: number) => {
        if (out.length >= MAX_FLATTEN_FIELDS || depth > 8) return;
        if (node === null || typeof node !== 'object') {
            if (path) {
                out.push({
                    path,
                    keyName,
                    value: node === null || node === undefined ? '' : String(node),
                    rawType: node === null ? 'null' : typeof node,
                });
            }
            return;
        }
        if (Array.isArray(node)) {
            node.slice(0, 10).forEach((item, idx) => {
                walk(item, `${path}[${idx}]`, keyName || `item_${idx}`, depth + 1);
            });
            return;
        }
        for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
            const nextPath = path ? `${path}.${k}` : k;
            walk(v, nextPath, k, depth + 1);
        }
    };
    walk(root, '', '', 0);
    return out;
}

export function buildAutoExtractScript(
    mappings: Array<{ jsonPath: string; prefix: string; varKey: string }>
): string {
    const lines = ['const response = pm.response.json();'];
    for (const m of mappings) {
        const cleanPath = m.jsonPath
            .trim()
            .replace(/^\$?\./, '')
            .replace(/^response\./, '');
        const accessor = cleanPath
            .split('.')
            .filter(Boolean)
            .map((seg) => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(seg) ? `.${seg}` : `[${JSON.stringify(seg)}]`))
            .join('');
        const expr = `response${accessor}`;
        const valExpr = m.prefix ? `${JSON.stringify(m.prefix)} + ${expr}` : expr;
        lines.push(`if (response && ${expr} !== undefined) {`);
        lines.push(`  pm.environment.set(${JSON.stringify(m.varKey)}, ${valExpr});`);
        lines.push('}');
    }
    return lines.join('\n');
}

const JSON_TOKEN_REGEX =
    /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?/g;

function highlightJsonLine(line: string, keyPrefix: string): React.ReactNode {
    const nodes: React.ReactNode[] = [];
    let lastIdx = 0;
    let part = 0;
    JSON_TOKEN_REGEX.lastIndex = 0;

    let match: RegExpExecArray | null;
    while ((match = JSON_TOKEN_REGEX.exec(line)) !== null) {
        if (match.index > lastIdx) {
            nodes.push(
                <span key={`${keyPrefix}-p-${part++}`} style={{ color: '#cbd5e1' }}>
                    {line.slice(lastIdx, match.index)}
                </span>
            );
        }
        const full = match[0];
        const strToken = match[1];
        const colon = match[2];
        const kw = match[3];
        if (strToken && colon) {
            nodes.push(
                <span key={`${keyPrefix}-k-${part++}`} style={{ color: '#7dd3fc' }}>
                    {strToken}
                </span>
            );
            nodes.push(
                <span key={`${keyPrefix}-c-${part++}`} style={{ color: '#94a3b8' }}>
                    {colon}
                </span>
            );
        } else if (strToken) {
            nodes.push(
                <span key={`${keyPrefix}-s-${part++}`} style={{ color: '#86efac' }}>
                    {strToken}
                </span>
            );
        } else if (kw === 'null') {
            nodes.push(
                <span key={`${keyPrefix}-n-${part++}`} style={{ color: '#94a3b8', fontStyle: 'italic' }}>
                    {kw}
                </span>
            );
        } else if (kw) {
            nodes.push(
                <span key={`${keyPrefix}-b-${part++}`} style={{ color: '#c4b5fd' }}>
                    {kw}
                </span>
            );
        } else {
            nodes.push(
                <span key={`${keyPrefix}-num-${part++}`} style={{ color: '#fcd34d' }}>
                    {full}
                </span>
            );
        }
        lastIdx = JSON_TOKEN_REGEX.lastIndex;
    }

    if (lastIdx < line.length) {
        nodes.push(
            <span key={`${keyPrefix}-t-${part++}`} style={{ color: '#cbd5e1' }}>
                {line.slice(lastIdx)}
            </span>
        );
    }
    return nodes.length > 0 ? nodes : '\u00a0';
}

export function PrettyJsonCode({
    text,
    isJson,
    wrapLines = true,
}: {
    text: string;
    isJson: boolean;
    wrapLines?: boolean;
}) {
    const lines = useMemo(() => {
        if (!text) return ['(empty response body)'];
        return text.split('\n');
    }, [text]);

    const enableHighlight = isJson && text.length <= MAX_HIGHLIGHT_CHARS;

    return (
        <div
            className="api-code-surface max-h-[460px] overflow-auto rounded-lg border border-slate-800 bg-[#0b1120] py-3 font-mono text-xs leading-relaxed"
            style={{ color: '#f1f5f9', backgroundColor: '#0b1120' }}
        >
            <div className={wrapLines ? 'w-full' : 'min-w-max'}>
                {lines.map((line, idx) => (
                    <div key={idx} className="flex px-3 hover:bg-white/[0.04]">
                        <span
                            aria-hidden="true"
                            className="select-none w-10 pr-3 text-right shrink-0"
                            style={{ color: '#64748b' }}
                        >
                            {idx + 1}
                        </span>
                        <span
                            className={
                                wrapLines
                                    ? 'flex-1 min-w-0 whitespace-pre-wrap break-all'
                                    : 'flex-1 whitespace-pre'
                            }
                            style={{ color: '#f1f5f9' }}
                        >
                            {enableHighlight ? highlightJsonLine(line, String(idx)) : line || '\u00a0'}
                        </span>
                    </div>
                ))}
            </div>
        </div>
    );
}

function JsonTreeNode({
    name,
    value,
    path,
    depth,
    onPickEnvField,
}: {
    name: string;
    value: unknown;
    path: string;
    depth: number;
    onPickEnvField?: (field: { path: string; keyName: string; value: string }) => void;
}) {
    const toast = useToast();
    const isObj = value !== null && typeof value === 'object';
    const isArr = Array.isArray(value);
    const [open, setOpen] = useState(depth < 2);

    const handleCopy = async (raw: string) => {
        try {
            await navigator.clipboard.writeText(raw);
            toast.success(`Copied ${name || 'value'}`);
        } catch {
            toast.error('Copy failed');
        }
    };

    if (!isObj) {
        const displayVal =
            value === null
                ? 'null'
                : typeof value === 'string'
                  ? `"${value}"`
                  : String(value);
        const valColor =
            value === null
                ? '#94a3b8'
                : typeof value === 'string'
                  ? '#86efac'
                  : typeof value === 'boolean'
                    ? '#c4b5fd'
                    : '#fcd34d';
        const scalarString = value === null || value === undefined ? '' : String(value);

        return (
            <div className="group flex items-start justify-between gap-2 rounded px-2 py-1 hover:bg-white/[0.06]">
                <div className="min-w-0 flex-1 font-mono text-xs break-all">
                    {name && (
                        <>
                            <span style={{ color: '#7dd3fc' }}>{JSON.stringify(name)}</span>
                            <span style={{ color: '#94a3b8' }}>: </span>
                        </>
                    )}
                    <span style={{ color: valColor }}>{displayVal}</span>
                </div>
                {path && (
                    <div className="flex items-center gap-1 shrink-0 opacity-85 group-hover:opacity-100">
                        <button
                            type="button"
                            onClick={() => handleCopy(scalarString)}
                            title="Copy value"
                            className="rounded px-1.5 py-0.5 text-[10px] hover:bg-white/10"
                            style={{ color: '#cbd5e1' }}
                        >
                            <Copy className="h-3 w-3" aria-hidden="true" />
                        </button>
                        {onPickEnvField && scalarString !== '' && (
                            <button
                                type="button"
                                onClick={() =>
                                    onPickEnvField({
                                        path,
                                        keyName: name.replace(/^\[\d+\]$/, 'item'),
                                        value: scalarString,
                                    })
                                }
                                title="Save value to Environment variable"
                                className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 font-sans text-[10px] font-medium hover:bg-emerald-500/25"
                                style={{ color: '#6ee7b7' }}
                            >
                                <Variable className="h-2.5 w-2.5" aria-hidden="true" />
                                Set Env
                            </button>
                        )}
                    </div>
                )}
            </div>
        );
    }

    const entries = isArr
        ? (value as unknown[]).map((v, i) => [String(i), v] as const)
        : Object.entries(value as Record<string, unknown>);
    const summary = isArr ? `Array(${entries.length})` : `Object(${entries.length})`;

    return (
        <div>
            <button
                type="button"
                onClick={() => setOpen((o) => !o)}
                className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-left font-mono text-xs hover:bg-white/[0.06]"
            >
                {open ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" style={{ color: '#94a3b8' }} />
                ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: '#94a3b8' }} />
                )}
                {name && (
                    <>
                        <span style={{ color: '#7dd3fc' }}>{JSON.stringify(name)}</span>
                        <span style={{ color: '#94a3b8' }}>: </span>
                    </>
                )}
                <span style={{ color: '#94a3b8' }}>{summary}</span>
            </button>
            {open && (
                <div className="ml-4 border-l border-slate-700/80 pl-2">
                    {entries.length === 0 ? (
                        <div className="px-2 py-0.5 font-mono text-xs" style={{ color: '#64748b' }}>
                            {isArr ? '[]' : '{}'}
                        </div>
                    ) : (
                        entries.map(([k, v]) => {
                            const childPath = isArr ? `${path}[${k}]` : path ? `${path}.${k}` : k;
                            return (
                                <JsonTreeNode
                                    key={childPath}
                                    name={isArr ? `[${k}]` : k}
                                    value={v}
                                    path={childPath}
                                    depth={depth + 1}
                                    onPickEnvField={onPickEnvField}
                                />
                            );
                        })
                    )}
                </div>
            )}
        </div>
    );
}

export function InteractiveJsonTree({
    data,
    onPickEnvField,
}: {
    data: unknown;
    onPickEnvField?: (field: { path: string; keyName: string; value: string }) => void;
}) {
    return (
        <div
            className="api-code-surface max-h-[460px] overflow-auto rounded-lg border border-slate-800 bg-[#0b1120] p-3"
            style={{ color: '#f1f5f9', backgroundColor: '#0b1120' }}
        >
            <JsonTreeNode name="" value={data} path="" depth={0} onPickEnvField={onPickEnvField} />
        </div>
    );
}
