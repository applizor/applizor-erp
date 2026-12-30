import { Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import { StorageService } from '../services/storage.service';
import { renderCertificatePdf, buildCertificateEmailContent } from '../services/certificate-render.service';
import path from 'path';
import fs from 'fs';

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Allowed certificate status transitions. `revoked` is terminal. */
const CERTIFICATE_TRANSITIONS: Record<string, string[]> = {
    draft: ['issued'],
    issued: ['revoked'],
    revoked: [],
};

function canTransitionCertificate(from: string, to: string): boolean {
    return (CERTIFICATE_TRANSITIONS[from] || []).includes(to);
}

/**
 * Atomic transition outcome. Status guard conditional updateMany se lagta hai:
 * do concurrent issue/revoke me sirf ek hi jeetta hai (count 1), baaki 409 paate hain.
 */
type CertificateTransitionOutcome =
    | { kind: 'ok'; certificate: any }
    | { kind: 'notfound' }
    | { kind: 'invalid'; status: string }
    | { kind: 'conflict' };

function sendCertificateTransition(res: Response, outcome: CertificateTransitionOutcome, action: 'issue' | 'revoke') {
    if (outcome.kind === 'notfound') return res.status(404).json({ error: 'Certificate not found' });
    if (outcome.kind === 'invalid') {
        const error = action === 'issue'
            ? (outcome.status === 'issued'
                ? 'Certificate already issued'
                : `Certificate cannot be issued from '${outcome.status}' status`)
            : (outcome.status === 'revoked'
                ? 'Certificate is already revoked'
                : `Certificate cannot be revoked from '${outcome.status}' status`);
        return res.status(400).json({ error });
    }
    if (outcome.kind === 'conflict') {
        return res.status(409).json({ error: 'Certificate status changed, please retry' });
    }
    return res.json(outcome.certificate);
}

/** Generate next certificate number: CERT-2026-0001 */
export async function generateCertificateNo(companyId: string, tx?: any): Promise<string> {
    const db = tx || prisma;
    const year = new Date().getFullYear();
    const prefix = `CERT-${year}-`;

    // 1. Atomically claim the next sequence value (row lock + increment).
    //    InvoiceSequence pattern: concurrent callers always distinct values paate hain.
    const sequence = await db.certificateSequence.upsert({
        where: { companyId_year: { companyId, year } },
        update: { lastSeq: { increment: 1 } },
        create: { companyId, year, lastSeq: 1 },
    });

    let candidateSeq: number = sequence.lastSeq;

    // 2. Self-heal: restore/import/manual data me higher number ho sakta hai.
    const last = await db.certificate.findFirst({
        where: { companyId, certificateNo: { startsWith: prefix } },
        orderBy: { certificateNo: 'desc' },
        select: { certificateNo: true },
    });
    if (last?.certificateNo) {
        const parts = last.certificateNo.split('-');
        const parsed = parseInt(parts[parts.length - 1], 10);
        if (!isNaN(parsed) && parsed >= candidateSeq) candidateSeq = parsed + 1;
    }

    // 3. Skip numbers jo already exist karte hain (rolled-back retry gap).
    //    certificateNo globally unique hai, isliye company filter ke bina check.
    let candidateNumber = `${prefix}${String(candidateSeq).padStart(4, '0')}`;
    let attempts = 0;
    while (attempts < 1000) {
        const existing = await db.certificate.findFirst({
            where: { certificateNo: candidateNumber },
            select: { id: true },
        });
        if (!existing) break;
        candidateSeq++;
        candidateNumber = `${prefix}${String(candidateSeq).padStart(4, '0')}`;
        attempts++;
    }

    // 4. Persist the final value when self-heal/skip advanced past the claim.
    if (candidateSeq > sequence.lastSeq) {
        await db.certificateSequence.update({
            where: { companyId_year: { companyId, year } },
            data: { lastSeq: candidateSeq },
        });
    }

    return candidateNumber;
}

// ─── Certificate Templates ────────────────────────────────────────────────────

export const listCertificateTemplates = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'CertificateTemplate', 'read')) {
            return res.status(403).json({ error: 'Access denied: No read rights for CertificateTemplate' });
        }

        const { type, isActive } = req.query;
        const where: any = { companyId: user.companyId };
        if (type) where.type = type as string;
        if (isActive !== undefined) where.isActive = isActive === 'true';

        const templates = await prisma.certificateTemplate.findMany({
            where,
            orderBy: { createdAt: 'desc' },
        });

        res.json(templates);
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to fetch certificate templates', details: error.message });
    }
};

