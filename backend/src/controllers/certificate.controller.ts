import { Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import { StorageService } from '../services/storage.service';
import { escapeHtml } from '../utils/html';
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

/** Replace {{variable}} placeholders in template content (values HTML-escaped) */
function renderTemplate(content: string, vars: Record<string, string>): string {
    return content.replace(/\{\{(\w+)\}\}/g, (_, key) => {
        const value = vars[key];
        if (value === undefined || value === null) return `{{${key}}}`;
        return escapeHtml(value);
    });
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

        // Build variables for template rendering
        const emp = cert.employee;
        const stu = cert.student;
        const recipientName = stu ? `${stu.firstName} ${stu.lastName}` : (emp ? `${emp.firstName} ${emp.lastName}` : '');
        const doj = emp?.dateOfJoining
            ? new Date(emp.dateOfJoining).toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' })
            : '';
        const issuedDate = new Date(cert.issuedDate).toLocaleDateString('en-IN', {
            day: '2-digit', month: 'long', year: 'numeric',
        });

        const baseVariables: Record<string, string> = {
            employee_name: recipientName,
            student_name: stu ? `${stu.firstName} ${stu.lastName}` : '',
            recipient_name: recipientName,
            student_id: stu?.studentId ?? '',
            employee_id: stu?.studentId ?? (emp?.employeeId ?? ''),
            student_email: stu?.email ?? '',
            employee_email: stu?.email ?? (emp?.email ?? ''),
            issued_date: issuedDate,
            certificate_no: cert.certificateNo,
            company_name: cert.company.name,
            course_name: cert.courseName ?? '',
            duration: cert.duration ?? '',
            grade: cert.grade ?? '',
            score: cert.score ?? '',
            internship_role: cert.internshipRole ?? '',
            guide_name: cert.guideName ?? '',
            project_name: cert.projectName ?? '',
            department: cert.department ?? '',
            designation: cert.designation ?? '',
            date_of_joining: doj,
            title: cert.title,
        };
        const customVariables = (cert.customFields && typeof cert.customFields === 'object' && !Array.isArray(cert.customFields))
            ? cert.customFields as Record<string, string>
            : {};
        // customFields sirf extra keys add kar sakte hain - base values (certificate_no etc.) override nahi.
        const variables: Record<string, string> = { ...customVariables, ...baseVariables };

        // Use template content or a default HTML
        let htmlContent = cert.template?.content ?? getDefaultTemplate(cert.type);
        htmlContent = renderTemplate(htmlContent, variables);

        // Generate PDF via Gotenberg
        try {
            const GOTENBERG_URL = process.env.GOTENBERG_URL ?? 'http://gotenberg:3000';
            const FormData = (await import('form-data')).default;
            const axios = (await import('axios')).default;

            const company = cert.company;
            let css = `
                @page {
                    margin: ${company.pdfContinuationTop}px ${company.pdfMarginRight}px ${company.pdfMarginBottom}px ${company.pdfMarginLeft}px;
                }
                @page :first {
                    margin-top: ${company.pdfMarginTop}px;
                }
                body { font-family: Arial, sans-serif; font-size: 14px; }
            `;

            const fullHtml = `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><style>${css}</style></head>
<body>${htmlContent}</body>
</html>`;

            const form = new FormData();
            form.append('files', Buffer.from(fullHtml), { filename: 'index.html', contentType: 'text/html' });

            const pdfResponse = await axios.post(
                `${GOTENBERG_URL}/forms/chromium/convert/html`,
                form,
                { headers: form.getHeaders(), responseType: 'arraybuffer', timeout: 30000 },
            );

            // Save PDF to S3 storage
            const fileName = `certificates/${cert.certificateNo.replace(/[^a-zA-Z0-9-]/g, '_')}_${Date.now()}.pdf`;
            const fileUrl = await StorageService.uploadFile(Buffer.from(pdfResponse.data), fileName, 'application/pdf', cert.companyId);

            // Old PDF cleanup
            if (cert.pdfPath) {
                await StorageService.deleteFile(cert.pdfPath, cert.companyId);
            }

            await prisma.certificate.update({ where: { id }, data: { pdfPath: fileUrl } });

            return res.json({ success: true, pdfPath: fileUrl, message: 'PDF generated successfully' });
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

        const recipientEmail = cert.student?.email || cert.employee?.email;
        if (!recipientEmail) return res.status(400).json({ error: 'Recipient email not found' });

        const pdfBuffer = await StorageService.getFileBuffer(cert.pdfPath, cert.companyId);
        if (!pdfBuffer) {
            return res.status(404).json({ error: 'PDF file not found on storage. Regenerate PDF first.' });
        }

        // Use existing email service
        const { sendEmail } = await import('../services/email.service');

        const recipientName = cert.student ? `${cert.student.firstName} ${cert.student.lastName}` : (cert.employee ? `${cert.employee.firstName} ${cert.employee.lastName}` : 'Recipient');
        const subject = `Your ${cert.title} — ${cert.company.name}`;
        const body = `
            <p>Dear ${recipientName},</p>
            <p>Please find attached your <strong>${cert.title}</strong> (Certificate No: <strong>${cert.certificateNo}</strong>).</p>
            <p>Issued by: <strong>${cert.company.name}</strong></p>
            <p>Issue Date: <strong>${new Date(cert.issuedDate).toLocaleDateString('en-IN')}</strong></p>
            <br/>
            <p>Regards,<br/>${cert.company.name}</p>
        `;

        await sendEmail(
            recipientEmail,
            subject,
            body,
            [{ filename: `${cert.certificateNo}.pdf`, content: pdfBuffer }]
        );

        await prisma.certificate.update({ where: { id }, data: { emailSentAt: new Date() } });

        res.json({ success: true, message: `Certificate emailed to ${recipientEmail}` });
    } catch (error: any) {
        console.error('Email error:', error);
        res.status(500).json({ error: 'Failed to send email', details: error.message });
    }
};

// ─── Default Templates ────────────────────────────────────────────────────────

function getDefaultTemplate(type: string): string {
    const styles = `
        <style>
            body { font-family: Georgia, serif; color: #1a1a2e; margin: 0; padding: 40px; }
            .cert-border { border: 8px double #c8a951; padding: 40px; min-height: 500px; text-align: center; }
            .cert-title { font-size: 36px; font-weight: bold; color: #1a1a2e; margin: 20px 0 10px; letter-spacing: 2px; }
            .cert-subtitle { font-size: 14px; color: #666; text-transform: uppercase; letter-spacing: 4px; }
            .cert-name { font-size: 28px; color: #c8a951; font-style: italic; margin: 30px 0; border-bottom: 2px solid #c8a951; display: inline-block; padding-bottom: 8px; }
            .cert-body { font-size: 15px; line-height: 1.8; margin: 20px 40px; color: #333; }
            .cert-footer { margin-top: 60px; display: flex; justify-content: space-around; }
            .cert-sign { text-align: center; }
            .cert-sign-line { width: 160px; border-top: 1px solid #333; margin: 0 auto 6px; }
            .cert-sign-label { font-size: 11px; color: #666; text-transform: uppercase; letter-spacing: 1px; }
            .cert-no { font-size: 11px; color: #999; margin-top: 30px; }
            .cert-date { font-size: 13px; color: #555; margin: 10px 0; }
            .badge { display: inline-block; background: #1a1a2e; color: #c8a951; padding: 6px 20px; border-radius: 4px; font-size: 13px; margin: 10px 0; }
        </style>
    `;

    if (type === 'course') {
        return `${styles}
<div class="cert-border">
    <div class="cert-subtitle">Certificate of Completion</div>
    <div class="cert-title">{{company_name}}</div>
    <p class="cert-body">This is to certify that</p>
    <div class="cert-name">{{employee_name}}</div>
    <p class="cert-body">
        has successfully completed the course<br/>
        <strong>{{course_name}}</strong><br/>
        with a duration of <strong>{{duration}}</strong>
        <span id="grade-block">and was awarded a grade of <strong>{{grade}}</strong></span>.
    </p>
    <div class="badge">Score: {{score}}</div>
    <p class="cert-date">Issued on: {{issued_date}}</p>
    <div class="cert-footer">
        <div class="cert-sign">
            <div class="cert-sign-line"></div>
            <div class="cert-sign-label">Authorized Signatory</div>
        </div>
        <div class="cert-sign">
            <div class="cert-sign-line"></div>
            <div class="cert-sign-label">Date</div>
        </div>
    </div>
    <p class="cert-no">Certificate No: {{certificate_no}}</p>
</div>`;
    }

    if (type === 'internship') {
        return `${styles}
<div class="cert-border">
    <div class="cert-subtitle">Certificate of Internship</div>
    <div class="cert-title">{{company_name}}</div>
    <p class="cert-body">This is to certify that</p>
    <div class="cert-name">{{employee_name}}</div>
    <p class="cert-body">
        has successfully completed an internship as <strong>{{internship_role}}</strong><br/>
        working on the project <strong>{{project_name}}</strong><br/>
        for a duration of <strong>{{duration}}</strong>.<br/>
        Under the guidance of <strong>{{guide_name}}</strong>.
    </p>
    <p class="cert-body">We wish them the very best in their future endeavours.</p>
    <p class="cert-date">Issued on: {{issued_date}}</p>
    <div class="cert-footer">
        <div class="cert-sign">
            <div class="cert-sign-line"></div>
            <div class="cert-sign-label">Authorized Signatory</div>
        </div>
        <div class="cert-sign">
            <div class="cert-sign-line"></div>
            <div class="cert-sign-label">HR Manager</div>
        </div>
    </div>
    <p class="cert-no">Certificate No: {{certificate_no}}</p>
</div>`;
    }

    if (type === 'experience') {
        return `${styles}
<div style="padding: 40px; font-family: Arial, sans-serif;">
    <h2 style="text-align:center; text-transform:uppercase; letter-spacing:3px; color:#1a1a2e;">Experience Letter</h2>
    <p><strong>Date:</strong> {{issued_date}}</p>
    <p><strong>To Whomsoever It May Concern</strong></p>
    <br/>
    <p>
        This is to certify that <strong>{{employee_name}}</strong> (Employee ID: {{employee_id}}) 
        was employed with <strong>{{company_name}}</strong> in the capacity of 
        <strong>{{designation}}</strong> in the <strong>{{department}}</strong> Department.
    </p>
    <p>
        {{employee_name}} joined us on <strong>{{date_of_joining}}</strong> and 
        worked with us till <strong>{{issued_date}}</strong>.
    </p>
    <p>
        During their tenure, {{employee_name}} proved to be a dedicated and hardworking professional. 
        We wish them all the best in their future endeavours.
    </p>
    <br/>
    <p>Regards,</p>
    <br/><br/>
    <p><strong>Authorized Signatory</strong></p>
    <p>{{company_name}}</p>
    <p style="font-size:11px; color:#999; margin-top:40px;">Ref: {{certificate_no}}</p>
</div>`;
    }

    // custom / default
    return `${styles}
<div class="cert-border">
    <div class="cert-subtitle">{{company_name}}</div>
    <div class="cert-title">{{title}}</div>
    <p class="cert-body">This is to certify that</p>
    <div class="cert-name">{{employee_name}}</div>
    <p class="cert-body">has successfully fulfilled all requirements for this certificate.</p>
    <p class="cert-date">Issued on: {{issued_date}}</p>
    <div class="cert-footer">
        <div class="cert-sign">
            <div class="cert-sign-line"></div>
            <div class="cert-sign-label">Authorized Signatory</div>
        </div>
    </div>
    <p class="cert-no">Certificate No: {{certificate_no}}</p>
</div>`;
}
