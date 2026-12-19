'use client';

import { AlertTriangle, Mail } from 'lucide-react';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmailTemplateTypeMeta } from '@/lib/api/email-templates';

export type PreviewState =
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'error'; message: string }
    | { status: 'success'; subject: string; html: string; unknownPlaceholders: string[] };

interface EmailPreviewPaneProps {
    state: PreviewState;
    /** Registry metadata for the selected type, when it is a known type. */
    meta?: EmailTemplateTypeMeta;
    /** Raw type value from the form (may be empty or a legacy value like `other`). */
    type: string;
    /** False while the registry is still loading, so an unknown type is not reported as legacy too early. */
    registryReady: boolean;
    onRetry: () => void;
}

/**
 * Right-hand preview pane (§6.3): subject line above a sandboxed iframe that
 * renders the server-composed email HTML. `sandbox=""` is mandatory: admin HTML
 * must never run scripts in the app origin.
 */
export function EmailPreviewPane({ state, meta, type, registryReady, onRetry }: EmailPreviewPaneProps) {
    const isLegacy = registryReady && type !== '' && !meta;

    return (
        <section className="ent-card space-y-3 p-4 md:p-6" aria-label="Email preview">
            <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">
                    <Mail size={12} aria-hidden="true" />
                    Preview
                </h2>
                {state.status === 'loading' && (
                    <span className="text-[9px] font-black uppercase tracking-widest text-slate-400" role="status">
                        Rendering…
                    </span>
                )}
            </div>

            {meta?.status === 'reserved' && (
                <div className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] font-semibold text-sky-800">
                    No email sender uses this template yet; edits will not change outgoing mail.
                </div>
            )}

            {isLegacy ? (
                <p className="rounded-md border border-dashed border-slate-200 px-3 py-8 text-center text-xs font-medium text-slate-500">
                    Preview is not available for legacy type &apos;{type}&apos;.
                </p>
            ) : state.status === 'idle' ? (
                <div className="flex h-[480px] items-center justify-center rounded-md border border-dashed border-slate-200 px-4 text-center text-xs font-medium text-slate-400 lg:h-[600px]">
                    Start typing to see a preview
                </div>
            ) : state.status === 'loading' ? (
                <div className="space-y-2" role="status" aria-label="Loading preview">
                    <Skeleton className="h-4 w-1/3" />
                    <Skeleton className="h-[480px] w-full lg:h-[600px]" />
                </div>
            ) : state.status === 'error' ? (
                <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-4 text-center" role="alert">
                    <p className="text-[11px] font-bold text-rose-700">{state.message}</p>
                    <button
                        type="button"
                        onClick={onRetry}
                        className="mt-2 rounded-md border border-rose-200 bg-white px-3 py-1.5 text-[9px] font-black uppercase tracking-widest text-rose-600 transition-colors hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                    >
                        Retry
                    </button>
                </div>
            ) : (
                <>
                    <div className="min-w-0">
                        <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Subject</p>
                        <p className="truncate text-xs font-bold text-slate-900" title={state.subject}>
                            {state.subject || '—'}
                        </p>
                    </div>
                    {state.unknownPlaceholders.length > 0 && (
                        <div
                            role="status"
                            className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-800"
                        >
                            <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                            <span>
                                Unknown variables:{' '}
                                {state.unknownPlaceholders.map((key) => `{{${key}}}`).join(', ')} — they will
                                appear literally in the email.
                            </span>
                        </div>
                    )}
                    <iframe
                        srcDoc={state.html}
                        sandbox=""
                        title="Email preview"
                        className="h-[480px] w-full rounded-md border border-slate-200 bg-white lg:h-[600px]"
                    />
                </>
            )}
        </section>
    );
}
