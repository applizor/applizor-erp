/**
 * D8 CRM deals - pipeline stage constants (§2.2 of
 * docs/superpowers/specs/2026-12-19-crm-deals-pipeline.md).
 *
 * Keep in sync with the backend constant `DEAL_STAGES` in
 * `backend/src/utils/deal.ts`. Array order is the kanban column order and the
 * metrics `byStage` order.
 */

export const DEAL_STAGES = [
    {
        key: 'qualification',
        label: 'Qualification',
        /** Chip/badge classes; hue family mirrors the lead kanban stage colors. */
        chipClass: 'bg-primary-50 text-primary-700 border-primary-100',
    },
    {
        key: 'proposal',
        label: 'Proposal',
        chipClass: 'bg-amber-50 text-amber-700 border-amber-100',
    },
    {
        key: 'negotiation',
        label: 'Negotiation',
        chipClass: 'bg-violet-50 text-violet-700 border-violet-100',
    },
    {
        key: 'won',
        label: 'Won',
        chipClass: 'bg-emerald-50 text-emerald-700 border-emerald-100',
    },
    {
        key: 'lost',
        label: 'Lost',
        chipClass: 'bg-rose-50 text-rose-700 border-rose-100',
    },
] as const;

/** Closed set of stage keys: `qualification | proposal | negotiation | won | lost`. */
export type DealStage = (typeof DEAL_STAGES)[number]['key'];

/** `won`/`lost` close a deal; every other stage is open (or a reopen). */
export const isClosedStage = (stage: string | null | undefined): boolean =>
    stage === 'won' || stage === 'lost';
