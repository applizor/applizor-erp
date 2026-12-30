import { Response } from 'express';
import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../prisma/client';
import { stripClientPassword } from '../utils/company-safe';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import bcrypt from 'bcryptjs';
import { notifyDocumentStatus } from '../services/email.service';
import { StorageService } from '../services/storage.service';
import { validatePasswordPolicy } from '../utils/password-policy';

const normalizeClientEmail = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  return trimmed ? trimmed : null;
};

const assertClientEmailUnique = async (email: string | null, excludeClientId?: string): Promise<string | null> => {
  if (!email) return null;
  const [dupClient, dupMember] = await Promise.all([
    prisma.client.findFirst({
      where: {
        email: { equals: email, mode: 'insensitive' },
        ...(excludeClientId ? { id: { not: excludeClientId } } : {}),
      },
      select: { id: true },
    }),
    prisma.clientTeamMember.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
      select: { id: true },
    }),
  ]);
  if (dupClient || dupMember) {
    return 'A portal user with this email already exists';
  }
  return null;
};

const sendClientPortalWelcomeInvite = async (
  client: { id: string; email?: string | null; companyName?: string | null },
  companyId: string,
  createdById?: string
) => {
  if (!client.email) return;
  try {
    const emailMod = await import('../services/email.service');
    const { sendEmail } = emailMod;
    const { issuePortalToken } = await import('../services/portal-auth-token.service');
    const getCompanyFn = (emailMod as any).getCompanyName;
    const companyDisplayName = typeof getCompanyFn === 'function' ? await getCompanyFn(companyId) : (client.companyName || 'Workspace');
    const esc = (emailMod as any).escapeHtml || ((v: unknown) => String(v ?? ''));
    const cardFn = (emailMod as any).renderEmailDataCard;
    const baseFn = (emailMod as any).getBaseTemplate;

    // C1: plaintext password kabhi email me nahi - one-time set-password link.
    const issued = await issuePortalToken({
      clientId: client.id,
      purpose: 'invite',
      createdById: createdById || null,
    });
    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
    const setPasswordUrl = `${frontendUrl}/portal/set-password?token=${encodeURIComponent(issued.token)}`;
    const portalLabel = client.companyName ? `${client.companyName} Project Portal` : 'Project Portal';

    const body = `
        <p style="margin:0 0 12px 0;">Hello,</p>
        <p style="margin:0 0 16px 0;">Your portal account for <strong>${esc(portalLabel)}</strong> on <strong>${esc(companyDisplayName)}</strong> is ready. Set your password below to sign in and collaborate on projects, files, and updates.</p>
        ${typeof cardFn === 'function'
            ? cardFn('Portal Account', [
                  { label: 'Workspace', valueHtml: esc(client.companyName || companyDisplayName) },
                  { label: 'Login Email', valueHtml: esc(client.email) },
                  { label: 'Portal URL', valueHtml: `<a href="${esc(`${frontendUrl}/portal/login`)}" style="color:#0284C7;">${esc(`${frontendUrl}/portal/login`)}</a>` },
              ], '#F0F9FF', '#0369A1')
            : `<p><strong>Email:</strong> ${esc(client.email)}</p>`}
        <p style="font-size:13px;color:#64748B;margin:0;">This one-time link expires in 24 hours. Please contact your project coordinator if you need a fresh link.</p>
    `;
    const html = typeof baseFn === 'function'
        ? baseFn('Welcome to Project Portal', body, companyDisplayName, 'Set Password', setPasswordUrl, {
              themeKey: 'task',
              heroLabel: 'Project Portal',
              heroSub: client.companyName || companyDisplayName,
          })
        : body;

    await sendEmail(
      client.email,
      `Welcome to the ${portalLabel} — ${companyDisplayName}`,
      html,
      [],
      undefined,
      undefined,
      undefined,
      true,
      companyId
    );
  } catch (emailErr) {
    console.error('Failed to send welcome email:', emailErr);
  }
};