export const getCertificateTemplate = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'CertificateTemplate', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { id } = req.params;
        const template = await prisma.certificateTemplate.findFirst({
            where: { id, companyId: user.companyId },
        });

        if (!template) return res.status(404).json({ error: 'Template not found' });
        res.json(template);
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to fetch template' });
    }
};

export const createCertificateTemplate = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'CertificateTemplate', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for CertificateTemplate' });
        }

        const { name, type, content, variables, isActive } = req.body;
        if (!name || !type || !content) {
            return res.status(400).json({ error: 'name, type, and content are required' });
        }

        const template = await prisma.certificateTemplate.create({
            data: {
                companyId: user.companyId,
                name,
                type,
                content,
                variables: variables ?? [],
                isActive: isActive !== false,
            },
        });

        res.status(201).json(template);
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to create template', details: error.message });
    }
};

export const updateCertificateTemplate = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'CertificateTemplate', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for CertificateTemplate' });
        }

        const { id } = req.params;
        const existing = await prisma.certificateTemplate.findFirst({
            where: { id, companyId: user.companyId },
        });
        if (!existing) return res.status(404).json({ error: 'Template not found' });

        const { name, type, content, variables, isActive } = req.body;

        const updated = await prisma.certificateTemplate.update({
            where: { id },
            data: {
                ...(name !== undefined && { name }),
                ...(type !== undefined && { type }),
                ...(content !== undefined && { content }),
                ...(variables !== undefined && { variables }),
                ...(isActive !== undefined && { isActive }),
            },
        });

        res.json(updated);
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to update template' });
    }
};

export const deleteCertificateTemplate = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'CertificateTemplate', 'delete')) {
            return res.status(403).json({ error: 'Access denied: No delete rights for CertificateTemplate' });
        }

        const { id } = req.params;
        const existing = await prisma.certificateTemplate.findFirst({
            where: { id, companyId: user.companyId },
        });
        if (!existing) return res.status(404).json({ error: 'Template not found' });

        // Check if any certificates use this template
        const certCount = await prisma.certificate.count({ where: { templateId: id } });
        if (certCount > 0) {
            // Soft: just deactivate
            await prisma.certificateTemplate.update({ where: { id }, data: { isActive: false } });
            return res.json({ message: 'Template deactivated (certificates are using it)' });
        }

        await prisma.certificateTemplate.delete({ where: { id } });
        res.json({ message: 'Template deleted successfully' });
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to delete template' });
    }
};

// ─── Certificates ─────────────────────────────────────────────────────────────

