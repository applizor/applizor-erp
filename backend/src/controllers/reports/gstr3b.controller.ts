// D10-T5: GSTR-3B summary controller (spec §3.6).
//
// Route-level `authenticate` + `requireModule('accounting')` accounting.routes.ts
// me lagte hain; yahan per-route RBAC (Accounting.read) aur date/format validation
// hai. Errors hamesha JSON hain - `format=csv` par bhi.

import { Response } from 'express';
import { AuthRequest } from '../../middleware/auth';
import { PermissionService } from '../../services/permission.service';
import {
    generateGstr3bCsv,
    getGstr3b,
    GSTR3B_CSV_HEADERS,
    parseGstr3bQuery,
} from '../../services/reports/gstr3b.service';
import { ReportValidationError, sendCsv } from '../../utils/report';

export const getGstr3bReport = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Accounting', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const companyId = req.user!.companyId;
        const query = parseGstr3bQuery((req.query ?? {}) as Record<string, unknown>);
        const report = await getGstr3b(companyId, query);

        if (query.format === 'csv') {
            const { filename, rows } = generateGstr3bCsv(report);
            return sendCsv(res, { filename, headers: GSTR3B_CSV_HEADERS, rows });
        }

        return res.json(report);
    } catch (error) {
        if (error instanceof ReportValidationError) {
            return res.status(400).json({ error: error.message });
        }
        return res.status(500).json({ error: 'Failed to generate GSTR-3B report' });
    }
};
