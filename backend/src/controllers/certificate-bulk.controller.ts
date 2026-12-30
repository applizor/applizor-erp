import { Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import { StorageService } from '../services/storage.service';
import { buildCertificateEmailContent, renderCertificatePdf } from '../services/certificate-render.service';
import { sendEmail } from '../services/email.service';

/**
 * D12-B2: bulk certificate PDF generation + email.
 *
 * Rules (spec §5.1/§5.2):
 * - request valid ho to HTTP 200 with per-item results; sirf request-level
 *   failure (permission/validation) 400/403 deta hai
 * - sequential loop, har item apne try/catch me: ek failure batch abort nahi karti
 * - har lookup `{ id, companyId }` + scope filter (out-of-scope => not_found)
 * - PDF: pdfPath ho to skip (regenerate:true force karta hai)
 * - email: atomic claim `emailSentAt: null -> now` (resend bypass), failure par
 *   claim revert; HTML shared escaped helper se banti hai
 */

const MAX_BULK_ITEMS = 25;

export type CertificateBulkItemStatus = 'succeeded' | 'skipped' | 'not_found' | 'failed';

export interface CertificateBulkItemResult {
    id: string;
    status: CertificateBulkItemStatus;
    pdfPath?: string;
    reason?: 'pdf_exists' | 'not_issued' | 'recipient_missing' | 'already_sent' | 'pdf_missing';
    error?: string;
}

export interface CertificateBulkSummary {
    requested: number;
    succeeded: number;
    skipped: number;
    notFound: number;
    failed: number;
}

/**
 * Array ko validate + dedupe karta hai (order preserve). Invalid input => null.
 * Cap deduped count par lagta hai (§5.4).
 */
export function normalizeBulkIds(value: unknown): string[] | null {
    if (!Array.isArray(value)) return null;
    if (value.some((id) => typeof id !== 'string')) return null;
    return [...new Set(value as string[])];
}

/**
 * §2.1 scope rule (listCertificates jaisa): student => own studentId;
 * non-'all' staff => own employeeId. Out-of-scope ids not_found report hote hain.
 */
const getCertificateScopeFilter = async (user: any): Promise<Record<string, any>> => {
    const isStudent = user.roles?.some((r: any) => r.role?.name?.toLowerCase() === 'student');

    if (isStudent) {
        const student = await prisma.student.findFirst({
            where: { userId: user.id, companyId: user.companyId },
        });
        return { studentId: student ? student.id : 'none' };
    }

    const scope = PermissionService.getPermissionScope(user, 'Certificate', 'update');
    if (!scope.all) {
        const employee = await prisma.employee.findFirst({
            where: { userId: user.id, companyId: user.companyId },
        });
        return { employeeId: employee ? employee.id : 'none' };
    }

    return {};
};

const emptySummary = (requested: number): CertificateBulkSummary => ({
    requested,
    succeeded: 0,
    skipped: 0,
    notFound: 0,
    failed: 0,
});

/** Claim revert (best-effort): email send fail ho to dobara try ho sake. */
const revertEmailClaim = async (id: string, companyId: string): Promise<void> => {
    try {
        await prisma.certificate.updateMany({ where: { id, companyId }, data: { emailSentAt: null } });
    } catch (revertError: any) {
        console.error(`Failed to revert email claim for certificate ${id}:`, revertError?.message);
    }
};

export const bulkGenerateCertificatePdf = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'Certificate', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for Certificate' });
        }

        const ids = normalizeBulkIds(req.body?.ids);
        if (!ids || ids.length < 1 || ids.length > MAX_BULK_ITEMS) {
            return res.status(400).json({ error: 'ids must contain between 1 and 25 certificate ids' });
        }
        const regenerate = req.body?.regenerate === true;

        const scopeFilter = await getCertificateScopeFilter(user);
        const summary = emptySummary(ids.length);
        const results: CertificateBulkItemResult[] = [];

        for (const id of ids) {
            try {
                const cert = await prisma.certificate.findFirst({
                    where: { id, companyId: user.companyId, ...scopeFilter },
                    include: { employee: true, student: true, template: true, company: true },
                });

                if (!cert) {
                    summary.notFound++;
                    results.push({ id, status: 'not_found' });
                    continue;
                }
                if (cert.status !== 'issued') {
                    summary.skipped++;
                    results.push({ id, status: 'skipped', reason: 'not_issued' });
                    continue;
                }
                if (cert.pdfPath && !regenerate) {
                    summary.skipped++;
                    results.push({ id, status: 'skipped', reason: 'pdf_exists' });
                    continue;
                }

                const { pdfPath } = await renderCertificatePdf(cert);
                summary.succeeded++;
                results.push({ id, status: 'succeeded', pdfPath });
            } catch (itemError: any) {
                // Ek item ki failure batch ko nahi rokti; internals leak nahi hote.
                console.error(`Bulk certificate PDF generation failed for ${id}:`, itemError?.message);
                summary.failed++;
                results.push({ id, status: 'failed', error: 'PDF generation failed' });
            }
        }

        res.json({ summary, results });
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to generate certificate PDFs' });
    }
};

