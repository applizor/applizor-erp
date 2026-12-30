'use client';

/**
 * Sanitized documentation viewer + Rich Text (and Markdown source) editor
 * used across the API workspace (request docs tab, collection/folder docs,
 * standalone doc pages).
 *
 * - Supports legacy Markdown (`renderMarkdown`) AND rich HTML (`RichTextEditor`)
 *   with DOMPurify sanitization on both paths (XSS defense in depth).
 */
import { useEffect, useId, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import { FileText, Pencil, Save, X } from 'lucide-react';
import RichTextEditor from '@/components/ui/RichTextEditor';
import { apiErrorMessage } from '@/lib/api/api-workspace';
import { renderMarkdown } from './markdown';

/** Tailwind arbitrary-variant prose styling (no typography plugin in this project). */
const PROSE_CLASSES = [
    'text-sm leading-relaxed text-slate-700 break-words',
    '[&_h1]:text-lg [&_h1]:font-semibold [&_h1]:tracking-tight [&_h1]:text-slate-900 [&_h1]:mt-4 [&_h1]:mb-2',
    '[&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-slate-900 [&_h2]:mt-4 [&_h2]:mb-2',
    '[&_h3]:text-sm [&_h3]:font-bold [&_h3]:text-slate-900 [&_h3]:mt-3 [&_h3]:mb-1',
    '[&_h4]:text-sm [&_h4]:font-bold [&_h4]:text-slate-800 [&_h4]:mt-3 [&_h4]:mb-1',
    '[&_p]:my-2',
    '[&_a]:text-primary-600 [&_a]:underline [&_a]:underline-offset-2',
    '[&_strong]:font-bold [&_strong]:text-slate-900',
    '[&_ul]:list-disc [&_ul]:pl-5 [&_ul]:my-2',
    '[&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:my-2',
    '[&_li]:my-0.5',
    '[&_code]:font-mono [&_code]:text-[12px] [&_code]:bg-slate-100 [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded',
    '[&_pre]:bg-slate-900 [&_pre]:text-white [&_pre]:p-3 [&_pre]:rounded-md [&_pre]:overflow-x-auto [&_pre]:my-2',
    '[&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-inherit',
    '[&_blockquote]:border-l-2 [&_blockquote]:border-slate-300 [&_blockquote]:pl-3 [&_blockquote]:text-slate-500 [&_blockquote]:my-2',
    '[&_hr]:my-4 [&_hr]:border-slate-200',
    '[&_del]:line-through [&_del]:text-slate-400',
    '[&_table]:w-full [&_table]:border-collapse [&_table]:my-3 [&_th]:border [&_th]:border-slate-200 [&_th]:bg-slate-50 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_th]:text-xs [&_td]:border [&_td]:border-slate-200 [&_td]:px-2.5 [&_td]:py-1.5 [&_td]:text-xs',
].join(' ');

const HTML_CONTENT_REGEX = /^\s*<(?:p|h[1-6]|ul|ol|li|blockquote|pre|code|strong|em|b|i|u|table|thead|tbody|tr|th|td|a|div|span|br|hr|img)\b[^>]*>/i;

function isRichHtmlContent(content: string): boolean {
    return HTML_CONTENT_REGEX.test(content) || /<\/(?:p|h[1-6]|ul|ol|div|table|blockquote|pre)>/i.test(content);
}

export function hasMeaningfulDocContent(content: string): boolean {
    if (!content || !content.trim()) return false;
    if (!isRichHtmlContent(content)) return true;
    const stripped = content
        .replace(/<img\b[^>]*>/gi, 'img')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .trim();
    return stripped.length > 0;
}

export function MarkdownView({ markdown, className = '' }: { markdown: string; className?: string }) {
    const [mounted, setMounted] = useState(false);

    useEffect(() => setMounted(true), []);

    const html = useMemo(() => {
        if (!mounted) return '';
        const source = markdown || '';
        const raw = isRichHtmlContent(source) ? source : renderMarkdown(source);
        return DOMPurify.sanitize(raw, { USE_PROFILES: { html: true } });
    }, [markdown, mounted]);

    if (!mounted) {
        // Same box on server and first client paint (no hydration mismatch).
        return <div className={`h-5 w-2/3 animate-pulse rounded bg-slate-100 ${className}`} aria-hidden="true" />;
    }

    return <div className={`${PROSE_CLASSES} ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

export interface MarkdownDocPanelProps {
    /** Heading shown above the viewer/editor. */
    title: string;
    markdown: string;
    /** edit+ access on the owning node (or project update for standalone docs). */
    canEdit: boolean;
    /** Persists the next documentation string. Rejections surface inline. */
    onSave: (next: string) => Promise<void>;
    emptyLabel?: string;
    placeholder?: string;
    /** Shown above the panel (e.g. when the read endpoint is not available yet). */
    notice?: string;
    className?: string;
}

export function MarkdownDocPanel({
    title,
    markdown,
    canEdit,
    onSave,
    emptyLabel = 'No documentation yet.',
    placeholder = 'Write documentation (headings, bold, lists, tables, links, code)…',
    notice,
    className = '',
}: MarkdownDocPanelProps) {
    const editorId = useId();
    const helpId = `${editorId}-help`;
    const [editing, setEditing] = useState(false);
    const [editorMode, setEditorMode] = useState<'rich' | 'markdown'>('rich');
    const [previewSplit, setPreviewSplit] = useState(false);
    const [draft, setDraft] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Parent value changed (e.g. refetch) -> leave stale drafts alone while editing.
    useEffect(() => {
        if (!editing) setDraft(markdown);
    }, [markdown, editing]);

    const startEditing = () => {
        setDraft(markdown);
        setEditorMode('rich');
        setPreviewSplit(false);
        setError(null);
        setEditing(true);
    };

    const handleSave = async () => {
        setSaving(true);
        setError(null);
        try {
            await onSave(hasMeaningfulDocContent(draft) ? draft : '');
            setEditing(false);
        } catch (saveError) {
            setError(apiErrorMessage(saveError, 'Failed to save documentation'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <section className={`ent-card p-4 md:p-5 ${className}`} aria-label={title}>
            <div className="mb-3 flex items-center justify-between gap-3">
                <h3 className="text-[11px] font-semibold text-slate-500">{title}</h3>
                {canEdit && !editing && (
                    <button
                        type="button"
                        onClick={startEditing}
                        className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[10px] font-semibold text-primary-600 transition-colors hover:bg-primary-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                    >
                        <Pencil size={12} aria-hidden="true" /> Edit
                    </button>
                )}
            </div>

            {notice && (
                <p className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                    {notice}
                </p>
            )}

            {editing ? (
                <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <label htmlFor={editorId} className="text-xs font-medium text-slate-600">
                            Documentation Editor
                        </label>
                        <div className="flex items-center gap-1.5">
                            <div className="inline-flex rounded-lg border border-slate-900/[0.08] bg-slate-100/80 p-0.5 text-xs">
                                <button
                                    type="button"
                                    onClick={() => setEditorMode('rich')}
                                    className={`px-2.5 py-1 rounded-md transition-colors ${
                                        editorMode === 'rich' ? 'bg-[#111827] text-white font-medium shadow-sm' : 'text-slate-600 hover:text-slate-900'
                                    }`}
                                >
                                    Rich Text
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setEditorMode('markdown')}
                                    className={`px-2.5 py-1 rounded-md transition-colors ${
                                        editorMode === 'markdown' ? 'bg-[#111827] text-white font-medium shadow-sm' : 'text-slate-600 hover:text-slate-900'
                                    }`}
                                >
                                    Markdown Source
                                </button>
                            </div>
                            {editorMode === 'markdown' && (
                                <button
                                    type="button"
                                    onClick={() => setPreviewSplit((v) => !v)}
                                    className="rounded-lg border border-slate-900/[0.08] bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                    {previewSplit ? 'Editor Only' : 'Split Preview'}
                                </button>
                            )}
                        </div>
                    </div>

                    {editorMode === 'rich' ? (
                        <div className="min-h-[260px]">
                            <RichTextEditor
                                value={draft}
                                onChange={setDraft}
                                placeholder={placeholder}
                                showPostButton={false}
                                className="min-h-[260px]"
                            />
                        </div>
                    ) : (
                        <div className={previewSplit ? 'grid grid-cols-1 lg:grid-cols-2 gap-3' : ''}>
                            <textarea
                                id={editorId}
                                value={draft}
                                onChange={(event) => setDraft(event.target.value)}
                                placeholder={placeholder}
                                className="ent-textarea min-h-[240px] w-full font-mono text-xs"
                                aria-describedby={helpId}
                            />
                            {previewSplit && (
                                <div className="min-h-[240px] rounded-xl border border-slate-900/[0.08] bg-white/70 p-3.5 overflow-auto">
                                    {draft.trim() ? <MarkdownView markdown={draft} /> : <p className="text-xs text-slate-400">Preview appears here…</p>}
                                </div>
                            )}
                        </div>
                    )}

                    <p id={helpId} className="text-xs text-slate-500">
                        {editorMode === 'rich'
                            ? 'Rich text formatting, headings, tables, code blocks, links, and images supported (Markdown shortcuts also work).'
                            : 'Markdown supported (headings, bold, links, code blocks, lists)'}
                    </p>
                    {error && (
                        <p className="text-xs font-medium text-rose-600" role="alert">
                            {error}
                        </p>
                    )}
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={handleSave}
                            disabled={saving}
                            className="btn-primary inline-flex items-center gap-1.5 !py-1.5 !px-3.5 text-xs whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-60"
                        >
                            <Save size={12} aria-hidden="true" /> {saving ? 'Saving…' : 'Save'}
                        </button>
                        <button
                            type="button"
                            onClick={() => setEditing(false)}
                            disabled={saving}
                            className="btn-secondary inline-flex items-center gap-1.5 !py-1.5 !px-3.5 text-xs whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-60"
                        >
                            <X size={12} aria-hidden="true" /> Cancel
                        </button>
                    </div>
                </div>
            ) : hasMeaningfulDocContent(markdown) ? (
                <MarkdownView markdown={markdown} />
            ) : (
                <div className="flex items-center gap-2 rounded-md border border-dashed border-slate-200 px-3 py-4 text-xs font-medium text-slate-400">
                    <FileText size={14} aria-hidden="true" /> {emptyLabel}
                </div>
            )}
        </section>
    );
}
