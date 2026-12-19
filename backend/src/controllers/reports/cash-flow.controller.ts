// D10-T3: Cash-flow statement controller (spec §3.2).
//
// Route-level `authenticate` + `requireModule('accounting')` accounting.routes.ts
// me lagte hain; yahan per-route RBAC (Accounting.read) aur query validation hai.
// Errors hamesha JSON hain - `format=csv` par bhi.

import { Response } from 'express';
import { AuthRequest } from '../../middleware/auth';
import { PermissionService } from '../../services/permission.service';
import {
    CASH_FLOW_CSV_HEADERS,
    generateCashFlowCsv,
    getCashFlow,
    parseCashFlowQuery,
} from '../../services/reports/cash-flow.service';
import { ReportValidationError, sendCsv } from '../../utils/report';

export const getCashFlowReport = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Accounting', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const companyId = req.user!.companyId;
        const query = parseCashFlowQuery((req.query ?? {}) as Record<string, unknown>);
        const report = await getCashFlow(companyId, query);

        if (query.format === 'csv') {
            const { filename, rows } = generateCashFlowCsv(report);
            return sendCsv(res, { filename, headers: CASH_FLOW_CSV_HEADERS, rows });
        }

        return res.json(report);
    } catch (error) {
        if (error instanceof ReportValidationError) {
            return res.status(400).json({ error: error.message });
        }
        return res.status(500).json({ error: 'Failed to generate cash flow report' });
    }
};
