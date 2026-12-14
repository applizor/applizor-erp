import { Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { StorageService } from '../services/storage.service';
import { stripCompanySecrets } from '../utils/company-safe';

export const getCompany = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { company: true },
    });

    if (!user || !user.companyId) {
      return res.status(404).json({ error: 'Company not found' });
    }

    const company = await prisma.company.findUnique({
      where: { id: user.companyId },
    });

    if (company) {
      if (company.logo) company.logo = await StorageService.getFileUrl(company.logo);
      if (company.digitalSignature) company.digitalSignature = await StorageService.getFileUrl(company.digitalSignature);
      if (company.letterhead) company.letterhead = await StorageService.getFileUrl(company.letterhead);
      if (company.continuationSheet) company.continuationSheet = await StorageService.getFileUrl(company.continuationSheet);
    }

    res.json({ company: stripCompanySecrets(company) });
  } catch (error: any) {
    console.error('Get company error:', error);
    res.status(500).json({ error: 'Failed to get company', details: error.message });
  }
};



// Re-defining updateCompany properly
export const updateCompany = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    let companyId = id;

    // If id is missing or 'profile', we are updating the current user's company
    if (!id || id === 'profile') {
      const userId = req.user?.userId || req.userId;
      if (!userId) return res.status(401).json({ error: 'Unauthorized' });

      // If user object already available in req, use it
      if (req.user && req.user.companyId) {
        companyId = req.user.companyId;
      } else {
        const user = await prisma.user.findUnique({ where: { id: userId } });
        if (!user?.companyId) return res.status(404).json({ error: 'Company not found' });
        companyId = user.companyId;
      }
    }

    const {
      name, email, phone, address, city, state, country, pincode,
      currency, // Added
      allowedIPs, latitude, longitude, radius,
      legalName, gstin, pan, tan,
      bankName, bankAccountName, bankAccountNumber, bankIfscCode, bankBranch, // Added bank details
      enabledModules,
      digitalSignature,
      letterhead,
      continuationSheet,
      pdfMarginTop,
      pdfMarginBottom,
      pdfMarginLeft,
      pdfMarginRight,
      pdfContinuationTop,
      accountingLockDate, // Added for Ledger Lock
      offDays, // Added
      invoiceSettings
    } = req.body;

    let resolvedCountryId = req.body.countryId;
    let resolvedStateId = req.body.stateId;

    if (!resolvedCountryId && country) {
      const dbCountry = await prisma.country.findFirst({
        where: {
          OR: [
            { name: { equals: country, mode: 'insensitive' } },
            { code: { equals: country, mode: 'insensitive' } }
          ]
        }
      });
      if (dbCountry) {
        resolvedCountryId = dbCountry.id;
      }
    }

    if (!resolvedStateId && state && resolvedCountryId) {
      const dbState = await prisma.state.findFirst({
        where: {
          countryId: resolvedCountryId,
          OR: [
            { name: { equals: state, mode: 'insensitive' } },
            { code: { equals: state, mode: 'insensitive' } }
          ]
        }
      });
      if (dbState) {
        resolvedStateId = dbState.id;
      }
    }

    const company = await prisma.company.update({
      where: { id: companyId },
      data: {
        name, email, phone, address, city, state, country, pincode,
        countryId: resolvedCountryId || undefined,
        stateId: resolvedStateId || undefined,
        currency, // Added
        allowedIPs, latitude: latitude ? parseFloat(latitude) : undefined, longitude: longitude ? parseFloat(longitude) : undefined, radius: radius ? parseInt(radius) : undefined,
        legalName, gstin, pan, tan,
        bankName, bankAccountName, bankAccountNumber, bankIfscCode, bankBranch, // Added bank details
        enabledModules,
        digitalSignature,
        letterhead,
        continuationSheet,
        pdfMarginTop: pdfMarginTop ? parseInt(pdfMarginTop) : undefined,
        pdfMarginBottom: pdfMarginBottom ? parseInt(pdfMarginBottom) : undefined,
        pdfMarginLeft: pdfMarginLeft ? parseInt(pdfMarginLeft) : undefined,
        pdfMarginRight: pdfMarginRight ? parseInt(pdfMarginRight) : undefined,
        pdfContinuationTop: pdfContinuationTop ? parseInt(pdfContinuationTop) : undefined,
        accountingLockDate: accountingLockDate ? new Date(accountingLockDate) : undefined,
        offDays, // Added
        invoiceSettings: invoiceSettings !== undefined ? invoiceSettings : undefined
      } as any
    });

    if (company) {
      if (company.logo) company.logo = await StorageService.getFileUrl(company.logo);
      if (company.digitalSignature) company.digitalSignature = await StorageService.getFileUrl(company.digitalSignature);
      if (company.letterhead) company.letterhead = await StorageService.getFileUrl(company.letterhead);
      if (company.continuationSheet) company.continuationSheet = await StorageService.getFileUrl(company.continuationSheet);
    }

    res.json(company);
  } catch (error: any) {
    console.error('Update company error:', error);
    res.status(500).json({ error: 'Failed to update company', details: error.message });
  }
};

