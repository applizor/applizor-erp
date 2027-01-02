import { Response } from 'express';
import { DocumentGenerationService } from '../services/document.service';
import { PDFService } from '../services/pdf.service';
import { notifyDocumentStatus } from '../services/email.service';
import { NotificationService } from '../services/notification.service';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import { StorageService } from '../services/storage.service';
import { buildContentDisposition } from '../utils/http';
import { escapeHtml } from '../utils/html';

export const generateDocument = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!PermissionService.hasBasicPermission(user, 'Document', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for Document' });
        }

        if (!req.file) {
            return res.status(400).json({ error: 'Template file (.docx) is required' });
        }

        const dataStr = req.body.data;
        let data = {};
        if (dataStr) {
            try {
                data = JSON.parse(dataStr);
            } catch (e) {
                return res.status(400).json({ error: 'Invalid JSON data' });
            }
        }

        const docxBuffer = await DocumentGenerationService.generateDocx(req.file.buffer, data);
        const pdfBuffer = await DocumentGenerationService.convertToPdf(docxBuffer);

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'attachment; filename=generated.pdf');
        res.send(pdfBuffer);
    } catch (error: any) {
        console.error('Generation Error:', error);
        res.status(500).json({ error: error.message });
    }
};

export const healthCheck = async (req: any, res: Response) => {
    res.json({ status: 'Document Engine Service is Ready' });
};

const buildDocumentContext = async (employeeId?: string, clientId?: string, companyId?: string) => {
    let employee: any = null;
    let client: any = null;
    let company: any = null;

    if (employeeId) {
        employee = await prisma.employee.findUnique({
            where: { id: employeeId },
            include: { department: true, position: true, company: true }
        });
        if (employee) company = employee.company;
    }

    if (clientId) {
        client = await prisma.client.findUnique({
            where: { id: clientId }
        });
        if (client && !company) {
            company = await prisma.company.findUnique({ where: { id: client.companyId } });
        }
    }

    if (!company && companyId) {
        company = await prisma.company.findUnique({ where: { id: companyId } });
    }

    return {
        employee: employee ? {
            ...employee,
            salary: employee.salary ? employee.salary.toString() : '',
            joiningDate: employee.dateOfJoining,
        } : null,
        client,
        company,
        departmentName: employee?.department?.name || '',
        positionTitle: employee?.position?.title || '',
        companyName: company?.name || '',
        dateOfJoining: employee?.dateOfJoining ? new Date(employee.dateOfJoining).toLocaleDateString() : '',
        salary: employee?.salary ? employee.salary.toString() : '',
        currentDate: new Date().toLocaleDateString(),
    };
};

