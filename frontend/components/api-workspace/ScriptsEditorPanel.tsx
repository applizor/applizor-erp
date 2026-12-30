'use client';

/**
 * Shared Postman-compatible Scripts Editor (`Before request` & `After response`).
 * Used inside `RequestEditor` as well as Collection/Folder detail views.
 */

import React, { useState } from 'react';
import { Code2, Eraser, Info, Save, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { ApiInheritedScriptNode, ApiScripts } from '@/lib/api/api-workspace';
import { getCodeSurfacePalette, useResponseSurfaceBg } from './ResponseJsonView';

type ScriptPhase = 'preRequest' | 'postResponse';

interface SnippetItem {
    id: string;
    label: string;
    code: string;
}

const PRE_REQUEST_SNIPPETS: SnippetItem[] = [
    {
        id: 'pre-header',
        label: 'Set dynamic header',
        code: 'pm.request.headers.upsert({ key: "X-Request-Timestamp", value: String(Date.now()) });',
    },
    {
        id: 'pre-get-env',
        label: 'Read env variable',
        code: 'const token = pm.environment.get("token");\nconsole.log("Active token present:", Boolean(token));',
    },
    {
        id: 'pre-set-env',
        label: 'Set UUID in env',
        code: 'pm.environment.set("requestId", pm.variables.replaceIn("{{$guid}}"));',
    },
    {
        id: 'pre-log',
        label: 'Log request URL',
        code: 'console.log(pm.request.method, pm.request.url);',
    },
];

const POST_RESPONSE_SNIPPETS: SnippetItem[] = [
    {
        id: 'post-bearer-token',
        label: 'Save token -> Env ("Bearer " + token)',
        code: 'const response = pm.response.json();\nif (response && response.token) {\n  pm.environment.set("token", "Bearer " + response.token);\n}',
    },
    {
        id: 'post-multi-fields',
        label: 'Save multiple fields -> Env',
        code: 'const response = pm.response.json();\nif (response && response.token) {\n  pm.environment.set("token", "Bearer " + response.token);\n}\nif (response && response.username) {\n  pm.environment.set("username", response.username);\n}',
    },
    {
        id: 'post-set-env',
        label: 'Set env variable',
        code: 'pm.environment.set("variable_key", "variable_value");',
    },
    {
        id: 'post-set-col',
        label: 'Set collection variable',
        code: 'pm.collectionVariables.set("variable_key", "variable_value");',
    },
    {
        id: 'post-status-200',
        label: 'Status code is 200',
        code: 'pm.test("Status code is 200", function () {\n  pm.response.to.have.status(200);\n});',
    },
    {
        id: 'post-json-check',
        label: 'Assert JSON has token',
        code: 'pm.test("Response has token", function () {\n  const data = pm.response.json();\n  pm.expect(data.token).to.be.a("string");\n});',
    },
    {
        id: 'post-log',
        label: 'Console log JSON',
        code: 'console.log("Response:", pm.response.json());',
    },
];

export interface ScriptsEditorPanelProps {
    value: ApiScripts;
    onChange: (next: ApiScripts) => void;
    disabled?: boolean;
    inheritedScripts?: ApiInheritedScriptNode[];
    onSave?: () => void | Promise<void>;
    saving?: boolean;
    title?: string;
}

export function ScriptsEditorPanel({
    value,
    onChange,
    disabled = false,
    inheritedScripts = [],
    onSave,
    saving = false,
    title,
}: ScriptsEditorPanelProps) {
    const [phase, setPhase] = useState<ScriptPhase>(() =>
        !value?.postResponse && value?.preRequest ? 'preRequest' : 'postResponse'
    );
    const [showSnippets, setShowSnippets] = useState(true);
    const [surfaceBg] = useResponseSurfaceBg();
    const surfacePalette = getCodeSurfacePalette(surfaceBg);

    const hasPre = Boolean(value?.preRequest?.trim());
    const hasPost = Boolean(value?.postResponse?.trim());
    const currentCode = phase === 'preRequest' ? (value?.preRequest ?? '') : (value?.postResponse ?? '');
    const snippets = phase === 'preRequest' ? PRE_REQUEST_SNIPPETS : POST_RESPONSE_SNIPPETS;

    const updateCode = (nextText: string) => {
        if (disabled) return;
        onChange({
            preRequest: value?.preRequest ?? '',
            postResponse: value?.postResponse ?? '',
            [phase]: nextText,
        });
    };

    const insertSnippet = (snippetCode: string) => {
        if (disabled) return;
        const base = currentCode.trimEnd();
        const combined = base ? `${base}\n\n${snippetCode}` : snippetCode;
        updateCode(combined);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === 'Tab') {
            e.preventDefault();
            const target = e.currentTarget;
            const start = target.selectionStart;
            const end = target.selectionEnd;
            const nextVal = `${currentCode.slice(0, start)}  ${currentCode.slice(end)}`;
            updateCode(nextVal);
            requestAnimationFrame(() => {
                target.selectionStart = target.selectionEnd = start + 2;
            });
        }
    };

    const inheritedForPhase = inheritedScripts.filter((node) =>
        phase === 'preRequest' ? Boolean(node.scripts?.preRequest?.trim()) : Boolean(node.scripts?.postResponse?.trim())
    );

    return (
        <div className="space-y-3">
            {/* Header & Phase Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                    {title && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 mr-1">
                            <Code2 className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                            {title}
                        </span>
                    )}
                    <div className="inline-flex rounded-lg border border-slate-900/[0.08] bg-slate-100/80 p-0.5 text-xs" role="tablist" aria-label="Script execution phase">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={phase === 'preRequest'}
                            onClick={() => setPhase('preRequest')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md transition-colors ${
                                phase === 'preRequest'
                                    ? 'bg-[#111827] text-white font-medium shadow-sm'
                                    : 'text-slate-600 hover:text-slate-900'
                            }`}
                        >
                            <span>Before request</span>
                            {hasPre && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-label="Has pre-request script" />}
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={phase === 'postResponse'}
                            onClick={() => setPhase('postResponse')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md transition-colors ${
                                phase === 'postResponse'
                                    ? 'bg-[#111827] text-white font-medium shadow-sm'
                                    : 'text-slate-600 hover:text-slate-900'
                            }`}
                        >
                            <span>After response</span>
                            {hasPost && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-label="Has post-response script" />}
                        </button>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setShowSnippets((s) => !s)}
                    >
                        <Sparkles className="h-3.5 w-3.5 mr-1 text-amber-500" aria-hidden="true" />
                        Snippets
                    </Button>
                    {!disabled && currentCode.trim().length > 0 && (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => updateCode('')}
                            title="Clear script"
                        >
                            <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                    )}
                    {onSave && !disabled && (
                        <Button type="button" size="sm" onClick={onSave} disabled={saving}>
                            <Save className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
                            {saving ? 'Saving...' : 'Save Scripts'}
                        </Button>
                    )}
                </div>
            </div>

            {inheritedForPhase.length > 0 && (
                <div className="rounded-lg border border-blue-200/80 bg-blue-50/70 px-3 py-2 text-[11px] text-blue-900 flex items-center gap-2">
                    <Info className="h-3.5 w-3.5 text-blue-600 shrink-0" aria-hidden="true" />
                    <span>
                        Also runs parent {phase === 'preRequest' ? 'Before request' : 'After response'} scripts from:{' '}
                        <strong>{inheritedForPhase.map((n) => `${n.scope} "${n.name}"`).join(' → ')}</strong>
                    </span>
                </div>
            )}

            {/* Code + Snippets layout */}
            <div className={`grid gap-3 ${showSnippets ? 'grid-cols-1 lg:grid-cols-3' : 'grid-cols-1'}`}>
                <div className={`${showSnippets ? 'lg:col-span-2' : ''} space-y-1.5`}>
                    <textarea
                        value={currentCode}
                        disabled={disabled}
                        onChange={(e) => updateCode(e.target.value)}
                        onKeyDown={handleKeyDown}
                        spellCheck={false}
                        aria-label={phase === 'preRequest' ? 'Before request JavaScript' : 'After response JavaScript'}
                        placeholder={
                            phase === 'preRequest'
                                ? '// Runs before the HTTP request is sent\npm.request.headers.upsert({ key: "X-Timestamp", value: String(Date.now()) });'
                                : '// Runs automatically after response arrives (e.g. save token to Env)\nconst response = pm.response.json();\npm.environment.set("token", "Bearer " + response.token);'
                        }
                        style={{
                            backgroundColor: surfacePalette.bg,
                            color: surfacePalette.text,
                            borderColor: surfacePalette.border,
                        }}
                        className="api-code-surface w-full min-h-[210px] rounded-lg border p-3.5 font-mono text-xs leading-relaxed placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-400/50"
                    />
                    <div className="flex items-center justify-between text-[11px] text-slate-500 px-0.5">
                        <span>
                            Supports <code className="font-mono">pm.environment.set()</code>, <code className="font-mono">pm.collectionVariables.set()</code>, <code className="font-mono">pm.response.json()</code>, <code className="font-mono">pm.test()</code>, <code className="font-mono">console.log()</code>
                        </span>
                        <span className="font-mono">{currentCode.length.toLocaleString()} chars</span>
                    </div>
                </div>

                {showSnippets && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                            Quick Snippets ({phase === 'preRequest' ? 'Before request' : 'After response'})
                        </p>
                        <div className="space-y-1.5 max-h-[210px] overflow-y-auto pr-0.5">
                            {snippets.map((snip) => (
                                <button
                                    key={snip.id}
                                    type="button"
                                    disabled={disabled}
                                    onClick={() => insertSnippet(snip.code)}
                                    className="w-full text-left rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-700 hover:border-[#111827]/30 hover:bg-slate-50 transition-colors disabled:opacity-50"
                                >
                                    <span className="font-medium block truncate">{snip.label}</span>
                                    <code className="block truncate text-[10px] font-mono text-slate-400 mt-0.5">
                                        {snip.code.split('\n')[0]}
                                    </code>
                                </button>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
