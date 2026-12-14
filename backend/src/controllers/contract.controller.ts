import { Request, Response } from 'express';
import { ContractService } from '../services/contract.service';
import { AuthRequest } from '../middleware/auth';
import { ClientAuthRequest } from '../middleware/client.auth';
import { PDFService } from '../services/pdf.service';
import { sendContractNotification, sendContractReminder } from '../services/email.service';
import { sanitizeCompanyIn } from '../utils/company-safe';

// Admin Controllers
export const createContract = async (req: AuthRequest, res: Response) => {
    try {
        const contract = await ContractService.createContract({
            ...req.body,
            companyId: req.user!.companyId,
            creatorId: req.userId!
        });
        res.status(201).json(contract);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const getContracts = async (req: AuthRequest, res: Response) => {
    try {
        const contracts = await ContractService.getContracts(req.user!.companyId);
        res.json(contracts);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const getContractById = async (req: Request, res: Response) => {
    try {
        const anyReq: any = req as any;
        let contract: any;
        if (anyReq.client) {
            contract = await ContractService.getContractById(req.params.id, anyReq.client.companyId);
            if (!contract || contract.clientId !== anyReq.clientId) {
                return res.status(404).json({ error: 'Contract not found' });
            }
        } else {
            contract = await ContractService.getContractById(req.params.id, anyReq.user?.companyId);
            if (!contract) return res.status(404).json({ error: 'Contract not found' });
        }
        res.json(sanitizeCompanyIn(contract));
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const updateContract = async (req: AuthRequest, res: Response) => {
    try {
        const contract = await ContractService.updateContract(req.params.id, req.body, req.user!.companyId);
        res.json(contract);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const deleteContract = async (req: AuthRequest, res: Response) => {
    try {
        await ContractService.deleteContract(req.params.id, req.user!.companyId);
        res.json({ message: 'Contract deleted' });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const sendContractToClient = async (req: AuthRequest, res: Response) => {
    try {
        const contractId = req.params.id;
        const contract = await ContractService.getContractById(contractId, req.user!.companyId);

        if (!contract) return res.status(404).json({ error: 'Contract not found' });

        // Update status to sent if it was draft
        if (contract.status === 'draft') {
            await ContractService.updateContract(contractId, { status: 'sent' }, req.user!.companyId, { allowStatus: true });
        }

        // This URL should point to your frontend client portal
        const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
        const publicUrl = `${frontendUrl}/portal/contracts/${contractId}`;

        // Send notification
        try {
            const isReminder = req.body.isReminder === true;
            if (isReminder) {
                await sendContractReminder(contract, publicUrl);
            } else {
                await sendContractNotification(contract, publicUrl);
            }
        } catch (emailError) {
            console.error('Failed to send email:', emailError);
            // Don't fail the request, just log it
        }

        // Log Activity
        await ContractService.logActivity({
            contractId,
            type: 'EMAIL_SENT',
            metadata: {
                recipient: contract.client.email
            }
        });

        res.json({ message: 'Contract sent successfully' });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const signContractByCompany = async (req: AuthRequest, res: Response) => {
    try {
        const { signature, useLetterhead } = req.body;
        const ip = req.ip || req.socket.remoteAddress || 'Unknown';

        const contract = await ContractService.signContract(req.params.id, {
            signature,
            ip: ip as string,
            signerId: req.userId!,
            name: `${req.user?.firstName} ${req.user?.lastName}`,
            type: 'company',
            useLetterhead: useLetterhead === true
        }, req.user!.companyId);
        res.json(sanitizeCompanyIn(contract));
    } catch (error: any) {
        res.status(error.statusCode || 500).json({ error: error.message });
    }
};

// Portal Controllers
export const getMyContracts = async (req: ClientAuthRequest, res: Response) => {
    try {
        const contracts = await ContractService.getContracts(req.client.companyId, {
            clientId: req.clientId,
            status: { not: 'draft' } // Clients can't see drafts
        });
        res.json(sanitizeCompanyIn(contracts));
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};

export const signContract = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { signature, name, useLetterhead } = req.body;
        const ip = req.ip || req.socket.remoteAddress || 'Unknown';

        const contract = await ContractService.signContract(req.params.id, {
            signature,
            name,
            ip: ip as string,
            type: 'client',
            useLetterhead: useLetterhead === true
        }, req.client!.companyId, req.clientId);
        res.json(sanitizeCompanyIn(contract));
    } catch (error: any) {
        res.status(error.statusCode || 500).json({ error: error.message });
    }
};

export const downloadContractPDF = async (req: Request, res: Response) => {
    try {
        // Scope: staff caller apni company ka, portal caller sirf apna contract
        const anyReq: any = req as any;
        const scopedCompanyId: string | undefined = anyReq.user?.companyId || anyReq.client?.companyId;
        const contract = await ContractService.getContractById(req.params.id, scopedCompanyId);
        if (!contract) return res.status(404).json({ error: 'Contract not found' });
        if (anyReq.clientId && contract.clientId !== anyReq.clientId) {
            return res.status(404).json({ error: 'Contract not found' });
        }

        const pdfBuffer = await PDFService.generateContractPDF({
            id: contract.id,
            title: contract.title,
            content: contract.content,
            date: contract.createdAt,
            company: contract.company,
            client: contract.client,
            clientSignature: contract.clientSignature,
            companySignature: contract.companySignature,
            companySignedAt: contract.companySignedAt,
            signerName: contract.signerName,
            signerIp: contract.signerIp,
            signedAt: contract.signedAt,
            useLetterhead: req.query.useLetterhead === 'true',
            letterheadMode: req.query.letterheadMode as string // 'MODE_A' or 'MODE_B'
        });

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="Contract-${contract.title}.pdf"`);
        res.send(pdfBuffer);
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
}

export const logView = async (req: ClientAuthRequest, res: Response) => {
    try {
        const contractId = req.params.id;
        const ip = req.ip || req.socket.remoteAddress || 'Unknown';
        const userAgent = req.headers['user-agent'];

        const contract = await ContractService.getContractById(contractId, req.client!.companyId);
        if (!contract || contract.clientId !== req.clientId) {
            return res.status(404).json({ error: 'Contract not found' });
        }

        await ContractService.logActivity({
            contractId,
            type: 'VIEWED',
            ipAddress: ip as string,
            userAgent: userAgent as string
        });

        res.json({ success: true });
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
};
