import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { LoanError, LoanService } from '../services/loan.service';
import { PayrollSettlementService } from '../services/payroll-settlement.service';
import { PermissionService } from '../services/permission.service';

/**
 * D7-T05: Loans & advances HTTP layer (spec §4.1).
 * Router-level: authenticate + requireModule('payroll'); yahan per-handler
 * Loan.* permission checks (PermissionService) hote hain.
 */

const handleError = (res: Response, error: unknown, fallback: string) => {
    if (error instanceof LoanError) {
        return res.status(error.statusCode).json({ error: error.message });
    }
    console.error(`${fallback}:`, error);
    return res.status(500).json({ error: fallback });
};

/**
 * List/detail scope filter (spec §7): 'owned' = apne employee ke loans,
 * 'added' = user ne banaye loans, 'all' = poori company.
 */
export const buildLoanScopeWhere = (user: any, userId: string): Record<string, any> => {
    const scope = PermissionService.getPermissionScope(user, 'Loan', 'read');
    if (scope.all) return {};

    const or: Record<string, any>[] = [];
    if (scope.owned) or.push({ employee: { userId } });
    if (scope.added) or.push({ createdById: userId });
    if (or.length === 0) return { id: '00000000-0000-0000-0000-000000000000' };
    return or.length === 1 ? or[0] : { OR: or };
};

export const createLoan = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!PermissionService.hasBasicPermission(req.user, 'Loan', 'create')) {
        return res.status(403).json({ error: 'Access denied: No create rights for Loan' });
    }

    try {
        const loan = await LoanService.createLoan(req.user!.companyId, userId, req.body || {});
        res.status(201).json(loan);
    } catch (error) {
        handleError(res, error, 'Failed to create loan');
    }
};

export const listLoans = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!PermissionService.hasBasicPermission(req.user, 'Loan', 'read')) {
        return res.status(403).json({ error: 'Access denied: No read rights for Loan' });
    }

    try {
        const scopeWhere = buildLoanScopeWhere(req.user, userId);
        const result = await LoanService.listLoans(req.user!.companyId, scopeWhere as any, req.query);
        res.json(result);
    } catch (error) {
        handleError(res, error, 'Failed to fetch loans');
    }
};

export const getMyLoans = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    try {
        const loans = await LoanService.getMyLoans(req.user!.companyId, userId);
        res.json(loans);
    } catch (error) {
        handleError(res, error, 'Failed to fetch loans');
    }
};

export const getLoan = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!PermissionService.hasBasicPermission(req.user, 'Loan', 'read')) {
        return res.status(403).json({ error: 'Access denied: No read rights for Loan' });
    }

    try {
        const scopeWhere = buildLoanScopeWhere(req.user, userId);
        const loan = await LoanService.getLoan(req.user!.companyId, req.params.id, scopeWhere as any);
        res.json(loan);
    } catch (error) {
        handleError(res, error, 'Failed to fetch loan');
    }
};

export const approveLoan = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!PermissionService.hasBasicPermission(req.user, 'Loan', 'update')) {
        return res.status(403).json({ error: 'Access denied: No update rights for Loan' });
    }

    try {
        const loan = await LoanService.approveLoan(req.user!.companyId, userId, req.params.id);
        res.json(loan);
    } catch (error) {
        handleError(res, error, 'Failed to approve loan');
    }
};

export const cancelLoan = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!PermissionService.hasBasicPermission(req.user, 'Loan', 'update')) {
        return res.status(403).json({ error: 'Access denied: No update rights for Loan' });
    }

    try {
        const loan = await LoanService.cancelLoan(
            req.user!.companyId,
            userId,
            req.params.id,
            (req.body || {}).reason
        );
        res.json(loan);
    } catch (error) {
        handleError(res, error, 'Failed to cancel loan');
    }
};

/** POST /api/payroll/loans/settle - paid payrolls ke unsettled adjustments ka retry (D7-D7). */
export const settleLoans = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!PermissionService.hasBasicPermission(req.user, 'Loan', 'update')) {
        return res.status(403).json({ error: 'Access denied: No update rights for Loan' });
    }

    const month = Number(req.body?.month);
    const year = Number(req.body?.year);
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 2100) {
        return res.status(400).json({ error: 'Invalid month or year' });
    }

    try {
        const result = await PayrollSettlementService.retrySettlement(req.user!.companyId, month, year, userId);
        res.json(result);
    } catch (error) {
        handleError(res, error, 'Failed to settle loans');
    }
};
