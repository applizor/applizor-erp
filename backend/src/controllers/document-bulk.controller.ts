import { Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import { createDocumentRecord } from './document.controller';

/**
 * D12-B3: bulk document generation.
 *
 * Ek template se kai employees ke liye documents banata hai. Processing
 * sequential hai (storage par pressure na ho), har item apne try/catch me hai
 * (ek failure poori batch ko abort nahi karta) aur koi transaction items ke
 * aar-paar nahi chalti: jo files ban chuki hain wo rahengi, result list unhe
 * report karti hai.
 */

const MAX_BULK_ITEMS = 25;

export type BulkItemStatus = 'succeeded' | 'skipped' | 'not_found' | 'failed';

export interface BulkItemResult {
    id: string;
    status: BulkItemStatus;
    documentId?: string;
    reason?: string;
    error?: string;
}

export interface BulkSummary {
    requested: number;
    succeeded: number;
    skipped: number;
    notFound: number;
    failed: number;
}

/**
 * Array ko validate + dedupe karta hai (order preserve). Invalid input => null.
 * Duplicate ids ek hi baar process hote hain, isliye cap deduped count par lagta hai.
 */
export function normalizeBulkIds(value: unknown): string[] | null {
    if (!Array.isArray(value)) return null;
    if (value.some((id) => typeof id !== 'string')) return null;
    return [...new Set(value as string[])];
}

export const bulkGenerateDocuments = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'Document', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for Document' });
        }

        const { templateId, employeeIds, saveAsDraft, useLetterhead } = req.body;

        if (!templateId || typeof templateId !== 'string') {
            return res.status(400).json({ error: 'templateId is required' });
        }

        const ids = normalizeBulkIds(employeeIds);
        if (!ids || ids.length < 1 || ids.length > MAX_BULK_ITEMS) {
            return res.status(400).json({ error: 'employeeIds must contain between 1 and 25 employee ids' });
        }

        // Template company-scoped: dusre tenant ka template 404 (existence leak nahi).
        const template = await prisma.documentTemplate.findFirst({
            where: { id: templateId, companyId: user.companyId },
        });
        if (!template) return res.status(404).json({ error: 'Template not found' });

        const summary: BulkSummary = { requested: ids.length, succeeded: 0, skipped: 0, notFound: 0, failed: 0 };
        const results: BulkItemResult[] = [];

        for (const employeeId of ids) {
            try {
                const result = await createDocumentRecord({
                    companyId: user.companyId,
                    uploadedById: user.id,
                    template,
                    employeeId,
                    useLetterhead,
                    saveAsDraft,
                });

                if (result.error === 'employee_not_found') {
                    summary.notFound++;
                    results.push({ id: employeeId, status: 'not_found' });
                } else if (result.error === 'content_missing') {
                    summary.failed++;
                    results.push({ id: employeeId, status: 'failed', error: 'Content missing' });
                } else {
                    summary.succeeded++;
                    results.push({ id: employeeId, status: 'succeeded', documentId: result.document?.id });
                }
            } catch (itemError: any) {
                // Ek item ki failure batch ko nahi rokti; storage/PDF internals leak nahi hote.
                console.error(`Bulk document generation failed for employee ${employeeId}:`, itemError?.message);
                summary.failed++;
                results.push({ id: employeeId, status: 'failed', error: 'Document generation failed' });
            }
        }

        res.json({ summary, results });
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to generate documents' });
    }
};
