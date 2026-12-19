'use client';

import type { TicketSlaState } from '@/lib/api/helpdesk';

/**
 * D6-U2b: shared SLA badge + SLA state derivation (spec §6.3 / §9.1).
 *
 * The frozen contract (§5.5) lets the server send `slaState` on summaries and
 * `sla.state` on the detail. When those serializers are not present yet, the
 * raw SLA timestamps are already part of the ticket payload, so
 * `resolveSlaState` falls back to the exact §6.3 rule instead of inventing a
 * new field. Server-provided state always wins when it exists.
 */

export interface SlaTicketLike {
    status?: string | null;
    slaState?: string | null;
    sla?: { state?: string | null } | null;
    firstResponseDueAt?: string | null;
    resolutionDueAt?: string | null;
    firstRespondedAt?: string | null;
    firstResponseBreachedAt?: string | null;
    resolutionBreachedAt?: string | null;
}

const SLA_STATES: TicketSlaState[] = ['breached', 'on_track', 'met', 'none'];

export const isSlaState = (value: unknown): value is TicketSlaState =>
    typeof value === 'string' && (SLA_STATES as string[]).includes(value);

const toDate = (value?: string | null): Date | null => {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
};

/** §6.3 slaState algorithm, mirroring the backend helper 1:1. */
export function computeSlaState(ticket: SlaTicketLike, now: Date = new Date()): TicketSlaState {
    const resolutionDueAt = toDate(ticket.resolutionDueAt);
    const firstResponseDueAt = toDate(ticket.firstResponseDueAt);
    const breached = Boolean(ticket.firstResponseBreachedAt || ticket.resolutionBreachedAt);
    const resolved = ticket.status === 'resolved' || ticket.status === 'closed';

    if (!resolutionDueAt) return 'none';
    if (resolved) return breached ? 'breached' : 'met';
    if (breached) return 'breached';
    if (resolutionDueAt < now) return 'breached';
    if (firstResponseDueAt && !ticket.firstRespondedAt && firstResponseDueAt < now) return 'breached';
    return 'on_track';
}

/** Contract state first (`sla.state` / `slaState`), otherwise the §6.3 rule. */
export function resolveSlaState(ticket: SlaTicketLike): TicketSlaState {
    const serverState = ticket.sla?.state ?? ticket.slaState;
    if (isSlaState(serverState)) return serverState;
    return computeSlaState(ticket);
}

const SLA_BADGE_STYLES: Record<Exclude<TicketSlaState, 'none'>, string> = {
    breached: 'border-rose-200 bg-rose-50 text-rose-700',
    on_track: 'border-slate-200 bg-slate-100 text-slate-600',
    met: 'border-emerald-200 bg-emerald-50 text-emerald-700',
};

const SLA_BADGE_LABELS: Record<Exclude<TicketSlaState, 'none'>, string> = {
    breached: 'Breached',
    on_track: 'On track',
    met: 'Met',
};

interface SlaBadgeProps {
    state?: string | null;
    className?: string;
}

/**
 * SLA pill: token background + dot + text label (never color-only).
 * `none` (no SLA clock) renders nothing - §9.1 says the badge is hidden.
 */
export function SlaBadge({ state, className = '' }: SlaBadgeProps) {
    if (!isSlaState(state) || state === 'none') return null;

    return (
        <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${SLA_BADGE_STYLES[state]} ${className}`}
        >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
            {SLA_BADGE_LABELS[state]}
        </span>
    );
}

export default SlaBadge;