export const createClient = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    if (!PermissionService.hasBasicPermission(req.user, 'Client', 'create')) {
      return res.status(403).json({ error: 'Access denied: No create rights for Client' });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user || !user.companyId) {
      return res.status(400).json({ error: 'User must belong to a company' });
    }

    const {
      name,
      email,
      phone,
      address,
      city,
      state,
      country = 'India',
      pincode,
      gstin,
      pan,
      tan,
      clientType = 'customer',
      portalAccess = false,
      password,
      salutation,
      gender,
      language,
      profilePicture,
      mobile,
      website,
      taxName,
      shippingAddress,
      notes,
      companyLogo,
      receiveNotifications = true,
      categoryId,
      subCategoryId,

      companyName,
      currency, // Added currency support
    } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'Client name is required' });
    }

    const normalizedEmail = normalizeClientEmail(email);
    const emailConflict = await assertClientEmailUnique(normalizedEmail);
    if (emailConflict) {
      return res.status(409).json({ error: emailConflict });
    }

    let hashedPassword = null;
    if (portalAccess && password) {
      const policyError = validatePasswordPolicy(password);
      if (policyError) {
        return res.status(400).json({ error: policyError });
      }
      hashedPassword = await bcrypt.hash(password, 10);
    }

    const client = await prisma.client.create({
      data: {
        companyId: user.companyId,
        name,
        email: normalizedEmail,
        phone,
        address,
        city,
        state,
        country,
        pincode,
        gstin,
        pan,
        tan,
        salutation,
        gender,
        language,
        profilePicture,
        mobile,
        website,
        taxName,
        shippingAddress,
        notes,
        companyLogo,
        receiveNotifications: Boolean(receiveNotifications),
        categoryId: categoryId || null,
        subCategoryId: subCategoryId || null,
        companyName,
        clientType,
        status: 'active',
        portalAccess: Boolean(portalAccess),
        password: hashedPassword,
        createdById: userId,
        currency: currency || 'INR', // Default to INR if not provided
      },
    });

    if (client.portalAccess && client.email) {
      await sendClientPortalWelcomeInvite(client, user.companyId, userId);
    }

    res.status(201).json({
      message: 'Client created successfully',
      client: stripClientPassword(client),
    });
  } catch (error: any) {
    console.error('Create client error:', error);
    res.status(500).json({ error: 'Failed to create client', details: error.message });
  }
};

export const getClients = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    if (!PermissionService.hasBasicPermission(req.user, 'Client', 'read')) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user || !user.companyId) {
      return res.status(400).json({ error: 'User must belong to a company' });
    }

    const { status, clientType, search, page = 1, limit = 10 } = req.query;

    const where: any = {
      companyId: user.companyId,
    };

    if (status) {
      where.status = status;
    }

    if (clientType) {
      where.clientType = clientType;
    }

    if (search) {
      where.OR = [
        { name: { contains: search as string, mode: 'insensitive' } },
        { email: { contains: search as string, mode: 'insensitive' } },
        { phone: { contains: search as string, mode: 'insensitive' } },
      ];
    }

    const [clients, total] = await Promise.all([
      prisma.client.findMany({
        where,
        orderBy: {
          createdAt: 'desc',
        },
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
      }),
      prisma.client.count({ where }),
    ]);

    res.json({
      clients: clients.map((c: any) => stripClientPassword(c)),
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / Number(limit)),
      },
    });
  } catch (error: any) {
    console.error('Get clients error:', error);
    res.status(500).json({ error: 'Failed to get clients', details: error.message });
  }
};

export const getClient = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    if (!PermissionService.hasBasicPermission(req.user, 'Client', 'read')) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const { id } = req.params;

    const client = await prisma.client.findFirst({
      where: { id, companyId: req.user!.companyId },
      include: {
        invoices: {
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
        projects: {
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
      },
    });

    if (!client) {
      return res.status(404).json({ error: 'Client not found' });
    }

    res.json({ client: stripClientPassword(client) });
  } catch (error: any) {
    console.error('Get client error:', error);
    res.status(500).json({ error: 'Failed to get client', details: error.message });
  }
};

/**
 * GET /api/clients/:id/summary
 * Company-scoped client snapshot: invoice totals by status + outstanding,
 * project counts by status, task count. Foreign client => 404.
 */
