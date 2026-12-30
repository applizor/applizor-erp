'use client';

/**
 * Syntax-highlighted JSON renderer + Interactive Collapsible JSON Tree
 * with 1-click "Copy value" and "Save field to Environment Variable" extraction.
 *
 * Default surface is clean White (`#ffffff`) with adaptive light/dark syntax contrast
 * so users can pick presets (White, Soft Slate, Warm Paper, Dark, Obsidian) or any custom color.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Copy, Variable } from 'lucide-react';
import { useToast } from '@/hooks/useToast';

export interface FlattenedJsonField {
    path: string;
    keyName: string;
    value: string;
    rawType: string;
}

export const DEFAULT_RESPONSE_BG = '#ffffff';
const RESPONSE_BG_STORAGE_KEY = 'api_response_surface_bg:v1';
const RESPONSE_BG_EVENT = 'api-response-surface-bg-updated';

export const RESPONSE_BG_PRESETS: Array<{ label: string; hex: string }> = [
    { label: 'White (Default)', hex: '#ffffff' },
    { label: 'Soft Slate', hex: '#f8fafc' },
    { label: 'Warm Paper', hex: '#fefce8' },
    { label: 'Sky Tint', hex: '#f0f9ff' },
    { label: 'Dark Navy', hex: '#0b1120' },
    { label: 'Charcoal', hex: '#18181b' },
];

export function isValidHexColor(hex: string): boolean {
    return /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(hex.trim());
}

function expandHex(hex: string): string {
    const clean = hex.trim().slice(1);
    if (clean.length === 3) {
        return `#${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`.toLowerCase();
    }
    return `#${clean}`.toLowerCase();
}

export function isHexColorDark(hex: string): boolean {
    if (!isValidHexColor(hex)) return false;
    const full = expandHex(hex);
    const r = parseInt(full.slice(1, 3), 16);
    const g = parseInt(full.slice(3, 5), 16);
    const b = parseInt(full.slice(5, 7), 16);
    const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
    return luminance < 140;
}

export interface CodeSurfacePalette {
    bg: string;
    isDark: boolean;
    border: string;
    text: string;
    muted: string;
    gutter: string;
    key: string;
    colon: string;
    string: string;
    boolean: string;
    number: string;
    nullColor: string;
    rowHoverClass: string;
    treeBorderClass: string;
    logInfo: string;
    logWarn: string;
    logError: string;
}

export function getCodeSurfacePalette(bgColor?: string): CodeSurfacePalette {
    const bg = bgColor && isValidHexColor(bgColor) ? expandHex(bgColor) : DEFAULT_RESPONSE_BG;
    const isDark = isHexColorDark(bg);
    if (isDark) {
        return {
            bg,
            isDark: true,
            border: '#1e293b',
            text: '#f1f5f9',
            muted: '#cbd5e1',
            gutter: '#64748b',
            key: '#7dd3fc',
            colon: '#94a3b8',
            string: '#86efac',
            boolean: '#c4b5fd',
            number: '#fcd34d',
            nullColor: '#94a3b8',
            rowHoverClass: 'hover:bg-white/[0.05]',
            treeBorderClass: 'border-slate-700/80',
            logInfo: '#7dd3fc',
            logWarn: '#fcd34d',
            logError: '#fda4af',
        };
    }
    return {
        bg,
        isDark: false,
        border: '#e2e8f0',
        text: '#0f172a',
        muted: '#334155',
        gutter: '#94a3b8',
        key: '#0369a1',
        colon: '#64748b',
        string: '#15803d',
        boolean: '#6d28d9',
        number: '#b45309',
        nullColor: '#64748b',
        rowHoverClass: 'hover:bg-slate-900/[0.04]',
        treeBorderClass: 'border-slate-200',
        logInfo: '#0369a1',
        logWarn: '#b45309',
        logError: '#be123c',
    };
}

export function useResponseSurfaceBg(): [string, (nextHex: string) => void] {
    const [bg, setBgState] = useState<string>(DEFAULT_RESPONSE_BG);

    useEffect(() => {
        const readStored = () => {
            try {
                const raw = localStorage.getItem(RESPONSE_BG_STORAGE_KEY);
                if (raw && isValidHexColor(raw)) {
                    setBgState(expandHex(raw));
                }
            } catch {
                // ignore storage errors
            }
        };
        readStored();
        window.addEventListener(RESPONSE_BG_EVENT, readStored);
        return () => window.removeEventListener(RESPONSE_BG_EVENT, readStored);
    }, []);

    const setBg = useCallback((nextHex: string) => {
        const normalized = isValidHexColor(nextHex) ? expandHex(nextHex) : DEFAULT_RESPONSE_BG;
        setBgState(normalized);
        try {
            localStorage.setItem(RESPONSE_BG_STORAGE_KEY, normalized);
            window.dispatchEvent(new Event(RESPONSE_BG_EVENT));
        } catch {
            // ignore storage errors
        }
    }, []);

    return [bg, setBg];
}

const MAX_FLATTEN_FIELDS = 150;
const MAX_HIGHLIGHT_CHARS = 80_000;
const MAX_HIGHLIGHT_LINES = 800;
const MAX_EAGER_LINE_ROWS = 1200;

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

function highlightJsonLine(line: string, keyPrefix: string, palette: CodeSurfacePalette): React.ReactNode {
    const nodes: React.ReactNode[] = [];
    let lastIdx = 0;
    let part = 0;
    JSON_TOKEN_REGEX.lastIndex = 0;

    let match: RegExpExecArray | null;
    while ((match = JSON_TOKEN_REGEX.exec(line)) !== null) {
        if (match.index > lastIdx) {
            nodes.push(
                <span key={`${keyPrefix}-p-${part++}`} style={{ color: palette.muted }}>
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
                <span key={`${keyPrefix}-k-${part++}`} style={{ color: palette.key }}>
                    {strToken}
                </span>
            );
            nodes.push(
                <span key={`${keyPrefix}-c-${part++}`} style={{ color: palette.colon }}>
                    {colon}
                </span>
            );
        } else if (strToken) {
            nodes.push(
                <span key={`${keyPrefix}-s-${part++}`} style={{ color: palette.string }}>
                    {strToken}
                </span>
            );
        } else if (kw === 'null') {
            nodes.push(
                <span key={`${keyPrefix}-n-${part++}`} style={{ color: palette.nullColor, fontStyle: 'italic' }}>
                    {kw}
                </span>
            );
        } else if (kw) {
            nodes.push(
                <span key={`${keyPrefix}-b-${part++}`} style={{ color: palette.boolean }}>
                    {kw}
                </span>
            );
        } else {
            nodes.push(
                <span key={`${keyPrefix}-num-${part++}`} style={{ color: palette.number }}>
                    {full}
                </span>
            );
        }
        lastIdx = JSON_TOKEN_REGEX.lastIndex;
    }

    if (lastIdx < line.length) {
        nodes.push(
            <span key={`${keyPrefix}-t-${part++}`} style={{ color: palette.muted }}>
                {line.slice(lastIdx)}
            </span>
        );
    }
    return nodes.length > 0 ? nodes : '\u00a0';
}

type PrettyJsonRow =
    | { kind: 'open'; path: string; depth: number; keyName?: string; bracket: '{' | '['; count: number; collapsed: boolean; comma: boolean }
    | { kind: 'close'; depth: number; bracket: '}' | ']'; comma: boolean }
    | { kind: 'leaf'; depth: number; keyName?: string; value: unknown; comma: boolean }
    | { kind: 'empty'; depth: number; keyName?: string; text: '{}' | '[]'; comma: boolean };

const MAX_TREE_ROWS = 5000;

/**
 * Flattens parsed JSON into display rows for the collapsible Pretty view.
 * Returns every container path (for Expand/Collapse all), or null when the
 * row cap is exceeded so the caller can fall back to plain line rendering.
 */