export const bulkSendCertificateEmail = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'Certificate', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for Certificate' });
        }

        const ids = normalizeBulkIds(req.body?.ids);
        if (!ids || ids.length < 1 || ids.length > MAX_BULK_ITEMS) {
            return res.status(400).json({ error: 'ids must contain between 1 and 25 certificate ids' });
        }
        const resend = req.body?.resend === true;

        const scopeFilter = await getCertificateScopeFilter(user);
        const summary = emptySummary(ids.length);
        const results: CertificateBulkItemResult[] = [];

        for (const id of ids) {
            let claimed = false;
            try {
                const cert = await prisma.certificate.findFirst({
                    where: { id, companyId: user.companyId, ...scopeFilter },
                    include: {
                        employee: { select: { firstName: true, lastName: true, email: true } },
                        student: { select: { firstName: true, lastName: true, email: true } },
                        company: { select: { name: true } },
                    },
                });

                if (!cert) {
                    summary.notFound++;
                    results.push({ id, status: 'not_found' });
                    continue;
                }
                if (cert.status !== 'issued') {
                    summary.skipped++;
                    results.push({ id, status: 'skipped', reason: 'not_issued' });
                    continue;
                }
                if (!cert.pdfPath) {
                    summary.skipped++;
                    results.push({ id, status: 'skipped', reason: 'pdf_missing' });
                    continue;
                }

                const { recipientEmail, subject, body } = buildCertificateEmailContent(cert);
                if (!recipientEmail) {
                    summary.skipped++;
                    results.push({ id, status: 'skipped', reason: 'recipient_missing' });
                    continue;
                }

                // Idempotency claim: ek waqt me sirf ek sender jeetta hai.
                // resend:true par bypass (explicitly dobara bhejna hai).
                if (!resend) {
                    const claim = await prisma.certificate.updateMany({
                        where: { id, companyId: user.companyId, emailSentAt: null },
                        data: { emailSentAt: new Date() },
                    });
                    if (claim.count === 0) {
                        summary.skipped++;
                        results.push({ id, status: 'skipped', reason: 'already_sent' });
                        continue;
                    }
                    claimed = true;
                }

                const pdfBuffer = await StorageService.getFileBuffer(cert.pdfPath, cert.companyId);
                if (!pdfBuffer) {
                    if (claimed) await revertEmailClaim(id, user.companyId);
                    summary.skipped++;
                    results.push({ id, status: 'skipped', reason: 'pdf_missing' });
                    continue;
                }

                await sendEmail(
                    recipientEmail,
                    subject,
                    body,
                    [{ filename: `${cert.certificateNo}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }],
                    undefined,
                    undefined,
                    undefined,
                    true,
                    cert.companyId,
                    'hr'
                );

                // resend par claim nahi tha - success ke baad timestamp set karo.
                if (resend) {
                    await prisma.certificate.updateMany({
                        where: { id, companyId: user.companyId },
                        data: { emailSentAt: new Date() },
                    });
                }

                summary.succeeded++;
                results.push({ id, status: 'succeeded' });
            } catch (itemError: any) {
                // Enqueue/send fail: claim revert karke item failed report karo.
                if (claimed) await revertEmailClaim(id, user.companyId);
                console.error(`Bulk certificate email failed for ${id}:`, itemError?.message);
                summary.failed++;
                results.push({ id, status: 'failed', error: 'Email sending failed' });
            }
        }

        res.json({ summary, results });
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to send certificate emails' });
    }
};
