// D10-T4: Account statement CSV controller (spec §3.5).
//
// Route-level `authenticate` + `requireModule('accounting')` accounting.routes.ts
// me lagte hain; yahan per-route RBAC (Accounting.read) aur date validation hai.
// Ye endpoint hamesha CSV deta hai; errors (400/403/404/500) JSON hain.

import { Response } from 'express';
import { AuthRequest } from '../../middleware/auth';
import { PermissionService } from '../../services/permission.service';
import {
    buildStatementCsv,
    parseStatementQuery,
    STATEMENT_CSV_HEADERS,
} from '../../services/reports/statement.service';
import { ReportValidationError, sendCsv } from '../../utils/report';

export const getStatementReport = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Accounting', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const companyId = req.user!.companyId;
        const { accountId } = req.params;
        const query = parseStatementQuery((req.query ?? {}) as Record<string, unknown>);

        const { filename, rows, truncated } = await buildStatementCsv(
            companyId,
            accountId,
            query
        );
        if (truncated) res.setHeader('X-Export-Truncated', 'true');

        return sendCsv(res, { filename, headers: STATEMENT_CSV_HEADERS, rows });
    } catch (error: any) {
        if (error instanceof ReportValidationError) {
            return res.status(400).json({ error: error.message });
        }
        if (error?.message === 'Account not found') {
            return res.status(404).json({ error: 'Account not found' });
        }
        return res.status(500).json({ error: 'Failed to generate statement report' });
    }
};