function buildPrettyJsonRows(
    root: unknown,
    collapsedPaths: Set<string>,
): { rows: PrettyJsonRow[]; containers: string[] } | null {
    const rows: PrettyJsonRow[] = [];
    const containers: string[] = [];
    let overflow = false;

    const walk = (node: unknown, path: string, depth: number, keyName: string | undefined, comma: boolean) => {
        if (overflow) return;
        if (rows.length > MAX_TREE_ROWS) {
            overflow = true;
            return;
        }
        if (node === null || typeof node !== 'object') {
            rows.push({ kind: 'leaf', depth, keyName, value: node, comma });
            return;
        }
        const isArr = Array.isArray(node);
        const entries: Array<{ child: unknown; childPath: string; keyName?: string }> = isArr
            ? (node as unknown[]).map((child, i) => ({ child, childPath: `${path}[${i}]` }))
            : Object.entries(node as Record<string, unknown>).map(([k, child]) => ({
                  child,
                  childPath: path ? `${path}.${k}` : k,
                  keyName: k,
              }));
        if (entries.length === 0) {
            rows.push({ kind: 'empty', depth, keyName, text: isArr ? '[]' : '{}', comma });
            return;
        }
        containers.push(path);
        const collapsed = collapsedPaths.has(path);
        rows.push({
            kind: 'open',
            path,
            depth,
            keyName,
            bracket: isArr ? '[' : '{',
            count: entries.length,
            collapsed,
            comma,
        });
        if (collapsed) return;
        entries.forEach((e, i) => walk(e.child, e.childPath, depth + 1, e.keyName, i < entries.length - 1));
        if (overflow) return;
        rows.push({ kind: 'close', depth, bracket: isArr ? ']' : '}', comma });
    };

    walk(root, '', 0, undefined, false);
    return overflow ? null : { rows, containers };
}

