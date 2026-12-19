// D10-T2: Day book report controller (spec §3.1).
//
// Route-level `authenticate` + `requireModule('accounting')` accounting.routes.ts
// me lagte hain; yahan per-route RBAC (Accounting.read) aur query validation hai.
// Errors hamesha JSON hain - `format=csv` par bhi (CSV sirf success path par).

import { Response } from 'express';
import { AuthRequest } from '../../middleware/auth';
import { PermissionService } from '../../services/permission.service';
import {
    buildDayBookCsv,
    DAY_BOOK_CSV_HEADERS,
    getDayBook,
    parseDayBookQuery,
} from '../../services/reports/day-book.service';
import { ReportValidationError, sendCsv } from '../../utils/report';

export const getDayBookReport = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Accounting', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const companyId = req.user!.companyId;
        const query = parseDayBookQuery((req.query ?? {}) as Record<string, unknown>);

        if (query.format === 'csv') {
            const { filename, rows } = await buildDayBookCsv(companyId, query);
            return sendCsv(res, { filename, headers: DAY_BOOK_CSV_HEADERS, rows });
        }

        const report = await getDayBook(companyId, query);
        return res.json(report);
    } catch (error) {
        if (error instanceof ReportValidationError) {
            return res.status(400).json({ error: error.message });
        }
        return res.status(500).json({ error: 'Failed to generate day book report' });
    }
};
