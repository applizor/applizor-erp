import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { PayrollAdjustmentError, PayrollAdjustmentService } from '../services/payroll-adjustment.service';
import { PermissionService } from '../services/permission.service';

/**
 * D7-T07: revisions / arrears / bonus HTTP layer (spec §4.2 + §4.3).
 * Router per-route authenticate + requireModule('payroll') lagata hai (T12 mount);
 * yahan per-handler Payroll.* permission checks hote hain.
 */

const handleError = (res: Response, error: unknown, fallback: string) => {
    if (error instanceof PayrollAdjustmentError) {
        return res.status(error.statusCode).json({ error: error.message });
    }
    console.error(`${fallback}:`, error);
    return res.status(500).json({ error: fallback });
};

/**
 * List/detail scope filter (spec §7): 'owned' = apne employee ke rows,
 * 'added' = user ne banaye rows, 'all' = poori company.
 */
export const buildPayrollAdjustmentScopeWhere = (user: any, userId: string): Record<string, any> => {
    const scope = PermissionService.getPermissionScope(user, 'Payroll', 'read');
    if (scope.all) return {};

    const or: Record<string, any>[] = [];
    if (scope.owned) or.push({ employee: { userId } });
    if (scope.added) or.push({ createdById: userId });
    if (or.length === 0) return { id: '00000000-0000-0000-0000-000000000000' };
    return or.length === 1 ? or[0] : { OR: or };
};

const requirePermission = (res: Response, user: any, action: 'read' | 'update'): boolean => {
    if (!PermissionService.hasBasicPermission(user, 'Payroll', action)) {
        res.status(403).json({ error: `Access denied: No ${action} rights for Payroll` });
        return false;
    }
    return true;
};

// ── Revisions ────────────────────────────────────────────────────────────────

export const applyRevision = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'update')) return;

    try {
        const result = await PayrollAdjustmentService.applyRevision(
            req.user!.companyId,
            userId,
            req.body || {}
        );
        res.status(201).json(result);
    } catch (error) {
        handleError(res, error, 'Failed to apply salary revision');
    }
};

export const listRevisions = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'read')) return;

    try {
        const scopeWhere = buildPayrollAdjustmentScopeWhere(req.user, userId);
        const result = await PayrollAdjustmentService.listRevisions(
            req.user!.companyId,
            scopeWhere,
            req.query
        );
        res.json(result);
    } catch (error) {
        handleError(res, error, 'Failed to fetch revisions');
    }
};

export const getRevision = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'read')) return;

    try {
        const scopeWhere = buildPayrollAdjustmentScopeWhere(req.user, userId);
        const revision = await PayrollAdjustmentService.getRevision(
            req.user!.companyId,
            req.params.id,
            scopeWhere
        );
        res.json(revision);
    } catch (error) {
        handleError(res, error, 'Failed to fetch revision');
    }
};

// ── Arrears ──────────────────────────────────────────────────────────────────

export const listArrears = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'read')) return;

    try {
        const scopeWhere = buildPayrollAdjustmentScopeWhere(req.user, userId);
        const result = await PayrollAdjustmentService.listArrears(
            req.user!.companyId,
            scopeWhere,
            req.query
        );
        res.json(result);
    } catch (error) {
        handleError(res, error, 'Failed to fetch arrears');
    }
};

export const createManualArrear = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'update')) return;

    try {
        const arrear = await PayrollAdjustmentService.createManualArrear(
            req.user!.companyId,
            userId,
            req.body || {}
        );
        res.status(201).json(arrear);
    } catch (error) {
        handleError(res, error, 'Failed to create arrear');
    }
};

export const cancelArrear = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'update')) return;

    try {
        const arrear = await PayrollAdjustmentService.cancelArrear(
            req.user!.companyId,
            req.params.id
        );
        res.json(arrear);
    } catch (error) {
        handleError(res, error, 'Failed to cancel arrear');
    }
};

// ── Bonus ────────────────────────────────────────────────────────────────────

export const listBonuses = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'read')) return;

    try {
        const scopeWhere = buildPayrollAdjustmentScopeWhere(req.user, userId);
        const result = await PayrollAdjustmentService.listBonuses(
            req.user!.companyId,
            scopeWhere,
            req.query
        );
        res.json(result);
    } catch (error) {
        handleError(res, error, 'Failed to fetch bonuses');
    }
};

export const createBonus = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'update')) return;

    try {
        const bonus = await PayrollAdjustmentService.createBonus(
            req.user!.companyId,
            userId,
            req.body || {}
        );
        res.status(201).json(bonus);
    } catch (error) {
        handleError(res, error, 'Failed to create bonus');
    }
};

export const statutoryBonusPreview = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'read')) return;

    try {
        const preview = await PayrollAdjustmentService.statutoryBonusPreview(
            req.user!.companyId,
            req.body || {}
        );
        res.json(preview);
    } catch (error) {
        handleError(res, error, 'Failed to preview statutory bonus');
    }
};

export const cancelBonus = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'update')) return;

    try {
        const bonus = await PayrollAdjustmentService.cancelBonus(
            req.user!.companyId,
            req.params.id
        );
        res.json(bonus);
    } catch (error) {
        handleError(res, error, 'Failed to cancel bonus');
    }
};
