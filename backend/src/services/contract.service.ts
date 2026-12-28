import prisma from '../prisma/client';
import { PDFService } from './pdf.service';
import { sanitizeImageDataUri } from '../utils/html';

export class ContractService {

    static async createContract(data: {
        companyId: string;
        clientId: string;
        projectId?: string;
        creatorId: string;
        title: string;
        content: string;
        validFrom?: Date;
        validUntil?: Date;
        templateId?: string;
        contractValue?: number;
        currency?: string;
        contractType?: string;
    }) {
        // Handle empty strings for optional relation IDs
        const projectId = data.projectId === '' ? null : data.projectId;
        const templateId = data.templateId === '' ? null : data.templateId;

        // Diagnostic logging
        console.log('--- DIAGNOSTIC: PRISMA CONTRACT FIELDS ---');
        try {
            // @ts-ignore - access internal DMMF to see fields
            const fields = (prisma as any)._dmmf.modelMap.Contract.fields.map((f: any) => f.name);
            console.log('Contract fields in DMMF:', fields);
        } catch (e) {
            console.log('Failed to log DMMF fields');
        }
        console.log('Keys of prisma.contract:', Object.keys(prisma.contract));
        console.log('Sample data being sent:', { ...data, projectId, templateId, status: 'draft' });

        // Determine currency if not provided
        let finalCurrency = data.currency;
        if (!finalCurrency && data.clientId) {
            const client = await prisma.client.findUnique({
                where: { id: data.clientId },
                select: { currency: true }
            });
            if (client?.currency) finalCurrency = client.currency;
        }
        // Fallback to INR or Company default (could fetch company but defaulting INR for now as per schema)
        if (!finalCurrency) finalCurrency = 'INR';

        return await prisma.contract.create({
            data: {
                ...data,
                projectId,
                templateId,
                status: 'draft',
                currency: finalCurrency
            }
        });
    }

    static async getContracts(companyId: string, filters?: any) {
        return await prisma.contract.findMany({
            where: {
                companyId,
                ...filters
            },
            include: {
                client: { select: { name: true, company: true, email: true, receiveNotifications: true } },
                project: { select: { name: true } },
                creator: { select: { firstName: true, lastName: true } }
            },
            orderBy: { createdAt: 'desc' }
        });
    }

    static async logActivity(data: {
        contractId: string;
        type: string;
        ipAddress?: string;
        userAgent?: string;
        metadata?: any;
    }) {
        // Log to database
        await prisma.contractActivity.create({
            data: {
                contractId: data.contractId,
                type: data.type,
                ipAddress: data.ipAddress,
                userAgent: data.userAgent,
                metadata: data.metadata || {}
            }
        });

        // Update counters if applicable
        if (data.type === 'VIEWED') {
            await prisma.contract.update({
                where: { id: data.contractId },
                data: {
                    viewCount: { increment: 1 },
                    lastViewedAt: new Date()
                }
            });
        } else if (data.type === 'EMAIL_OPENED') {
            await prisma.contract.update({
                where: { id: data.contractId },
                data: {
                    emailOpens: { increment: 1 },
                    lastEmailOpenedAt: new Date()
                }
            });
        }
    }

    static async getContractById(id: string, companyId?: string) {
        const whereClause: any = { id };
        if (companyId) whereClause.companyId = companyId;
        return await prisma.contract.findFirst({
            where: whereClause,
            include: {
                client: true,
                company: true,
                project: true,
                creator: { select: { id: true, firstName: true, lastName: true, email: true } },
                activities: {
                    orderBy: { createdAt: 'desc' }
                }
            }
        });
    }