export const uploadLetterhead = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const company = await prisma.company.findUnique({ where: { id: companyId } });
        if (!company) return res.status(404).json({ error: 'Company not found' });

        const { letterheadUrl } = req.body;
        if (!letterheadUrl) return res.status(400).json({ error: 'letterheadUrl is required' });

        await prisma.company.update({
            where: { id: companyId },
            data: { letterhead: letterheadUrl }
        });

        res.json({ message: 'Letterhead updated', letterhead: letterheadUrl });
    } catch (error) {
        console.error('Upload letterhead error:', error);
        res.status(500).json({ error: 'Failed to upload letterhead' });
    }
};

export const updateLogo = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.companyId) return res.status(404).json({ error: 'Company not found' });

    // Upload via StorageService
    const ext = req.file.originalname.split('.').pop() || 'png';
    const safeName = `logos/logo_${user.companyId}_${Date.now()}.${ext}`;
    const logoUrl = await StorageService.uploadFile(req.file.buffer, safeName, req.file.mimetype);

    const company = await prisma.company.update({
      where: { id: user.companyId },
      data: { logo: logoUrl }
    });

    res.json({ message: 'Logo updated successfully', company });
  } catch (error: any) {
    console.error('Upload logo error:', error);
    res.status(500).json({ error: 'Failed to update logo' });
  }
};

export const updateSignature = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.companyId) return res.status(404).json({ error: 'Company not found' });

    // Upload via StorageService
    const ext = req.file.originalname.split('.').pop() || 'png';
    const safeName = `signatures/sig_${user.companyId}_${Date.now()}.${ext}`;
    const signatureUrl = await StorageService.uploadFile(req.file.buffer, safeName, req.file.mimetype);

    const company = await prisma.company.update({
      where: { id: user.companyId },
      data: { digitalSignature: signatureUrl }
    });

    res.json({ message: 'Signature updated successfully', company });
  } catch (error: any) {
    console.error('Upload signature error:', error);
    res.status(500).json({ error: 'Failed to update signature' });
  }
};

export const updateLetterheadAsset = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const { companyId } = req.user || {};
    let finalCompanyId = companyId;

    if (!finalCompanyId) {
      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user || !user.companyId) return res.status(404).json({ error: 'Company not found' });
      finalCompanyId = user.companyId;
    }

    const fieldName = req.file.fieldname; // 'letterhead' or 'continuationSheet'
    const ext = req.file.originalname.split('.').pop() || 'pdf';
    const safeName = `letterheads/${fieldName}_${finalCompanyId}_${Date.now()}.${ext}`;
    const assetUrl = await StorageService.uploadFile(req.file.buffer, safeName, req.file.mimetype);

    const company = await prisma.company.update({
      where: { id: finalCompanyId },
      data: { [fieldName]: assetUrl }
    });

    res.json({ message: `${fieldName} updated successfully`, company });
  } catch (error: any) {
    console.error('Upload letterhead asset error:', error);
    res.status(500).json({ error: 'Failed to update letterhead asset' });
  }
};
