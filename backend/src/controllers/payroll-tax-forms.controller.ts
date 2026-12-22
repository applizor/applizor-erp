import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { Form16Error, Form16Service } from '../services/form16.service';
import { PermissionService } from '../services/permission.service';

/**
 * D7-T11: Form-16 HTTP layer (spec §4.5).
 *
 * Router `/api/payroll/form16` par authenticate + requireModule('payroll') lagata hai
 * (T12 mount); yahan per-handler Payroll.* permission checks hote hain. `/mine*` routes
 * self-service hain - sirf authentication chahiye (employee req.userId se).
 */

const handleError = (res: Response, error: unknown, fallback: string) => {
    if (error instanceof Form16Error) {
        return res.status(error.statusCode).json({ error: error.message });
    }
    console.error(`${fallback}:`, error);
    return res.status(500).json({ error: fallback });
};

/**
 * List/detail scope filter (spec §7): 'owned' = apne employee ke statements,
 * 'added' = user ne generate kiye, 'all' = poori company.
 */
export const buildForm16ScopeWhere = (user: any, userId: string): Record<string, any> => {
    const scope = PermissionService.getPermissionScope(user, 'Payroll', 'read');
    if (scope.all) return {};

    const or: Record<string, any>[] = [];
    if (scope.owned) or.push({ employee: { userId } });
    if (scope.added) or.push({ generatedById: userId });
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

const sendPdf = (res: Response, buffer: Buffer, filename: string) => {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
    res.send(buffer);
};

// ── HR routes ───────────────────────────────────────────────────────────────

export const listForm16Statements = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'read')) return;

    try {
        const scopeWhere = buildForm16ScopeWhere(req.user, userId);
        const result = await Form16Service.listStatements(req.user!.companyId, scopeWhere, req.query);
        res.json(result);
    } catch (error) {
        handleError(res, error, 'Failed to fetch Form-16 statements');
    }
};

export const preflightForm16 = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'read')) return;

    try {
        const report = await Form16Service.preflight(req.user!.companyId, req.query);
        res.json(report);
    } catch (error) {
        handleError(res, error, 'Failed to run Form-16 preflight');
    }
};

export const generateForm16 = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'update')) return;

    try {
        const result = await Form16Service.generate(req.user!.companyId, userId, req.body || {});
        res.json(result);
    } catch (error) {
        handleError(res, error, 'Failed to generate Form-16 statements');
    }
};

export const getForm16Statement = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'read')) return;

    try {
        const scopeWhere = buildForm16ScopeWhere(req.user, userId);
        const statement = await Form16Service.getStatement(
            req.user!.companyId,
            req.params.employeeId,
            req.params.financialYear,
            scopeWhere
        );
        res.json(statement);
    } catch (error) {
        handleError(res, error, 'Failed to fetch Form-16 statement');
    }
};

export const downloadForm16Pdf = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'read')) return;

    try {
        const scopeWhere = buildForm16ScopeWhere(req.user, userId);
        const buffer = await Form16Service.getStatementPdf(
            req.user!.companyId,
            req.params.employeeId,
            req.params.financialYear,
            scopeWhere
        );
        sendPdf(res, buffer, `Form16_${req.params.financialYear}_${req.params.employeeId}.pdf`);
    } catch (error) {
        handleError(res, error, 'Failed to generate Form-16 PDF');
    }
};

export const issueForm16Statement = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!requirePermission(res, req.user, 'update')) return;

    try {
        const statement = await Form16Service.issueStatement(
            req.user!.companyId,
            userId,
            req.params.employeeId,
            req.params.financialYear
        );
        res.json(statement);
    } catch (error) {
        handleError(res, error, 'Failed to issue Form-16 statement');
    }
};

// ── Self-service ───────────────────────────────────────────────────────────

export const getMyForm16Statements = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    try {
        const statements = await Form16Service.getMine(req.user!.companyId, userId);
        res.json(statements);
    } catch (error) {
        handleError(res, error, 'Failed to fetch Form-16 statements');
    }
};

export const downloadMyForm16Pdf = async (req: AuthRequest, res: Response) => {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    try {
        const buffer = await Form16Service.getMyStatementPdf(
            req.user!.companyId,
            userId,
            req.params.financialYear
        );
        sendPdf(res, buffer, `Form16_${req.params.financialYear}.pdf`);
    } catch (error) {
        handleError(res, error, 'Failed to generate Form-16 PDF');
    }
};
