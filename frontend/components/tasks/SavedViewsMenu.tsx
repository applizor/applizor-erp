'use client';

/**
 * SavedViewsMenu — save / apply / delete named task filter sets.
 *
 * Owns the saved-views list (`/api/saved-views`: own views + company-shared),
 * the "Save view" dialog and the dropdown. Filter state itself stays in the
 * board: `onApply` hands the stored filters back to the same state setters.
 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
    Bookmark, BookmarkPlus, Check, ChevronDown, Loader2, RefreshCw, Trash2, Users,
} from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { savedViewsApi, type SavedView } from '@/lib/api/saved-views';

const MAX_NAME_LENGTH = 100;

interface SavedViewsMenuProps {
    /** Current filter state, persisted as-is in the saved view. */
    filters: Record<string, unknown>;
    /** Whether at least one filter is active (enables "Save view"). */
    canSave: boolean;
    /** Apply a stored filter set to the board. */
    onApply: (filters: Record<string, unknown>, viewId: string) => void;
    /** View id from `?view=<id>`, highlighted and auto-applied once loaded. */
    activeViewId?: string | null;
}

export function SavedViewsMenu({ filters, canSave, onApply, activeViewId }: SavedViewsMenuProps) {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const { user } = useAuth();
    const toast = useToast();
    const { confirm } = useConfirm();

    const [views, setViews] = useState<SavedView[] | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);

    const [open, setOpen] = useState(false);
    const [deletingId, setDeletingId] = useState<string | null>(null);

    const [saveOpen, setSaveOpen] = useState(false);
    const [name, setName] = useState('');
    const [shared, setShared] = useState(false);
    const [nameError, setNameError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    const menuRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const nameInputRef = useRef<HTMLInputElement>(null);

    const menuId = useId();
    const nameId = useId();
    const nameErrorId = useId();
    const sharedHintId = useId();

    const loadViews = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const list = await savedViewsApi.list();
            setViews(Array.isArray(list) ? list : []);
        } catch (error: any) {
            setLoadError(error?.response?.data?.error || 'Failed to load saved views');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadViews();
    }, [loadViews]);

    // Close the dropdown on outside click / Escape (focus returns to trigger).
    useEffect(() => {
        if (!open) return;
        const handlePointerDown = (event: MouseEvent) => {
            if (menuRef.current && !menuRef.current.contains(event.target as Node)) setOpen(false);
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setOpen(false);
                triggerRef.current?.focus();
            }
        };
        document.addEventListener('mousedown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [open]);

    // Task views only: the endpoint returns every entity of the company.
    const taskViews = useMemo(() => (views ?? []).filter((view) => view.entity === 'tasks'), [views]);
    const myViews = useMemo(() => taskViews.filter((view) => view.userId === user?.id), [taskViews, user?.id]);
    const sharedViews = useMemo(
        () => taskViews.filter((view) => view.isShared && view.userId !== user?.id),
        [taskViews, user?.id]
    );

    // Deep link: ?view=<id> restores the stored filters once, after the list loads.
    const autoAppliedRef = useRef<string | null>(null);
    useEffect(() => {
        if (!activeViewId || autoAppliedRef.current === activeViewId) return;
        const match = taskViews.find((view) => view.id === activeViewId);
        if (!match) return;
        autoAppliedRef.current = activeViewId;
        onApply(match.filters ?? {}, match.id);
    }, [activeViewId, taskViews, onApply]);

    const handleApply = useCallback((view: SavedView) => {
        onApply(view.filters ?? {}, view.id);
        setOpen(false);
    }, [onApply]);

    const handleDelete = useCallback(async (view: SavedView) => {
        const ok = await confirm({
            title: 'Delete saved view',
            message: `Delete "${view.name}"? This cannot be undone.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!ok) return;
        setDeletingId(view.id);
        try {
            await savedViewsApi.remove(view.id);
            setViews((prev) => (prev ?? []).filter((v) => v.id !== view.id));
            toast.success('View deleted');
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to delete view');
        } finally {
            setDeletingId(null);
        }
    }, [confirm, toast]);

    const openSaveDialog = useCallback(() => {
        setOpen(false);
        setName('');
        setShared(false);
        setNameError(null);
        setSaveOpen(true);
    }, []);

    const handleSave = useCallback(async () => {
        const trimmed = name.trim();
        if (!trimmed) {
            setNameError('View name is required');
            nameInputRef.current?.focus();
            return;
        }
        if (trimmed.length > MAX_NAME_LENGTH) {
            setNameError(`View name must be ${MAX_NAME_LENGTH} characters or fewer`);
            nameInputRef.current?.focus();
            return;
        }
        setSaving(true);
        try {
            const created = await savedViewsApi.create({
                name: trimmed,
                entity: 'tasks',
                filters,
                isShared: shared,
            });
            setViews((prev) => [created, ...(prev ?? [])]);
            toast.success('View saved');
            setSaveOpen(false);
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to save view');
        } finally {
            setSaving(false);
        }
    }, [name, filters, shared, toast]);

    const mutedText = isGlass ? 'text-[color:var(--glass-text-muted)]' : 'text-slate-400';
    const strongText = isGlass ? 'text-[color:var(--glass-text)]' : 'text-slate-700';
    const rowHover = isGlass ? 'hover:bg-[color:var(--glass-input-bg)]' : 'hover:bg-slate-50';
    const secondaryButton = isGlass
        ? 'glass-button border text-[color:var(--glass-text)]'
        : 'bg-slate-100 hover:bg-slate-200 text-slate-500';

    const renderViewRow = (view: SavedView) => {
        const isActive = view.id === activeViewId;
        return (
            <div key={view.id} className="flex items-center gap-1 pr-1">
                <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleApply(view)}
                    aria-label={`Apply view ${view.name}`}
                    aria-current={isActive ? 'true' : undefined}
                    className={`flex-1 min-w-0 text-left px-3 py-2 text-xs font-bold flex items-center gap-2 rounded transition-colors ${rowHover} ${isActive ? (isGlass ? 'text-[color:var(--glass-accent)]' : 'text-primary-700') : strongText}`}
                >
                    <span className="truncate">{view.name}</span>
                    {view.isShared && (
                        <Users size={10} className={`shrink-0 ${mutedText}`} role="img" aria-label="Shared with everyone" />
                    )}
                    {isActive && <Check size={12} className="shrink-0" aria-hidden="true" />}
                </button>
                {view.userId === user?.id && (
                    <button
                        type="button"
                        onClick={() => void handleDelete(view)}
                        disabled={deletingId === view.id}
                        role="menuitem"
                        aria-label={`Delete view ${view.name}`}
                        className={`flex items-center justify-center h-8 w-8 rounded shrink-0 disabled:opacity-50 ${isGlass ? 'text-[color:var(--glass-text-muted)] hover:text-rose-500' : 'text-slate-400 hover:text-rose-500'} transition-colors`}
                    >
                        {deletingId === view.id
                            ? <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                            : <Trash2 size={12} aria-hidden="true" />}
                    </button>
                )}
            </div>
        );
    };

    return (
        <div className="flex items-center gap-2 flex-wrap self-start md:self-auto">
            {canSave && (
                <button
                    type="button"
                    onClick={openSaveDialog}
                    className={`px-3 py-2 text-[11.5px] font-medium rounded-lg flex items-center gap-2 transition-[background-color,color,border-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] whitespace-nowrap ${isGlass ? 'glass-button border text-[color:var(--glass-accent)]' : 'bg-[#111827] hover:bg-slate-800 text-white'}`}
                >
                    <BookmarkPlus size={14} aria-hidden="true" />
                    Save view
                </button>
            )}

            <div ref={menuRef} className="relative">
                <button
                    ref={triggerRef}
                    type="button"
                    onClick={() => setOpen((prev) => !prev)}
                    aria-haspopup="menu"
                    aria-expanded={open}
                    aria-controls={open ? menuId : undefined}
                    aria-label="Saved views"
                    className={`px-3 py-2 text-[11.5px] font-medium rounded-md flex items-center gap-2 transition-[background-color,color,border-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] whitespace-nowrap ${secondaryButton}`}
                >
                    <Bookmark size={14} aria-hidden="true" />
                    Views
                    <ChevronDown
                        size={12}
                        aria-hidden="true"
                        className={`transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${open ? 'rotate-180' : ''}`}
                    />
                </button>

                {open && (
                    <div
                        id={menuId}
                        role="menu"
                        aria-label="Saved task views"
                        className={`absolute right-0 z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-lg border shadow-xl overflow-hidden animate-fluent-popover origin-top ${isGlass ? 'glass-overlay' : 'bg-white border-slate-200'}`}
                    >
                        {loading && views === null && (
                            <div className="p-3 space-y-2" aria-busy="true" aria-label="Loading saved views">
                                {[0, 1, 2].map((i) => (
                                    <div key={i} className={`h-8 rounded shimmer ${isGlass ? 'glass-skeleton' : ''}`} aria-hidden="true" />
                                ))}
                            </div>
                        )}

                        {loadError && !loading && (
                            <div className="p-4 text-center">
                                <p className={`text-[11px] font-bold ${strongText}`}>{loadError}</p>
                                <button
                                    type="button"
                                    onClick={() => void loadViews()}
                                    className={`mt-2 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-[11.5px] font-medium ${secondaryButton}`}
                                >
                                    <RefreshCw size={12} aria-hidden="true" /> Retry
                                </button>
                            </div>
                        )}

                        {!loadError && views !== null && taskViews.length === 0 && (
                            <div className="px-4 py-6 text-center">
                                <Bookmark size={18} className={`mx-auto mb-2 opacity-40 ${strongText}`} aria-hidden="true" />
                                <p className={`text-[11px] font-bold ${strongText}`}>No saved views yet</p>
                                <p className={`text-[10px] mt-0.5 ${mutedText}`}>Set filters, then choose “Save view”.</p>
                            </div>
                        )}

                        {taskViews.length > 0 && (
                            <div className="max-h-80 overflow-y-auto py-1">
                                {myViews.length > 0 && (
                                    <div role="group" aria-label="My views">
                                        <p className={`px-3 pt-2 pb-1 text-[11.5px] font-medium ${mutedText}`} aria-hidden="true">
                                            My views
                                        </p>
                                        {myViews.map(renderViewRow)}
                                    </div>
                                )}
                                {sharedViews.length > 0 && (
                                    <div role="group" aria-label="Shared views">
                                        <p className={`px-3 pt-2 pb-1 text-[11.5px] font-medium ${mutedText}`} aria-hidden="true">
                                            Shared
                                        </p>
                                        {sharedViews.map(renderViewRow)}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </div>

            <Dialog isOpen={saveOpen} onClose={() => setSaveOpen(false)} title="Save view" maxWidth="sm">
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        void handleSave();
                    }}
                    className="space-y-4"
                >
                    <div>
                        <label htmlFor={nameId} className={`block text-[11.5px] font-medium mb-1.5 ${mutedText}`}>
                            View name <span className="text-rose-500" aria-hidden="true">*</span>
                        </label>
                        <input
                            ref={nameInputRef}
                            id={nameId}
                            value={name}
                            onChange={(event) => {
                                setName(event.target.value);
                                if (nameError) setNameError(null);
                            }}
                            maxLength={MAX_NAME_LENGTH}
                            required
                            aria-required="true"
                            aria-invalid={nameError ? true : undefined}
                            aria-describedby={nameError ? nameErrorId : undefined}
                            placeholder="e.g. My overdue high-priority bugs"
                            className={`ent-input w-full ${isGlass ? 'glass-input' : ''} ${nameError ? 'ent-input-error' : ''}`}
                            autoFocus
                        />
                        {nameError && (
                            <p id={nameErrorId} className="mt-1 text-[10px] font-bold text-rose-500">
                                {nameError}
                            </p>
                        )}
                    </div>

                    <div>
                        <label className={`flex items-center gap-2 cursor-pointer ${isGlass ? 'text-[color:var(--glass-text)]' : 'text-slate-700'}`}>
                            <input
                                type="checkbox"
                                checked={shared}
                                onChange={(event) => setShared(event.target.checked)}
                                aria-describedby={sharedHintId}
                                className="h-4 w-4 rounded border-slate-300 accent-primary-600"
                            />
                            <span className="text-xs font-bold">Share with everyone</span>
                        </label>
                        <p id={sharedHintId} className={`mt-1 text-[10px] ${mutedText}`}>
                            Shared views are visible to all users in your company.
                        </p>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                            type="button"
                            onClick={() => setSaveOpen(false)}
                            disabled={saving}
                            className={`px-3 py-2 text-[11.5px] font-medium rounded-md disabled:opacity-50 ${isGlass ? 'glass-button border text-[color:var(--glass-text)]' : 'bg-slate-100 hover:bg-slate-200 text-slate-500'}`}
                        >
                            Cancel
                        </button>
                        <button type="submit" disabled={saving} className="btn-primary text-[10px] flex items-center gap-2 disabled:opacity-50">
                            {saving && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
                            {saving ? 'Saving…' : 'Save view'}
                        </button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}