export const getClientSummary = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    if (!PermissionService.hasBasicPermission(req.user, 'Client', 'read')) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const companyId = req.user!.companyId;
    const { id } = req.params;

    // Company scope: dusri company ka client 404 (existence leak nahi).
    const client = await prisma.client.findFirst({
      where: { id, companyId },
      select: { id: true, name: true },
    });
    if (!client) {
      return res.status(404).json({ error: 'Client not found' });
    }

    const [invoiceRows, outstandingAgg, projectRows, taskCount] = await Promise.all([
      prisma.invoice.groupBy({
        by: ['status'],
        where: { companyId, clientId: id },
        _sum: { total: true, paidAmount: true },
        _count: { id: true },
      }),
      prisma.invoice.aggregate({
        where: { companyId, clientId: id, status: { in: ['sent', 'partial', 'overdue'] } },
        _sum: { total: true, paidAmount: true },
      }),
      prisma.project.groupBy({
        by: ['status'],
        where: { companyId, clientId: id },
        _count: { id: true },
      }),
      prisma.task.count({ where: { project: { clientId: id, companyId } } }),
    ]);

    const byStatus = invoiceRows.map((row) => ({
      status: row.status,
      count: row._count.id,
      total: Number(row._sum.total ?? 0),
      paidAmount: Number(row._sum.paidAmount ?? 0),
    }));
    const totalInvoiced = invoiceRows
      .reduce((sum, row) => sum.plus(row._sum.total ?? 0), new Decimal(0))
      .toNumber();
    const outstanding = new Decimal(outstandingAgg._sum.total ?? 0)
      .minus(outstandingAgg._sum.paidAmount ?? 0)
      .toNumber();

    res.json({
      client,
      invoices: { byStatus, totalInvoiced, outstanding },
      projects: {
        total: projectRows.reduce((sum, row) => sum + row._count.id, 0),
        byStatus: projectRows.reduce((acc, row) => {
          acc[row.status] = row._count.id;
          return acc;
        }, {} as Record<string, number>),
      },
      tasks: { total: taskCount },
    });
  } catch (error: any) {
    console.error('Get client summary error:', error);
    res.status(500).json({ error: 'Failed to fetch client summary', details: error.message });
  }
};

export const updateClient = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    if (!PermissionService.hasBasicPermission(req.user, 'Client', 'update')) {
      return res.status(403).json({ error: 'Access denied: No update rights for Client' });
    }

    const { id } = req.params;
    const {
      name,
      email,
      phone,
      address,
      city,
      state,
      country,
      pincode,
      gstin,
      pan,
      tan,
      status,
      clientType,
      portalAccess,
      password,
      salutation,
      gender,
      language,
      profilePicture,
      mobile,
      website,
      taxName,
      shippingAddress,
      notes,
      companyLogo,
      receiveNotifications,
      categoryId,
      subCategoryId,
      companyName,
      currency,
    } = req.body;

    const normalizedEmail = email !== undefined ? normalizeClientEmail(email) : undefined;
    if (normalizedEmail !== undefined && normalizedEmail !== null) {
      const emailConflict = await assertClientEmailUnique(normalizedEmail, id);
      if (emailConflict) {
        return res.status(409).json({ error: emailConflict });
      }
    }

    const data: any = {
      name,
      email: normalizedEmail,
      phone,
      address,
      city,
      state,
      country,
      pincode,
      gstin,
      pan,
      tan,
      salutation,
      gender,
      language,
      profilePicture,
      mobile,
      website,
      taxName,
      shippingAddress,
      notes,
      companyLogo,
      receiveNotifications: receiveNotifications !== undefined ? Boolean(receiveNotifications) : undefined,
      categoryId: categoryId || null,
      subCategoryId: subCategoryId || null,
      companyName,
      status,
      clientType,
      currency, // Allow updating currency
      portalAccess: portalAccess !== undefined ? Boolean(portalAccess) : undefined,
    };

    if (password) {
      const policyError = validatePasswordPolicy(password);
      if (policyError) {
        return res.status(400).json({ error: policyError });
      }
      data.password = await bcrypt.hash(password, 10);
    }

    const existing = await prisma.client.findFirst({ where: { id, companyId: req.user!.companyId } });
    if (!existing) return res.status(404).json({ error: 'Not found' });

    const client = await prisma.client.update({
      where: { id },
      data,
    });

    // Compute differences for compliance audit logs
    const changes: Record<string, { old: any, new: any }> = {};
    for (const [key, value] of Object.entries(data)) {
      if (value !== undefined && (existing as any)[key] !== value) {
        if (key === 'password') {
          changes[key] = { old: '******', new: '******' };
        } else {
          changes[key] = { old: (existing as any)[key], new: value };
        }
      }
    }

    if (Object.keys(changes).length > 0) {
      await prisma.auditLog.create({
        data: {
          companyId: req.user!.companyId!,
          userId: req.userId!,
          action: 'UPDATE',
          module: 'CLIENT',
          entityType: 'Client',
          entityId: client.id,
          details: `Updated client details: ${Object.keys(changes).join(', ')}`,
          changes: changes as any
        }
      });
    }

    if (client.portalAccess && !existing.portalAccess && !existing.password && !password && client.email) {
      await sendClientPortalWelcomeInvite(client, req.user!.companyId!, userId);
    }

    res.json({
      message: 'Client updated successfully',
      client: stripClientPassword(client),
    });
  } catch (error: any) {
    console.error('Update client error:', error);
    res.status(500).json({ error: 'Failed to update client', details: error.message });
  }
};