export const PrettyJsonCode = React.memo(function PrettyJsonCode({
    text,
    isJson,
    wrapLines = true,
    surfaceBg = DEFAULT_RESPONSE_BG,
}: {
    text: string;
    isJson: boolean;
    wrapLines?: boolean;
    surfaceBg?: string;
}) {
    const palette = useMemo(() => getCodeSurfacePalette(surfaceBg), [surfaceBg]);
    const [expandAllRows, setExpandAllRows] = useState(false);
    const [collapsedPaths, setCollapsedPaths] = useState<Set<string>>(() => new Set());

    useEffect(() => {
        setExpandAllRows(false);
        setCollapsedPaths(new Set());
    }, [text]);

    const lines = useMemo(() => {
        if (!text) return ['(empty response body)'];
        return text.split('\n');
    }, [text]);

    // Collapsible Postman-style Pretty tree. Filtered text from ResponsePanel
    // (individual matching lines) normally fails to parse and falls back to
    // plain line rendering below, so search behaviour is unchanged.
    const parsedJson = useMemo(() => {
        if (!isJson || !text || text.length > 500_000 || lines.length > MAX_EAGER_LINE_ROWS) return undefined;
        try {
            return JSON.parse(text) as unknown;
        } catch {
            return undefined;
        }
    }, [text, isJson, lines.length]);

    const treeData = useMemo(
        () => (parsedJson === undefined ? null : buildPrettyJsonRows(parsedJson, collapsedPaths)),
        [parsedJson, collapsedPaths],
    );

    const toggleTreePath = useCallback((path: string) => {
        setCollapsedPaths((prev) => {
            const next = new Set(prev);
            if (next.has(path)) next.delete(path);
            else next.add(path);
            return next;
        });
    }, []);

    const enableHighlight = isJson && text.length <= MAX_HIGHLIGHT_CHARS && lines.length <= MAX_HIGHLIGHT_LINES;
    const isVeryLarge = !expandAllRows && lines.length > MAX_EAGER_LINE_ROWS;

    if (isVeryLarge) {
        return (
            <div
                data-surface={palette.isDark ? 'dark' : 'light'}
                className="api-code-surface max-h-[460px] overflow-auto rounded-lg border font-mono text-xs leading-relaxed"
                style={{ color: palette.text, backgroundColor: palette.bg, borderColor: palette.border }}
            >
                <div
                    className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px]"
                    style={{ backgroundColor: palette.bg, borderColor: palette.border, color: palette.colon }}
                >
                    <span>
                        Fast plain viewer ({lines.length.toLocaleString()} lines) — syntax spans skipped to keep scrolling smooth.
                    </span>
                    {lines.length <= 5000 && (
                        <button
                            type="button"
                            onClick={() => setExpandAllRows(true)}
                            className="font-sans font-medium underline"
                            style={{ color: palette.key }}
                        >
                            Show line numbers
                        </button>
                    )}
                </div>
                <pre
                    className={`p-3 m-0 font-mono text-xs leading-relaxed ${
                        wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'
                    }`}
                    style={{ color: palette.text, backgroundColor: palette.bg }}
                >
                    {text}
                </pre>
            </div>
        );
    }

    if (treeData) {
        const { rows, containers } = treeData;
        return (
            <div
                data-surface={palette.isDark ? 'dark' : 'light'}
                className="api-code-surface max-h-[460px] overflow-auto rounded-lg border font-mono text-xs leading-relaxed"
                style={{ color: palette.text, backgroundColor: palette.bg, borderColor: palette.border }}
            >
                {containers.length > 0 && (
                    <div
                        className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px]"
                        style={{ backgroundColor: palette.bg, borderColor: palette.border, color: palette.colon }}
                    >
                        <span>{rows.length.toLocaleString()} lines</span>
                        <div className="flex items-center gap-3">
                            <button
                                type="button"
                                onClick={() => setCollapsedPaths(new Set())}
                                className="font-sans font-medium hover:underline"
                                style={{ color: palette.key }}
                            >
                                Expand all
                            </button>
                            <button
                                type="button"
                                onClick={() => setCollapsedPaths(new Set(containers))}
                                className="font-sans font-medium hover:underline"
                                style={{ color: palette.key }}
                            >
                                Collapse all
                            </button>
                        </div>
                    </div>
                )}
                <div className={`${wrapLines ? 'w-full' : 'min-w-max'} py-3`}>
                    {rows.map((row, idx) => {
                        const keyName = row.kind !== 'close' ? row.keyName : undefined;
                        const keyPart =
                            keyName !== undefined ? (
                                <>
                                    <span style={{ color: palette.key }}>{JSON.stringify(keyName)}</span>
                                    <span style={{ color: palette.colon }}>: </span>
                                </>
                            ) : null;
                        let content: React.ReactNode;
                        if (row.kind === 'open') {
                            const closing = row.bracket === '{' ? '}' : ']';
                            content = (
                                <span className="inline-flex items-start gap-1">
                                    <button
                                        type="button"
                                        onClick={() => toggleTreePath(row.path)}
                                        aria-expanded={!row.collapsed}
                                        aria-label={`${row.collapsed ? 'Expand' : 'Collapse'} ${keyName ?? row.bracket}`}
                                        className="mt-px shrink-0 rounded focus:outline-none focus:ring-2 focus:ring-primary-500"
                                        style={{ color: palette.colon }}
                                    >
                                        {row.collapsed ? (
                                            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                                        ) : (
                                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                                        )}
                                    </button>
                                    <span className="min-w-0">
                                        {keyPart}
                                        <span style={{ color: palette.muted }}>{row.bracket}</span>
                                        {row.collapsed && (
                                            <>
                                                <span style={{ color: palette.muted }}>...</span>
                                                <span style={{ color: palette.muted }}>{closing}</span>
                                                <span className="ml-1.5 text-[10px]" style={{ color: palette.gutter }}>
                                                    {row.count} item{row.count === 1 ? '' : 's'}
                                                </span>
                                            </>
                                        )}
                                        {row.comma && <span style={{ color: palette.muted }}>,</span>}
                                    </span>
                                </span>
                            );
                        } else if (row.kind === 'close') {
                            content = (
                                <>
                                    <span style={{ color: palette.muted }}>{row.bracket}</span>
                                    {row.comma && <span style={{ color: palette.muted }}>,</span>}
                                </>
                            );
                        } else if (row.kind === 'empty') {
                            content = (
                                <>
                                    {keyPart}
                                    <span style={{ color: palette.muted }}>{row.text}</span>
                                    {row.comma && <span style={{ color: palette.muted }}>,</span>}
                                </>
                            );
                        } else {
                            const v = row.value;
                            const display = v === null ? 'null' : typeof v === 'string' ? JSON.stringify(v) : String(v);
                            const valColor =
                                v === null
                                    ? palette.nullColor
                                    : typeof v === 'string'
                                      ? palette.string
                                      : typeof v === 'boolean'
                                        ? palette.boolean
                                        : palette.number;
                            content = (
                                <>
                                    {keyPart}
                                    <span style={{ color: valColor, fontStyle: v === null ? 'italic' : undefined }}>{display}</span>
                                    {row.comma && <span style={{ color: palette.muted }}>,</span>}
                                </>
                            );
                        }
                        return (
                            <div key={idx} className={`flex px-3 ${palette.rowHoverClass}`}>
                                <span
                                    aria-hidden="true"
                                    className="select-none w-10 pr-3 text-right shrink-0"
                                    style={{ color: palette.gutter }}
                                >
                                    {idx + 1}
                                </span>
                                <span
                                    className={
                                        wrapLines
                                            ? 'flex-1 min-w-0 whitespace-pre-wrap break-all'
                                            : 'flex-1 whitespace-pre'
                                    }
                                    style={{ color: palette.text, paddingLeft: row.depth * 16 }}
                                >
                                    {content}
                                </span>
                            </div>
                        );
                    })}
                </div>
            </div>
        );
    }

    return (
        <div
            data-surface={palette.isDark ? 'dark' : 'light'}
            className="api-code-surface max-h-[460px] overflow-auto rounded-lg border py-3 font-mono text-xs leading-relaxed"
            style={{ color: palette.text, backgroundColor: palette.bg, borderColor: palette.border }}
        >
            <div className={wrapLines ? 'w-full' : 'min-w-max'}>
                {lines.map((line, idx) => (
                    <div key={idx} className={`flex px-3 ${palette.rowHoverClass}`}>
                        <span
                            aria-hidden="true"
                            className="select-none w-10 pr-3 text-right shrink-0"
                            style={{ color: palette.gutter }}
                        >
                            {idx + 1}
                        </span>
                        <span
                            className={
                                wrapLines
                                    ? 'flex-1 min-w-0 whitespace-pre-wrap break-all'
                                    : 'flex-1 whitespace-pre'
                            }
                            style={{ color: palette.text }}
                        >
                            {enableHighlight ? highlightJsonLine(line, String(idx), palette) : line || '\u00a0'}
                        </span>
                    </div>
                ))}
            </div>
        </div>
    );
});