    static async updateContract(id: string, data: any, companyId?: string, opts?: { allowStatus?: boolean }) {
        const whereClause: any = { id };
        if (companyId) whereClause.companyId = companyId;
        const existing = await prisma.contract.findFirst({ where: whereClause });
        if (!existing) throw new Error('Contract not found');
        if (existing.status === 'signed') {
            throw new Error('Cannot edit a signed contract');
        }

        // Content lock: once the company has signed, title/content cannot change.
        if (existing.companySignedAt && ((data.content !== undefined && data.content !== existing.content) || (data.title !== undefined && data.title !== existing.title))) {
            throw new Error('Contract content is locked after company signature');
        }

        // Whitelist editable fields — ignore everything else (status, signatures,
        // companyId, creatorId, counters, timestamps, ...).
        const ALLOWED_FIELDS = ['title', 'content', 'clientId', 'projectId', 'templateId', 'validFrom', 'validUntil', 'contractType', 'contractValue', 'currency'];
        const updateData: any = {};
        for (const field of ALLOWED_FIELDS) {
            if (data[field] !== undefined) updateData[field] = data[field];
        }
        if (opts?.allowStatus && data.status) {
            updateData.status = data.status;
        }
        if (updateData.projectId === '') updateData.projectId = null;
        if (updateData.templateId === '') updateData.templateId = null;

        return await prisma.contract.update({
            where: { id },
            data: updateData
        });
    }

    static async signContract(id: string, signatureData: {
        signature: string; // Base64
        ip: string;
        name: string;
        signerId?: string;
        type?: 'client' | 'company';
        useLetterhead?: boolean;
    }, companyId?: string, clientId?: string) {
        const whereClause: any = { id };
        if (companyId) whereClause.companyId = companyId;
        if (clientId) whereClause.clientId = clientId;

        const contract = await prisma.contract.findFirst({
            where: whereClause,
            include: {
                company: true,
                client: true
            }
        });

        if (!contract) throw new Error('Contract not found');
        if (contract.status === 'signed') throw new Error('Contract already signed');
        if (contract.status === 'draft' && signatureData.type !== 'company') {
            const error: any = new Error('Draft contracts cannot be signed by the client');
            error.statusCode = 400;
            throw error;
        }

        // B2b-2 signing order: company pehle, client baad me. Guards 400-class errors hain.
        const isCompanySign = signatureData.type === 'company';
        if (isCompanySign && (contract.companySignature || contract.companySignedAt)) {
            const error: any = new Error('Contract already signed by company');
            error.statusCode = 400;
            throw error;
        }
        if (!isCompanySign && (!contract.companySignature || !contract.companySignedAt)) {
            const error: any = new Error('Company must sign the contract first');
            error.statusCode = 400;
            throw error;
        }

        const signedAt = new Date();

        // Signature sirf inline raster image data URI - warna stored XSS/HTML injection.
        const signatureDataUri = sanitizeImageDataUri(signatureData.signature);
        if (!signatureDataUri) {
            const error: any = new Error('Invalid signature format');
            error.statusCode = 400;
            throw error;
        }

        // Log the signing activity
        await this.logActivity({
            contractId: id,
            type: signatureData.type === 'company' ? 'COMPANY_SIGNED' : 'SIGNED',
            ipAddress: signatureData.ip,
            metadata: { name: signatureData.name }
        });

        // Update database
        const updateData: any = {};
        if (signatureData.type === 'company') {
            updateData.companySignature = signatureDataUri;
            updateData.companySignerId = signatureData.signerId;
            updateData.companySignedAt = signedAt;
        } else {
            updateData.clientSignature = signatureDataUri;
            updateData.signerName = signatureData.name;
            updateData.signerIp = signatureData.ip;
            updateData.signedAt = signedAt;
            updateData.status = 'signed'; // Status becomes 'signed' when client signs
        }

        const updatedContract = await prisma.contract.update({
            where: { id: id },
            data: updateData,
            include: { company: true, client: true }
        });

        // Trigger notification to company if client signed
        if (signatureData.type === 'client') {
            try {
                const { sendContractSignedNotificationToCompany } = require('./email.service');
                await sendContractSignedNotificationToCompany(updatedContract);
            } catch (error) {
                console.error('Failed to send signature notification to company:', error);
            }
        }

        return updatedContract;
    }

    static async deleteContract(id: string, companyId?: string) {
        const whereClause: any = { id };
        if (companyId) whereClause.companyId = companyId;
        const contract = await prisma.contract.findFirst({ where: whereClause });
        if (!contract) throw new Error('Contract not found');

        return await prisma.contract.delete({ where: { id } });
    }
}