export const listCertificates = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        const isStudent = user.roles?.some((r: any) => r.role?.name.toLowerCase() === 'student');

        if (!isStudent && !PermissionService.hasBasicPermission(user, 'Certificate', 'read')) {
            return res.status(403).json({ error: 'Access denied: No read rights for Certificate' });
        }

        const { type, status, employeeId, search, page = '1', limit = '20' } = req.query;
        const skip = (parseInt(page as string) - 1) * parseInt(limit as string);

        const where: any = { companyId: user.companyId };
        // Query filters scope condition ko AND karte hain, overwrite nahi.
        const andFilters: any[] = [];

        if (isStudent) {
            const student = await prisma.student.findFirst({
                where: { userId: user.id, companyId: user.companyId }
            });
            if (student) {
                where.studentId = student.id;
            } else {
                where.studentId = 'none';
            }
        } else {
            const scope = PermissionService.getPermissionScope(user, 'Certificate', 'read');
            if (!scope.all) {
                const employee = await prisma.employee.findFirst({
                    where: { userId: user.id, companyId: user.companyId }
                });
                if (employee) {
                    where.employeeId = employee.id;
                } else {
                    where.employeeId = 'none';
                }
            }
        }
        if (type) where.type = type as string;
        if (status) where.status = status as string;
        if (employeeId) andFilters.push({ employeeId: employeeId as string });
        if (search) {
            where.OR = [
                { certificateNo: { contains: search as string, mode: 'insensitive' } },
                { title: { contains: search as string, mode: 'insensitive' } },
                { courseName: { contains: search as string, mode: 'insensitive' } },
            ];
        }
        if (andFilters.length > 0) where.AND = andFilters;

        const [certificates, total] = await Promise.all([
            prisma.certificate.findMany({
                where,
                include: {
                    employee: {
                        select: {
                            id: true,
                            firstName: true,
                            lastName: true,
                            email: true,
                            employeeId: true,
                            department: { select: { name: true } },
                            position: { select: { title: true } },
                        },
                    },
                    student: {
                        select: {
                            id: true,
                            firstName: true,
                            lastName: true,
                            email: true,
                            studentId: true
                        }
                    },
                    template: { select: { id: true, name: true, type: true } },
                },
                orderBy: { createdAt: 'desc' },
                skip,
                take: parseInt(limit as string),
            }),
            prisma.certificate.count({ where }),
        ]);

        res.json({
            data: certificates,
            total,
            page: parseInt(page as string),
            limit: parseInt(limit as string),
            totalPages: Math.ceil(total / parseInt(limit as string)),
        });
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to fetch certificates', details: error.message });
    }
};

export const getCertificate = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'Certificate', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { id } = req.params;
        const cert = await prisma.certificate.findFirst({
            where: { id, companyId: user.companyId },
            include: {
                employee: {
                    select: {
                        id: true, firstName: true, lastName: true, email: true,
                        employeeId: true, phone: true, dateOfJoining: true,
                        department: { select: { name: true } },
                        position: { select: { title: true } },
                    },
                },
                student: {
                    select: {
                        id: true, firstName: true, lastName: true, email: true,
                        studentId: true, phone: true
                    }
                },
                template: true,
                company: {
                    select: {
                        name: true, logo: true, address: true,
                        letterhead: true, continuationSheet: true,
                        pdfMarginTop: true, pdfMarginBottom: true,
                        pdfMarginLeft: true, pdfMarginRight: true,
                        pdfContinuationTop: true, digitalSignature: true,
                    },
                },
            },
        });

        if (!cert) return res.status(404).json({ error: 'Certificate not found' });
        res.json(cert);
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to fetch certificate' });
    }
};

export const createCertificate = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'Certificate', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for Certificate' });
        }

        const {
            type, recipientType, employeeId, candidateId, studentId, templateId,
            title, issuedDate, expiryDate,
            courseName, duration, grade, score,
            internshipRole, guideName, projectName,
            department, designation,
            customFields, remarks,
        } = req.body;

        if (!type || !title || !issuedDate) {
            return res.status(400).json({ error: 'type, title, and issuedDate are required' });
        }
        if (!employeeId && !candidateId && !studentId) {
            return res.status(400).json({ error: 'Either employeeId, candidateId, or studentId is required' });
        }

        // Validate employee belongs to this company
        if (employeeId) {
            const emp = await prisma.employee.findFirst({
                where: { id: employeeId, companyId: user.companyId },
            });
            if (!emp) return res.status(404).json({ error: 'Employee not found' });
        }

        // Validate student belongs to this company
        if (studentId) {
            const stu = await prisma.student.findFirst({
                where: { id: studentId, companyId: user.companyId },
            });
            if (!stu) return res.status(404).json({ error: 'Student not found' });
        }

        const certificateNo = await generateCertificateNo(user.companyId);

        const cert = await prisma.certificate.create({
            data: {
                companyId: user.companyId,
                certificateNo,
                type,
                recipientType: recipientType ?? 'employee',
                employeeId: employeeId ?? null,
                candidateId: candidateId ?? null,
                studentId: studentId ?? null,
                templateId: templateId ?? null,
                title,
                issuedDate: new Date(issuedDate),
                expiryDate: expiryDate ? new Date(expiryDate) : null,
                courseName: courseName ?? null,
                duration: duration ?? null,
                grade: grade ?? null,
                score: score ?? null,
                internshipRole: internshipRole ?? null,
                guideName: guideName ?? null,
                projectName: projectName ?? null,
                department: department ?? null,
                designation: designation ?? null,
                customFields: customFields ?? null,
                status: 'draft',
                issuedById: user.id,
                remarks: remarks ?? null,
            },
            include: {
                employee: { select: { id: true, firstName: true, lastName: true, email: true } },
                template: { select: { id: true, name: true } },
            },
        });

        res.status(201).json(cert);
    } catch (error: any) {
        if (error.code === 'P2002') {
            return res.status(400).json({ error: 'Certificate number conflict, please retry' });
        }
        res.status(500).json({ error: 'Failed to create certificate', details: error.message });
    }
};