function JsonTreeNode({
    name,
    value,
    path,
    depth,
    palette,
    onPickEnvField,
}: {
    name: string;
    value: unknown;
    path: string;
    depth: number;
    palette: CodeSurfacePalette;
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
                ? palette.nullColor
                : typeof value === 'string'
                  ? palette.string
                  : typeof value === 'boolean'
                    ? palette.boolean
                    : palette.number;
        const scalarString = value === null || value === undefined ? '' : String(value);

        return (
            <div className={`group flex items-start justify-between gap-2 rounded px-2 py-1 ${palette.rowHoverClass}`}>
                <div className="min-w-0 flex-1 font-mono text-xs break-all">
                    {name && (
                        <>
                            <span style={{ color: palette.key }}>{JSON.stringify(name)}</span>
                            <span style={{ color: palette.colon }}>: </span>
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
                            className={`rounded px-1.5 py-0.5 text-[10px] ${palette.isDark ? 'hover:bg-white/10' : 'hover:bg-slate-200/70'}`}
                            style={{ color: palette.muted }}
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
                                className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-sans text-[10px] font-medium"
                                style={{
                                    color: palette.isDark ? '#6ee7b7' : '#047857',
                                    backgroundColor: palette.isDark ? 'rgba(16, 185, 129, 0.15)' : '#ecfdf5',
                                    borderColor: palette.isDark ? 'rgba(16, 185, 129, 0.4)' : '#a7f3d0',
                                }}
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
                className={`flex w-full items-center gap-1 rounded px-1.5 py-1 text-left font-mono text-xs ${palette.rowHoverClass}`}
            >
                {open ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" style={{ color: palette.colon }} />
                ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" style={{ color: palette.colon }} />
                )}
                {name && (
                    <>
                        <span style={{ color: palette.key }}>{JSON.stringify(name)}</span>
                        <span style={{ color: palette.colon }}>: </span>
                    </>
                )}
                <span style={{ color: palette.colon }}>{summary}</span>
            </button>
            {open && (
                <div className={`ml-4 border-l pl-2 ${palette.treeBorderClass}`}>
                    {entries.length === 0 ? (
                        <div className="px-2 py-0.5 font-mono text-xs" style={{ color: palette.gutter }}>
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
                                    palette={palette}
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

export const InteractiveJsonTree = React.memo(function InteractiveJsonTree({
    data,
    surfaceBg = DEFAULT_RESPONSE_BG,
    onPickEnvField,
}: {
    data: unknown;
    surfaceBg?: string;
    onPickEnvField?: (field: { path: string; keyName: string; value: string }) => void;
}) {
    const palette = useMemo(() => getCodeSurfacePalette(surfaceBg), [surfaceBg]);
    return (
        <div
            data-surface={palette.isDark ? 'dark' : 'light'}
            className="api-code-surface max-h-[460px] overflow-auto rounded-lg border p-3"
            style={{ color: palette.text, backgroundColor: palette.bg, borderColor: palette.border }}
        >
            <JsonTreeNode name="" value={data} path="" depth={0} palette={palette} onPickEnvField={onPickEnvField} />
        </div>
    );
});
