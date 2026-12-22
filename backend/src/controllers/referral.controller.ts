import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { PermissionService } from '../services/permission.service';

// D12-R1: employee referrals on candidates (spec §6.2).
// Permissions reuse the Recruitment module; every query is tenant-scoped
// explicitly (the Prisma extension also injects companyId, but handlers never
// rely on it alone).

export const REFERRAL_REWARD_STATUSES = ['pending', 'eligible', 'paid', 'void'] as const;
export type ReferralRewardStatus = (typeof REFERRAL_REWARD_STATUSES)[number];

const REFERRAL_MODULE = 'Recruitment';
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

export const EMPLOYEE_REFERRER_SELECT = {
    id: true,
    firstName: true,
    lastName: true,
    employeeId: true,
} as const;

/** List/detail shape: referral plus the rows the referral page renders. */
export const REFERRAL_INCLUDE = {
    candidate: {
        select: { id: true, firstName: true, lastName: true, email: true, status: true },
    },
    referringEmployee: { select: EMPLOYEE_REFERRER_SELECT },
} as const;

/** Exact referral shape locked by spec §6.2 for candidate list/get. */
export const CANDIDATE_REFERRAL_SELECT = {
    id: true,
    rewardStatus: true,
    rewardAmount: true,
    referringEmployee: { select: EMPLOYEE_REFERRER_SELECT },
} as const;

function requirePermission(user: any, action: 'read' | 'update' | 'delete', res: Response): boolean {
    if (!PermissionService.hasBasicPermission(user, REFERRAL_MODULE, action)) {
        res.status(403).json({ error: `Access denied: No ${action} rights for ${REFERRAL_MODULE}` });
        return false;
    }
    return true;
}

export function isRewardStatus(value: unknown): value is ReferralRewardStatus {
    return typeof value === 'string' && (REFERRAL_REWARD_STATUSES as readonly string[]).includes(value);
}

/**
 * rewardAmount: undefined = untouched, null = clear, otherwise a finite
 * non-negative number (numbers and plain decimal strings accepted).
 */
export function parseRewardAmount(value: unknown): { ok: boolean; value?: number | null } {
    if (value === undefined) return { ok: true, value: undefined };
    if (value === null) return { ok: true, value: null };

    let numeric: number;
    if (typeof value === 'number') {
        numeric = value;
    } else if (typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim())) {
        numeric = Number(value);
    } else {
        return { ok: false };
    }

    if (!Number.isFinite(numeric) || numeric < 0) return { ok: false };
    return { ok: true, value: numeric };
}

export type RewardTransitionResult = { ok: true } | { ok: false; error: string };

/**
 * Reward status machine (spec §6.2):
 * pending → eligible (only when the candidate is hired), eligible → paid
 * (only with rewardAmount > 0), pending|eligible → void, paid/void terminal.
 * Same-status updates are no-ops.
 */
export function validateRewardTransition(
    currentStatus: string,
    nextStatus: string,
    candidateStatus: string | null | undefined,
    rewardAmount: number | null | undefined
): RewardTransitionResult {
    if (nextStatus === currentStatus) return { ok: true };

    if (currentStatus === 'paid' || currentStatus === 'void') {
        return { ok: false, error: `Referral reward is already ${currentStatus}` };
    }

    switch (nextStatus) {
        case 'eligible':
            if (currentStatus !== 'pending') return { ok: false, error: 'Invalid reward status transition' };
            if ((candidateStatus ?? '').toLowerCase() !== 'hired') {
                return { ok: false, error: 'Referral can become eligible only after the candidate is hired' };
            }
            return { ok: true };
        case 'paid':
            if (currentStatus !== 'eligible') return { ok: false, error: 'Invalid reward status transition' };
            if (typeof rewardAmount !== 'number' || !Number.isFinite(rewardAmount) || rewardAmount <= 0) {
                return { ok: false, error: 'rewardAmount is required before marking paid' };
            }
            return { ok: true };
        case 'void':
            return { ok: true };
        default:
            return { ok: false, error: 'Invalid reward status transition' };
    }
}

function parsePage(value: unknown): number | null {
    if (value === undefined || value === '') return 1;
    const page = Number(value);
    return Number.isInteger(page) && page >= 1 ? page : null;
}

function parseLimit(value: unknown): number | null {
    if (value === undefined || value === '') return DEFAULT_LIMIT;
    const limit = Number(value);
    return Number.isInteger(limit) && limit >= 1 && limit <= MAX_LIMIT ? limit : null;
}

