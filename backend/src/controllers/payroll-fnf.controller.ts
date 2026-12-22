import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { FnfError, FnfService } from '../services/fnf.service';
import { PermissionService } from '../services/permission.service';

/**
 * D7-T10: FnF settlement HTTP layer (spec §4.4).
 * Router level: authenticate + requireModule('payroll'); yahan per-handler
 * FnF.* (aur pay par Accounting.update) permission checks hote hain.
 */

const handleError = (res: Response, error: unknown, fallback: string) => {
    if (error instanceof FnfError) {
        return res.status(error.statusCode).json({ error: error.message });
    }
    console.error(`${fallback}:`, error);
    return res.status(500).json({ error: fallback });
};

/**
 * List/detail scope filter (spec §7): 'owned' = apne employee ke settlements,
 * 'added' = user ne banaye, 'all' = poori company.
 */
export const buildFnfScopeWhere = (user: any, userId: string): Record<string, any> => {
    const scope = PermissionService.getPermissionScope(user, 'FnF', 'read');
    if (scope.all) return {};

    const or: Record<string, any>[] = [];
    if (scope.owned) or.push({ employee: { userId } });
    if (scope.added) or.push({ createdById: userId });
    if (or.length === 0) return { id: '00000000-0000-0000-0000-000000000000' };
    return or.length === 1 ? or[0] : { OR: or };
};

const requirePermission = (res: Response, user: any, module: string, action: 'read' | 'update' | 'create'): boolean => {
    if (!PermissionService.hasBasicPermission(user, module, action)) {
        res.status(403).json({ error: `Access denied: No ${action} rights for ${module}` });
        return false;
    }
    return true;
};

export const previewFnF = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'FnF', 'read')) return;

    try {
        const preview = await FnfService.preview(req.user!.companyId, req.body || {});
        res.json(preview);
    } catch (error) {
        handleError(res, error, 'Failed to preview FnF settlement');
    }
};

export const createFnF = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'FnF', 'create')) return;

    try {
        const settlement = await FnfService.create(req.user!.companyId, userId, req.body || {});
        res.status(201).json(settlement);
    } catch (error) {
        handleError(res, error, 'Failed to create FnF settlement');
    }
};

export const listFnF = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'FnF', 'read')) return;

    try {
        const scopeWhere = buildFnfScopeWhere(req.user, userId);
        const result = await FnfService.list(req.user!.companyId, scopeWhere, req.query);
        res.json(result);
    } catch (error) {
        handleError(res, error, 'Failed to fetch FnF settlements');
    }
};

export const getFnF = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'FnF', 'read')) return;

    try {
        const scopeWhere = buildFnfScopeWhere(req.user, userId);
        const settlement = await FnfService.getById(req.user!.companyId, req.params.id, scopeWhere);
        res.json(settlement);
    } catch (error) {
        handleError(res, error, 'Failed to fetch FnF settlement');
    }
};

export const updateFnF = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'FnF', 'update')) return;

    try {
        const settlement = await FnfService.update(req.user!.companyId, req.params.id, req.body || {});
        res.json(settlement);
    } catch (error) {
        handleError(res, error, 'Failed to update FnF settlement');
    }
};

export const approveFnF = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'FnF', 'update')) return;

    try {
        const settlement = await FnfService.approve(req.user!.companyId, userId, req.params.id);
        res.json(settlement);
    } catch (error) {
        handleError(res, error, 'Failed to approve FnF settlement');
    }
};

export const cancelFnF = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'FnF', 'update')) return;

    try {
        const settlement = await FnfService.cancel(req.user!.companyId, req.params.id);
        res.json(settlement);
    } catch (error) {
        handleError(res, error, 'Failed to cancel FnF settlement');
    }
};

export const payFnF = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'FnF', 'update')) return;
    // Journal post hota hai, isliye Accounting.update bhi chahiye (spec §4.4 pay row).
    if (!requirePermission(res, req.user, 'Accounting', 'update')) return;

    try {
        const settlement = await FnfService.pay(req.user!.companyId, userId, req.params.id, req.body || {});
        res.json(settlement);
    } catch (error) {
        handleError(res, error, 'Failed to pay FnF settlement');
    }
};

export const downloadFnFPdf = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'FnF', 'read')) return;

    try {
        const pdf = await FnfService.generatePdf(req.user!.companyId, req.params.id);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="fnf-statement-${req.params.id}.pdf"`);
        res.send(pdf);
    } catch (error) {
        handleError(res, error, 'Failed to generate FnF statement PDF');
    }
};
