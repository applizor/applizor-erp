'use client';

import React from 'react';
import { X } from 'lucide-react';
import type { ApiOpenRequestTab, ApiWorkspaceSelection } from '@/lib/api/api-workspace-session';

const METHOD_TEXT: Record<string, string> = {
    GET: 'text-emerald-600',
    POST: 'text-blue-600',
    PUT: 'text-amber-600',
    PATCH: 'text-violet-600',
    DELETE: 'text-rose-600',
    HEAD: 'text-slate-500',
    OPTIONS: 'text-slate-500',
};

const ACTIVE_METHOD_TEXT: Record<string, string> = {
    GET: 'text-emerald-300',
    POST: 'text-sky-300',
    PUT: 'text-amber-300',
    PATCH: 'text-violet-300',
    DELETE: 'text-rose-300',
    HEAD: 'text-slate-300',
    OPTIONS: 'text-slate-300',
};

export interface ApiRequestTabsBarProps {
    tabs: ApiOpenRequestTab[];
    selection: ApiWorkspaceSelection;
    onSelectTab: (id: string) => void;
    onCloseTab: (id: string) => void;
    onCloseAllTabs?: () => void;
}

export const ApiRequestTabsBar = React.memo(function ApiRequestTabsBar({
    tabs,
    selection,
    onSelectTab,
    onCloseTab,
    onCloseAllTabs,
}: ApiRequestTabsBarProps) {
    if (tabs.length === 0) return null;

    return (
        <div className="flex items-center justify-between gap-2 pb-1">
            <div className="flex items-center gap-1.5 overflow-x-auto min-w-0 flex-1 py-0.5" role="tablist" aria-label="Open API requests">
                {tabs.map((t) => {
                    const active = selection?.kind === 'request' && selection.id === t.id;
                    const methodUpper = (t.method || 'GET').toUpperCase();
                    const methodColor = active
                        ? (ACTIVE_METHOD_TEXT[methodUpper] ?? 'text-slate-300')
                        : (METHOD_TEXT[methodUpper] ?? 'text-slate-600');
                    return (
                        <div
                            key={t.id}
                            role="presentation"
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs shrink-0 transition-colors ${
                                active
                                    ? 'border-[#111827] bg-[#111827] text-white font-medium shadow-sm'
                                    : 'border-slate-900/[0.08] bg-white/85 text-slate-600 hover:bg-white hover:text-slate-900'
                            }`}
                        >
                            <button
                                type="button"
                                role="tab"
                                aria-selected={active}
                                onClick={() => onSelectTab(t.id)}
                                onAuxClick={(e) => {
                                    if (e.button === 1) {
                                        e.preventDefault();
                                        onCloseTab(t.id);
                                    }
                                }}
                                className="inline-flex items-center gap-1.5 focus:outline-none"
                                title={`${methodUpper} ${t.name}`}
                            >
                                <span className={`font-mono text-[10px] font-bold ${methodColor}`}>{methodUpper}</span>
                                <span className="max-w-[140px] truncate">{t.name}</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => onCloseTab(t.id)}
                                aria-label={`Close tab ${t.name}`}
                                className={`rounded p-0.5 transition-colors ${
                                    active
                                        ? 'text-slate-300 hover:bg-white/15 hover:text-white'
                                        : 'text-slate-400 hover:bg-slate-200/70 hover:text-slate-700'
                                }`}
                            >
                                <X className="h-3 w-3" aria-hidden="true" />
                            </button>
                        </div>
                    );
                })}
            </div>

            {onCloseAllTabs && tabs.length > 1 && (
                <button
                    type="button"
                    onClick={onCloseAllTabs}
                    className="shrink-0 rounded-md px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors"
                    title="Close all open tabs"
                >
                    Close all
                </button>
            )}
        </div>
    );
});