const getTemplateReplacements = async (data: any) => {
    const companySignatureBase64 = await PDFService.getImageBase64(data.company?.digitalSignature, data.company?.id);
    const companyLogoBase64 = await PDFService.getImageBase64(data.company?.logo, data.company?.id);

    return {
        '[DATE]': escapeHtml(new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })),
        '[CURRENT_DATE]': escapeHtml(new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })),
        '[COMPANY_NAME]': escapeHtml(data.company?.name || ''),
        '[COMPANY_ADDRESS]': escapeHtml(data.company?.address || ''),
        '[COMPANY_PHONE]': escapeHtml(data.company?.phone || ''),
        '[COMPANY_EMAIL]': escapeHtml(data.company?.email || ''),
        '[COMPANY_GSTIN]': escapeHtml(data.company?.gstin || ''),
        '[COMPANY_PAN]': escapeHtml(data.company?.pan || ''),
        '[EMPLOYEE_NAME]': escapeHtml(data.employee ? `${data.employee.firstName} ${data.employee.lastName || ''}`.trim() : ''),
        '[EMPLOYEE_ID]': escapeHtml(data.employee?.employeeId || ''),
        '[EMPLOYEE_CODE]': escapeHtml(data.employee?.employeeId || ''),
        '[DESIGNATION]': escapeHtml(data.employee?.position?.title || ''),
        '[DEPARTMENT]': escapeHtml(data.employee?.department?.name || ''),
        '[JOINING_DATE]': escapeHtml(data.employee?.joiningDate ? new Date(data.employee.joiningDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : ''),
        '[EXIT_DATE]': escapeHtml(data.employee?.exitDate ? new Date(data.employee.exitDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : ''),
        '[SALARY]': escapeHtml(data.employee?.salary ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: data.company?.currency || 'INR' }).format(Number(data.employee.salary)) : ''),
        '[CTC_ANNUAL]': escapeHtml(data.employee?.salary ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: data.company?.currency || 'INR' }).format(Number(data.employee.salary)) : ''),
        '[SIGNATURE]': companySignatureBase64 ? `<img src="${companySignatureBase64}" style="max-height: 60px; display: block;" alt="Authorized Signatory" />` : '[SIGNATURE]',
        '[COMPANY_SIGNATURE]': companySignatureBase64 ? `<img src="${companySignatureBase64}" style="max-height: 60px; display: block;" alt="Authorized Signatory" />` : '[COMPANY_SIGNATURE]',
        '[AUTHORIZED_SIGNATORY_SIGNATURE]': companySignatureBase64 ? `<img src="${companySignatureBase64}" style="max-height: 60px; display: block;" alt="Authorized Signatory" />` : '[AUTHORIZED_SIGNATORY_SIGNATURE]',
        '[EMPLOYEE_EMAIL]': escapeHtml(data.employee?.email || ''),
        '[EMPLOYEE_PHONE]': escapeHtml(data.employee?.phone || ''),
        '[GENDER]': escapeHtml(data.employee?.gender || ''),
        '[DATE_OF_BIRTH]': escapeHtml(data.employee?.dateOfBirth ? new Date(data.employee.dateOfBirth).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : ''),
        '[COMPANY_LOGO]': companyLogoBase64 ? `<img src="${companyLogoBase64}" style="max-height: 60px; display: block;" alt="Company Logo" />` : '[COMPANY_LOGO]',
        '[BLOOD_GROUP]': escapeHtml(data.employee?.bloodGroup || ''),
        '[MARITAL_STATUS]': escapeHtml(data.employee?.maritalStatus || ''),
        '[CURRENT_ADDRESS]': escapeHtml(data.employee?.currentAddress || ''),
        '[PERMANENT_ADDRESS]': escapeHtml(data.employee?.permanentAddress || ''),
        '[EMPLOYEE_STATUS]': escapeHtml(data.employee?.status || ''),
        '[WORK_LOCATION]': escapeHtml(data.employee?.workLocation || ''),
        '[EMPLOYMENT_TYPE]': escapeHtml(data.employee?.employmentType || ''),

        // Client Replacements
        '[CLIENT_NAME]': escapeHtml(data.client?.name || ''),
        '[CLIENT_COMPANY]': escapeHtml(data.client?.companyName || data.client?.company || data.client?.name || ''),
        '[CLIENT_EMAIL]': escapeHtml(data.client?.email || ''),
        '[CLIENT_PHONE]': escapeHtml(data.client?.phone || data.client?.mobile || ''),
        '[CLIENT_ADDRESS]': escapeHtml(data.client?.address || ''),
        '[CLIENT_CITY]': escapeHtml(data.client?.city || ''),
        '[CLIENT_STATE]': escapeHtml(data.client?.state || ''),
        '[CLIENT_GSTIN]': escapeHtml(data.client?.gstin || ''),
        '[CLIENT_PAN]': escapeHtml(data.client?.pan || ''),
        '[CLIENT_WEBSITE]': escapeHtml(data.client?.website || ''),
    };
};