export const deleteClient = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    if (!PermissionService.hasBasicPermission(req.user, 'Client', 'delete')) {
      return res.status(403).json({ error: 'Access denied: No delete rights for Client' });
    }

    const { id } = req.params;

    const existing = await prisma.client.findFirst({ where: { id, companyId: req.user!.companyId } });
    if (!existing) return res.status(404).json({ error: 'Not found' });

    await prisma.client.delete({
      where: { id },
    });

    res.json({ message: 'Client deleted successfully' });
  } catch (error: any) {
    console.error('Delete client error:', error);
    res.status(500).json({ error: 'Failed to delete client', details: error.message });
  }
};

// ============================================
// CLIENT DOCUMENT APPROVAL
// ============================================

export const getClientDocuments = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params; // Client ID
    const companyId = req.user!.companyId;

    const client = await prisma.client.findFirst({ where: { id, companyId } });
    if (!client) return res.status(404).json({ error: 'Client not found' });

    const documents = await prisma.document.findMany({
      where: { clientId: id },
      orderBy: { createdAt: 'desc' }
    });

    res.json(documents);
  } catch (error) {
    console.error('Get Client Documents Error:', error);
    res.status(500).json({ error: 'Failed to fetch documents' });
  }
};

export const approveDocument = async (req: AuthRequest, res: Response) => {
  try {
    const { id, documentId } = req.params; // Client ID, Document ID

    // Verify permissions (using Client update permission as a proxy for now)
    if (!PermissionService.hasBasicPermission(req.user, 'Client', 'update')) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const document = await prisma.document.update({
      where: { id: documentId, clientId: id }, // Ensure document belongs to this client
      data: {
        status: 'approved',
        rejectionReason: null // Clear any previous rejection reason
      }
    });



    // Notify client via email
    try {
      const client = await prisma.client.findUnique({
        where: { id },
        select: { email: true, name: true }
      });
      if (client?.email) {
        await notifyDocumentStatus(document, client.email, 'approved');
      }
    } catch (emailError) {
      console.error('Failed to send document approval email:', emailError);
    }

    res.json({ message: 'Document approved', document });
  } catch (error) {
    console.error('Approve Document Error:', error);
    res.status(500).json({ error: 'Failed to approve document' });
  }
};

export const rejectDocument = async (req: AuthRequest, res: Response) => {
  try {
    const { id, documentId } = req.params;
    const { reason } = req.body;

    if (!reason) {
      return res.status(400).json({ error: 'Rejection reason is required' });
    }

    // Verify permissions
    if (!PermissionService.hasBasicPermission(req.user, 'Client', 'update')) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const document = await prisma.document.update({
      where: { id: documentId, clientId: id },
      data: {
        status: 'rejected',
        rejectionReason: reason
      }
    });



    // Notify client via email
    try {
      const client = await prisma.client.findUnique({
        where: { id },
        select: { email: true, name: true }
      });
      if (client?.email) {
        await notifyDocumentStatus(document, client.email, 'rejected', reason);
      }
    } catch (emailError) {
      console.error('Failed to send document rejection email:', emailError);
    }

    res.json({ message: 'Document rejected', document });
  } catch (error) {
    console.error('Reject Document Error:', error);
    res.status(500).json({ error: 'Failed to reject document' });
  }
};

export const downloadDocument = async (req: AuthRequest, res: Response) => {
  try {
    const { id, documentId } = req.params;

    if (!PermissionService.hasBasicPermission(req.user, 'Client', 'read')) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const document = await prisma.document.findUnique({
      where: { id: documentId, clientId: id }
    });

    if (!document) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const stream = await StorageService.getFileStream(document.filePath);
    if (!stream) {
      return res.status(404).json({ error: 'File not found on storage server' });
    }

    res.setHeader('Content-Type', document.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${document.name}"`);

    stream.pipe(res);
  } catch (error) {
    console.error('Download Document Error:', error);
    res.status(500).json({ error: 'Failed to download document' });
  }
};

export const deleteDocument = async (req: AuthRequest, res: Response) => {
  try {
    const { id, documentId } = req.params;

    if (!PermissionService.hasBasicPermission(req.user, 'Client', 'delete')) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const document = await prisma.document.findUnique({
      where: { id: documentId, clientId: id }
    });

    if (!document) {
      return res.status(404).json({ error: 'Document not found' });
    }

    await StorageService.deleteFile(document.filePath);

    await prisma.document.delete({
      where: { id: documentId }
    });

    res.json({ message: 'Document deleted successfully' });
  } catch (error) {
    console.error('Delete Document Error:', error);
    res.status(500).json({ error: 'Failed to delete document' });
  }
};