export const updateCertificate = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'Certificate', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for Certificate' });
        }

        const { id } = req.params;
        const existing = await prisma.certificate.findFirst({
            where: { id, companyId: user.companyId },
        });
        if (!existing) return res.status(404).json({ error: 'Certificate not found' });
        if (existing.status === 'revoked') {
            return res.status(400).json({ error: 'Cannot edit a revoked certificate' });
        }

        const {
            title, issuedDate, expiryDate, templateId,
            courseName, duration, grade, score,
            internshipRole, guideName, projectName,
            department, designation, customFields, remarks,
        } = req.body;

        const updated = await prisma.certificate.update({
            where: { id },
            data: {
                ...(title !== undefined && { title }),
                ...(issuedDate !== undefined && { issuedDate: new Date(issuedDate) }),
                ...(expiryDate !== undefined && { expiryDate: expiryDate ? new Date(expiryDate) : null }),
                ...(templateId !== undefined && { templateId }),
                ...(courseName !== undefined && { courseName }),
                ...(duration !== undefined && { duration }),
                ...(grade !== undefined && { grade }),
                ...(score !== undefined && { score }),
                ...(internshipRole !== undefined && { internshipRole }),
                ...(guideName !== undefined && { guideName }),
                ...(projectName !== undefined && { projectName }),
                ...(department !== undefined && { department }),
                ...(designation !== undefined && { designation }),
                ...(customFields !== undefined && { customFields }),
                ...(remarks !== undefined && { remarks }),
                // status yahan se kabhi set nahi hota: lifecycle issue/revoke endpoints se chalti hai.
            },
        });

        res.json(updated);
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to update certificate' });
    }
};

export const deleteCertificate = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'Certificate', 'delete')) {
            return res.status(403).json({ error: 'Access denied: No delete rights for Certificate' });
        }

        const { id } = req.params;
        const existing = await prisma.certificate.findFirst({
            where: { id, companyId: user.companyId },
        });
        if (!existing) return res.status(404).json({ error: 'Certificate not found' });
        if (existing.status === 'issued') {
            return res.status(400).json({ error: 'Cannot delete an issued certificate. Revoke it first.' });
        }

        // Delete PDF file if exists
        if (existing.pdfPath) {
            await StorageService.deleteFile(existing.pdfPath, user.companyId);
        }

        await prisma.certificate.delete({ where: { id } });
        res.json({ message: 'Certificate deleted successfully' });
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to delete certificate' });
    }
};

export const revokeCertificate = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'Certificate', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { id } = req.params;
        const { reason } = req.body;

        const outcome = await prisma.$transaction(async (tx): Promise<CertificateTransitionOutcome> => {
            const existing = await tx.certificate.findFirst({
                where: { id, companyId: user.companyId },
            });
            if (!existing) return { kind: 'notfound' };
            if (!canTransitionCertificate(existing.status, 'revoked')) {
                return { kind: 'invalid', status: existing.status };
            }

            // Conditional claim: sirf tab revoke hota hai jab status abhi bhi wahi ho.
            const claimed = await tx.certificate.updateMany({
                where: { id, companyId: user.companyId, status: existing.status },
                data: {
                    status: 'revoked',
                    remarks: reason ? `[REVOKED] ${reason}` : '[REVOKED]',
                },
            });
            if (claimed.count === 0) return { kind: 'conflict' };

            const certificate = await tx.certificate.findUnique({ where: { id } });
            return { kind: 'ok', certificate };
        });

        sendCertificateTransition(res, outcome, 'revoke');
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to revoke certificate' });
    }
};