// POST /api/recruitment/candidates/:candidateId/referral
export const createReferral = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) return res.status(401).json({ error: 'Unauthorized' });
        if (!requirePermission(user, 'update', res)) return;

        const { candidateId } = req.params;

        const amount = parseRewardAmount(req.body?.rewardAmount);
        if (!amount.ok) {
            return res.status(400).json({ error: 'rewardAmount must be a non-negative number' });
        }

        let notes: string | null | undefined;
        if (req.body?.notes !== undefined) {
            if (req.body.notes !== null && typeof req.body.notes !== 'string') {
                return res.status(400).json({ error: 'notes must be a string' });
            }
            notes = req.body.notes;
        }

        const candidate = await prisma.candidate.findFirst({
            where: { id: candidateId, companyId: user.companyId },
            select: { id: true },
        });
        if (!candidate) return res.status(404).json({ error: 'Candidate not found' });

        const referringEmployeeId = req.body?.referringEmployeeId;
        // Missing/empty id is treated as an unknown employee (same 404, no leak).
        if (typeof referringEmployeeId !== 'string' || !referringEmployeeId) {
            return res.status(404).json({ error: 'Referring employee not found' });
        }
        const referringEmployee = await prisma.employee.findFirst({
            where: { id: referringEmployeeId, companyId: user.companyId },
            select: { id: true },
        });
        if (!referringEmployee) return res.status(404).json({ error: 'Referring employee not found' });

        const existing = await prisma.referral.findFirst({
            where: { candidateId, companyId: user.companyId },
            select: { id: true },
        });
        if (existing) return res.status(409).json({ error: 'Candidate already has a referral' });

        try {
            const referral = await prisma.referral.create({
                data: {
                    companyId: user.companyId,
                    candidateId,
                    referringEmployeeId,
                    rewardAmount: amount.value ?? null,
                    notes: notes ?? null,
                },
            });
            return res.status(201).json(referral);
        } catch (error: any) {
            // Unique candidateId: concurrent duplicate POSTs still map to 409 (AC-3).
            if (error?.code === 'P2002') {
                return res.status(409).json({ error: 'Candidate already has a referral' });
            }
            throw error;
        }
    } catch (error) {
        console.error('createReferral failed', error);
        return res.status(500).json({ error: 'Failed to create referral' });
    }
};

// GET /api/recruitment/referrals?rewardStatus&employeeId&candidateStatus&page&limit
export const getReferrals = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) return res.status(401).json({ error: 'Unauthorized' });
        if (!requirePermission(user, 'read', res)) return;

        const page = parsePage(req.query.page);
        if (page === null) return res.status(400).json({ error: 'Invalid page' });
        const limit = parseLimit(req.query.limit);
        if (limit === null) return res.status(400).json({ error: 'Invalid limit' });

        const where: Record<string, any> = { companyId: user.companyId };
        if (typeof req.query.rewardStatus === 'string' && req.query.rewardStatus) {
            where.rewardStatus = req.query.rewardStatus;
        }
        if (typeof req.query.employeeId === 'string' && req.query.employeeId) {
            where.referringEmployeeId = req.query.employeeId;
        }
        if (typeof req.query.candidateStatus === 'string' && req.query.candidateStatus) {
            where.candidate = { status: req.query.candidateStatus };
        }

        const [total, referrals] = await Promise.all([
            prisma.referral.count({ where }),
            prisma.referral.findMany({
                where,
                include: REFERRAL_INCLUDE,
                orderBy: { createdAt: 'desc' },
                skip: (page - 1) * limit,
                take: limit,
            }),
        ]);

        return res.json({
            data: referrals,
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
        });
    } catch (error) {
        console.error('getReferrals failed', error);
        return res.status(500).json({ error: 'Failed to fetch referrals' });
    }
};

// PUT /api/recruitment/referrals/:id
export const updateReferral = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) return res.status(401).json({ error: 'Unauthorized' });
        if (!requirePermission(user, 'update', res)) return;

        const { id } = req.params;
        const referral = await prisma.referral.findFirst({
            where: { id, companyId: user.companyId },
            include: { candidate: { select: { status: true } } },
        });
        if (!referral) return res.status(404).json({ error: 'Referral not found' });

        const amount = parseRewardAmount(req.body?.rewardAmount);
        if (!amount.ok) {
            return res.status(400).json({ error: 'rewardAmount must be a non-negative number' });
        }

        const data: Record<string, any> = {};

        if (amount.value !== undefined) {
            // Reward amount is editable only while the reward is not terminal.
            if (referral.rewardStatus === 'paid' || referral.rewardStatus === 'void') {
                return res.status(409).json({ error: `Referral reward is already ${referral.rewardStatus}` });
            }
            data.rewardAmount = amount.value;
        }

        if (req.body?.notes !== undefined) {
            if (req.body.notes !== null && typeof req.body.notes !== 'string') {
                return res.status(400).json({ error: 'notes must be a string' });
            }
            data.notes = req.body.notes;
        }

        if (req.body?.rewardStatus !== undefined) {
            const nextStatus = req.body.rewardStatus;
            if (!isRewardStatus(nextStatus)) {
                return res.status(400).json({ error: 'Invalid rewardStatus' });
            }
            const effectiveAmount =
                data.rewardAmount !== undefined ? data.rewardAmount : referral.rewardAmount;
            const transition = validateRewardTransition(
                referral.rewardStatus,
                nextStatus,
                referral.candidate?.status,
                effectiveAmount === null || effectiveAmount === undefined ? null : Number(effectiveAmount)
            );
            if (!transition.ok) return res.status(409).json({ error: transition.error });
            data.rewardStatus = nextStatus;
        }

        const updated = await prisma.referral.update({
            where: { id },
            data,
            include: REFERRAL_INCLUDE,
        });
        return res.json(updated);
    } catch (error) {
        console.error('updateReferral failed', error);
        return res.status(500).json({ error: 'Failed to update referral' });
    }
};

// DELETE /api/recruitment/referrals/:id
export const deleteReferral = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) return res.status(401).json({ error: 'Unauthorized' });
        if (!requirePermission(user, 'delete', res)) return;

        const { id } = req.params;
        const existing = await prisma.referral.findFirst({
            where: { id, companyId: user.companyId },
            select: { id: true },
        });
        if (!existing) return res.status(404).json({ error: 'Referral not found' });

        await prisma.referral.delete({ where: { id } });
        return res.json({ message: 'Referral deleted successfully' });
    } catch (error) {
        console.error('deleteReferral failed', error);
        return res.status(500).json({ error: 'Failed to delete referral' });
    }
};