export const previewDocument = async (req: AuthRequest, res: Response) => {
    try {
        const { templateId, employeeId, clientId, useLetterhead } = req.body;
        const user = req.user;

        if (!PermissionService.hasBasicPermission(user, 'Document', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        if (!templateId) {
            return res.status(400).json({ error: 'templateId is required' });
        }

        const template = await prisma.documentTemplate.findUnique({ where: { id: templateId } });
        if (!template) return res.status(404).json({ error: 'Template not found' });

                const data: any = await buildDocumentContext(employeeId, clientId, user.companyId);
        data.useLetterhead = !!useLetterhead;
        data.pdfMarginTop = template.pdfMarginTop;
        data.pdfMarginBottom = template.pdfMarginBottom;
        data.pdfMarginLeft = template.pdfMarginLeft;
        data.pdfMarginRight = template.pdfMarginRight;
        data.pdfContinuationTop = template.pdfContinuationTop;

        if (template.content) {
            let processedHtml = template.content;
            const replacements = await getTemplateReplacements(data);

            Object.entries(replacements).forEach(([key, value]) => {
                // Plain values are already escaped in getTemplateReplacements; keep generated <img> tags intact.
                processedHtml = processedHtml.replace(
                    new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
                    () => value,
                );
            });

            return res.json({ html: processedHtml });
        }
        return res.status(400).json({ error: 'Preview available only for Rich Text templates' });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export type DocumentRecordError = 'employee_not_found' | 'content_missing';

export interface CreateDocumentRecordOptions {
    companyId: string;
    uploadedById: string;
    template: any;
    employeeId?: string;
    clientId?: string;
    useLetterhead?: boolean;
    customContent?: string;
    saveAsDraft?: boolean;
}

export interface CreateDocumentRecordResult {
    document?: any;
    error?: DocumentRecordError;
}

/**
 * D12-B3: single `/publish` aur bulk generation ka shared core.
 *
 * - employee hamesha caller ki company me resolve hota hai (cross-tenant => employee_not_found)
 * - `Document.companyId` hamesha caller ki company hoti hai (employee/client data se kabhi nahi)
 * - storage key company-prefixed aur unique hai (do tenants same naam se collide na karein)
 * - template content ya legacy DOCX dono support hote hain
 */
export async function createDocumentRecord(options: CreateDocumentRecordOptions): Promise<CreateDocumentRecordResult> {
    const { companyId, uploadedById, template } = options;

    // D12-B3: employee hamesha caller ki company me resolve hota hai.
    // Pehle lookup bina company filter ke tha -> cross-tenant employee ka
    // data/companyId document me chala jata tha.
    if (options.employeeId) {
        const employee = await prisma.employee.findFirst({
            where: { id: options.employeeId, companyId },
            select: { id: true },
        });
        if (!employee) {
            return { error: 'employee_not_found' };
        }
    }

    const data: any = await buildDocumentContext(options.employeeId, options.clientId, companyId);
    if (options.employeeId && !data.employee) {
        return { error: 'employee_not_found' };
    }

    data.useLetterhead = !!options.useLetterhead;
    data.pdfMarginTop = template.pdfMarginTop;
    data.pdfMarginBottom = template.pdfMarginBottom;
    data.pdfMarginLeft = template.pdfMarginLeft;
    data.pdfMarginRight = template.pdfMarginRight;
    data.pdfContinuationTop = template.pdfContinuationTop;

    let pdfBuffer: Buffer | null = null;
    const finalContent = options.customContent || template.content;

    if (finalContent) {
        pdfBuffer = await PDFService.generateGenericPDF(finalContent, data);
    } else if (template.filePath) {
        const templateBuffer = await StorageService.getFileBuffer(template.filePath, companyId);
        if (templateBuffer) {
            const docxBuffer = await DocumentGenerationService.generateDocx(templateBuffer, data);
            pdfBuffer = await DocumentGenerationService.convertToPdf(docxBuffer);
        }
    }

    if (!pdfBuffer) {
        return { error: 'content_missing' };
    }

    const recipientName = data.employee
        ? `${data.employee.firstName}_${data.employee.lastName || ''}`
        : (data.client ? data.client.name : 'Document');
    const safeRecipient = String(recipientName).replace(/[^a-zA-Z0-9-_]/g, '_');
    const safeTemplateName = String(template.name || 'template').replace(/[^a-zA-Z0-9-_]/g, '_');
    const fileName = `documents/${companyId}/${safeRecipient}_${safeTemplateName}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.pdf`;

    const fileUrl = await StorageService.uploadFile(pdfBuffer, fileName, 'application/pdf', companyId);
    const status = options.saveAsDraft ? 'draft' : 'pending_signature';

    const document = await prisma.document.create({
        data: {
            companyId,
            employeeId: options.employeeId || undefined,
            clientId: options.clientId || undefined,
            name: `${template.name} - ${new Date().toLocaleDateString()}`,
            type: template.type,
            filePath: fileUrl,
            fileSize: pdfBuffer.length,
            status: status,
            workflowType: 'signature_required',
            uploadedById
        }
    });

    return { document };
}

export const createDocument = async (req: AuthRequest, res: Response) => {
    try {
        const { templateId, employeeId, clientId, useLetterhead, customContent, saveAsDraft } = req.body;
        const user = req.user;

        if (!PermissionService.hasBasicPermission(user, 'Document', 'create')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        if (!templateId) {
            return res.status(400).json({ error: 'templateId is required' });
        }

        const template = await prisma.documentTemplate.findUnique({ where: { id: templateId } });
        if (!template) return res.status(404).json({ error: 'Template not found' });

        const result = await createDocumentRecord({
            companyId: user.companyId,
            uploadedById: user.id,
            template,
            employeeId,
            clientId,
            useLetterhead,
            customContent,
            saveAsDraft,
        });

        if (result.error === 'employee_not_found') {
            return res.status(404).json({ error: 'Employee not found' });
        }
        if (result.error === 'content_missing') {
            return res.status(500).json({ error: 'Content missing or failed to generate PDF' });
        }

        res.json(result.document);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const uploadSignedDocument = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user;

        const canManage = PermissionService.hasBasicPermission(user, 'Document', 'update') ||
            PermissionService.hasBasicPermission(user, 'Document', 'create');

        const document = await prisma.document.findUnique({
            where: { id },
            include: { employee: true }
        });

        if (!document) return res.status(404).json({ error: 'Document not found' });
        if (!canManage && (document.employee?.userId !== user.id)) {
            return res.status(403).json({ error: 'Access denied' });
        }
        if (!req.file) return res.status(400).json({ error: 'Signed PDF is required' });

        // Sanitize document name to remove slashes and other unsafe characters
        const safeDocName = document.name.replace(/[^a-zA-Z0-9-_]/g, '_');
        const signedFileName = `documents/signed_${safeDocName}_${Date.now()}.pdf`;

        const fileUrl = await StorageService.uploadFile(req.file.buffer, signedFileName, req.file.mimetype || 'application/pdf');

        const updated = await prisma.document.update({
            where: { id },
            data: {
                signedFilePath: fileUrl,
                status: 'submitted',
                rejectionReason: null
            }
        });

        res.json(updated);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const reviewDocument = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { status, remarks } = req.body;
        const user = req.user;

        if (!PermissionService.hasBasicPermission(user, 'Document', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        if (!['approved', 'rejected'].includes(status)) {
            return res.status(400).json({ error: 'Invalid status' });
        }

        const existing = await prisma.document.findFirst({ where: { id, companyId: req.user!.companyId } });
        if (!existing) return res.status(404).json({ error: 'Not found' });

        const updated = await prisma.document.update({
            where: { id },
            data: {
                status,
                rejectionReason: status === 'rejected' ? remarks : null
            },
            include: { employee: true, client: true }
        });

        // Notify Owner
        try {
            if (updated.employeeId && updated.employee?.email) {
                await notifyDocumentStatus(updated, updated.employee.email, status, remarks);
            } else if (updated.clientId && updated.client?.email) {
                await notifyDocumentStatus(updated, updated.client.email, status, remarks);
            }
        } catch (emailError) {
            console.error('Failed to send document review email:', emailError);
        }

        // Phase 2.5 in-app notification: client document status change par main client
        // (`client:{id}`) + active team members (`client_member:{id}`) ko.
        try {
            const companyId = updated.client?.companyId ?? updated.companyId;
            if (updated.clientId && companyId) {
                const title = status === 'approved' ? 'Document approved' : 'Document rejected';
                const message = `"${updated.name}" was ${status}${status === 'rejected' && remarks ? `: ${remarks}` : ''}`;
                const type = status === 'approved' ? 'success' : 'warning';

                await NotificationService.createNotification({
                    companyId,
                    clientId: updated.clientId,
                    title,
                    message,
                    type,
                    link: '/portal/documents',
                });

                const members = await prisma.clientTeamMember.findMany({
                    where: { clientId: updated.clientId, companyId, status: 'active' },
                    select: { id: true },
                });
                for (const member of members) {
                    await NotificationService.createNotification({
                        companyId,
                        clientTeamMemberId: member.id,
                        title,
                        message,
                        type,
                        link: '/portal/documents',
                    });
                }
            }
        } catch (notificationError) {
            console.error('Failed to send document review in-app notification:', notificationError);
        }

        res.json(updated);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const updateDocument = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user;

        if (!PermissionService.hasBasicPermission(user, 'Document', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const document = await prisma.document.findFirst({ where: { id, companyId: req.user!.companyId } });
        if (!document) return res.status(404).json({ error: 'Document not found' });

        const { workflowType } = req.body;
        const data: any = {};
        if (workflowType && ['standard', 'signature_required'].includes(workflowType)) {
            data.workflowType = workflowType;
        }

        if (Object.keys(data).length === 0) {
            return res.status(400).json({ error: 'No valid fields to update' });
        }

        const updated = await prisma.document.update({
            where: { id },
            data
        });

        res.json(updated);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const deleteDocument = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user;

        if (!PermissionService.hasBasicPermission(user, 'Document', 'delete')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const document = await prisma.document.findFirst({ where: { id, companyId: req.user!.companyId } });
        if (!document) return res.status(404).json({ error: 'Document not found' });

        // Check Scope: If user has 'delete: all', allow. 
        // If 'delete: owned', check ownership.
        const scope = PermissionService.getPermissionScope(user, 'Document', 'delete');
        const isOwner = (document as any).uploadedById === user.id;

        if (!scope.all && !isOwner) {
            return res.status(403).json({ error: 'Access denied: You can only delete your own documents' });
        }

        if (document.filePath) {
            await StorageService.deleteFile(document.filePath);
        }

        if (document.signedFilePath) {
            await StorageService.deleteFile(document.signedFilePath);
        }

        await prisma.document.delete({ where: { id } });
        res.json({ message: 'Document deleted successfully' });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const publishDocument = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user;

        if (!PermissionService.hasBasicPermission(user, 'Document', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const document = await prisma.document.findUnique({ where: { id } });
        if (!document) return res.status(404).json({ error: 'Document not found' });
        if (document.status === 'draft') {
            const updated = await prisma.document.update({
                where: { id },
                data: { status: 'pending_signature' }
            });
            return res.json(updated);
        }
        if (document.status === 'submitted' && document.workflowType === 'signature_required') {
            const updated = await prisma.document.update({
                where: { id },
                data: { status: 'pending_signature' }
            });
            return res.json(updated);
        }
        return res.status(400).json({ error: 'Document cannot be published in its current state' });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const generateFromTemplate = async (req: AuthRequest, res: Response) => {
    try {
        const { templateId, employeeId, clientId, useLetterhead } = req.body;
        const user = req.user;

        if (!PermissionService.hasBasicPermission(user, 'Document', 'create')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const template = await prisma.documentTemplate.findUnique({ where: { id: templateId } });
        if (!template) return res.status(404).json({ error: 'Template not found' });

        const data: any = await buildDocumentContext(employeeId, clientId, user.companyId);
        data.useLetterhead = !!useLetterhead;
        data.pdfMarginTop = template.pdfMarginTop;
        data.pdfMarginBottom = template.pdfMarginBottom;
        data.pdfMarginLeft = template.pdfMarginLeft;
        data.pdfMarginRight = template.pdfMarginRight;
        data.pdfContinuationTop = template.pdfContinuationTop;

        let pdfBuffer: Buffer | null = null;
        if (template.content) {
            pdfBuffer = await PDFService.generateGenericPDF(template.content, data);
        } else if (template.filePath) {
            const templateBuffer = await StorageService.getFileBuffer(template.filePath, user.companyId);
            if (templateBuffer) {
                const docxBuffer = await DocumentGenerationService.generateDocx(templateBuffer, data);
                pdfBuffer = await DocumentGenerationService.convertToPdf(docxBuffer);
            }
        }

        if (!pdfBuffer) {
            return res.status(500).json({ error: 'Content missing or failed to generate PDF' });
        }

        const recipientName = data.employee 
            ? `${data.employee.firstName}_${data.employee.lastName || ''}`
            : (data.client ? data.client.name : 'Document');

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', buildContentDisposition(`${recipientName.replace(/\s+/g, '_')}_${template.type}.pdf`));
        res.send(pdfBuffer);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

// Generic Upload for Employees (Guarded by Document.create)
export const uploadGenericDocument = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        // Check Document:create permission (Employees usually have this)
        if (!PermissionService.hasBasicPermission(user, 'Document', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for Document' });
        }

        const { type, name, employeeId } = req.body;

        if (!req.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }

        // Resolve Target Employee ID
        let targetEmployeeId = employeeId;

        // If employeeId is NOT provided, try to resolve from logged-in User
        if (!targetEmployeeId) {
            const linkedEmployee = await prisma.employee.findFirst({
                where: { userId: user.id }
            });
            if (linkedEmployee) targetEmployeeId = linkedEmployee.id;
        }

        if (!targetEmployeeId) {
            return res.status(400).json({ error: 'Target Employee ID is required' });
        }

        // Verify validity of target employee
        const employee = await prisma.employee.findUnique({ where: { id: targetEmployeeId } });
        if (!employee) return res.status(404).json({ error: 'Employee not found' });

        const safeName = (name || 'doc').replace(/[^a-zA-Z0-9-_]/g, '_');
        const fileName = `documents/${employee.firstName}_${safeName}_${Date.now()}_${req.file.originalname.replace(/[^a-zA-Z0-9-_\.]/g, '_')}`;

        const fileUrl = await StorageService.uploadFile(req.file.buffer, fileName, req.file.mimetype);

        const document = await prisma.document.create({
            data: {
                companyId: employee.companyId,
                employeeId: targetEmployeeId,
                name: name || req.file.originalname,
                type: type || 'General',
                filePath: fileUrl,
                fileSize: req.file.size,
                mimeType: req.file.mimetype,
                status: 'submitted',
                workflowType: 'standard',
                uploadedById: user.id
            }
        });

        res.status(201).json(document);
    } catch (error: any) {
        console.error('Generic Upload Error:', error);
        res.status(500).json({ error: error.message });
    }
};

export const generateInstantDocument = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        // Check permission (Use Create)
        if (!PermissionService.hasBasicPermission(user, 'Document', 'create')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { recipientName, designation, subject, content, date, useLetterhead } = req.body;

        // Fetch Company Details for Header/Footer
        const company = await prisma.company.findUnique({ where: { id: user.companyId } });
        if (!company) return res.status(404).json({ error: 'Company not found' });

        const data = {
            company,
            useLetterhead: !!useLetterhead,
            recipient: {
                name: recipientName,
                designation: designation
            },
            subject,
            date,
            content // Passes raw HTML from RichTextEditor
        };

        // Wrap content in a standard letter template if raw content is just body
        // But since we use generateGenericPDF, it expects variables or full HTML.
        // We can pre-wrap it or let generateGenericPDF handle layout.
        // Let's assume content is the BODY.
        // We will construct a simple wrapper if needed, but generateGenericPDF
        // applies a standard layout if <html> tags are missing.

        // We should inject the specific variables for "Instant Write"
        // generateGenericPDF replaces [COMPANY_NAME] etc.
        // But for Instant Write, we might want to ensure the Recipient info is top-left.
        // Let's prepend recipient block to the content if it's not a template.

        let finalContent = content;

        const pdfBuffer = await PDFService.generateGenericPDF(finalContent, data);

        const safeRecipientName = (recipientName || 'Document').replace(/\s+/g, '_');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', buildContentDisposition(`${safeRecipientName}_Letter.pdf`));
        res.send(pdfBuffer);

    } catch (error: any) {
        console.error('Instant Generation Error:', error);
        res.status(500).json({ error: error.message });
    }
};