export const issueCertificate = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'Certificate', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { id } = req.params;

        const outcome = await prisma.$transaction(async (tx): Promise<CertificateTransitionOutcome> => {
            const existing = await tx.certificate.findFirst({
                where: { id, companyId: user.companyId },
            });
            if (!existing) return { kind: 'notfound' };
            if (!canTransitionCertificate(existing.status, 'issued')) {
                return { kind: 'invalid', status: existing.status };
            }

            // Conditional claim: double issue race me sirf ek request jeetti hai.
            const claimed = await tx.certificate.updateMany({
                where: { id, companyId: user.companyId, status: existing.status },
                data: { status: 'issued' },
            });
            if (claimed.count === 0) return { kind: 'conflict' };

            const certificate = await tx.certificate.findUnique({ where: { id } });
            return { kind: 'ok', certificate };
        });

        sendCertificateTransition(res, outcome, 'issue');
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to issue certificate' });
    }
};

export const generateCertificatePDF = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'Certificate', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { id } = req.params;
        const cert = await prisma.certificate.findFirst({
            where: { id, companyId: user.companyId },
            include: {
                employee: true,
                student: true,
                template: true,
                company: true,
            },
        });
        if (!cert) return res.status(404).json({ error: 'Certificate not found' });
        if (cert.status !== 'issued') {
            return res.status(400).json({ error: 'Certificate must be issued before generating PDF' });
        }

        // D12-B1: rendering/variables/storage shared service me hai (bulk bhi wahi use karega).
        try {
            const { pdfPath } = await renderCertificatePdf(cert);
            return res.json({ success: true, pdfPath, message: 'PDF generated successfully' });
        } catch (pdfError: any) {
            console.error('PDF generation error:', pdfError.message);
            return res.status(500).json({ error: 'PDF generation failed', details: pdfError.message });
        }
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to generate certificate PDF', details: error.message });
    }
};

export const downloadCertificatePDF = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'Certificate', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { id } = req.params;
        const cert = await prisma.certificate.findFirst({
            where: { id, companyId: user.companyId },
        });
        if (!cert) return res.status(404).json({ error: 'Certificate not found' });
        if (!cert.pdfPath) return res.status(404).json({ error: 'PDF not generated yet. Generate PDF first.' });

        const stream = await StorageService.getFileStream(cert.pdfPath, cert.companyId);
        if (!stream) {
            return res.status(404).json({ error: 'PDF file not found on storage' });
        }

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${cert.certificateNo}.pdf"`);
        stream.pipe(res);
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to download PDF' });
    }
};

export const sendCertificateEmail = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'Certificate', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { id } = req.params;
        const cert = await prisma.certificate.findFirst({
            where: { id, companyId: user.companyId },
            include: {
                employee: { select: { firstName: true, lastName: true, email: true } },
                student: { select: { firstName: true, lastName: true, email: true } },
                company: { select: { name: true } },
            },
        });
        if (!cert) return res.status(404).json({ error: 'Certificate not found' });
        if (cert.status !== 'issued') {
            return res.status(400).json({ error: 'Certificate must be issued before sending email' });
        }
        if (!cert.pdfPath) return res.status(400).json({ error: 'Generate PDF first before sending email' });

        // Shared helper: user values escaped (recipient name, title, certificate no, company).
        const { recipientEmail, subject, body } = buildCertificateEmailContent(cert);
        if (!recipientEmail) return res.status(400).json({ error: 'Recipient email not found' });

        const pdfBuffer = await StorageService.getFileBuffer(cert.pdfPath, cert.companyId);
        if (!pdfBuffer) {
            return res.status(404).json({ error: 'PDF file not found on storage. Regenerate PDF first.' });
        }

        // Use existing email service
        const { sendEmail } = await import('../services/email.service');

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

        await prisma.certificate.update({ where: { id }, data: { emailSentAt: new Date() } });

        res.json({ success: true, message: `Certificate emailed to ${recipientEmail}` });
    } catch (error: any) {
        console.error('Email error:', error);
        res.status(500).json({ error: 'Failed to send email', details: error.message });
    }
};
