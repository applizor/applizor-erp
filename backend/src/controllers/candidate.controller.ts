import { Request, Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { PermissionService } from '../services/permission.service';
import { RecruitmentService } from '../services/recruitment.service';


// Create a new candidate (Internal HR action)
export const createCandidate = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Recruitment', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for Recruitment' });
        }

        const user = await prisma.user.findUnique({ where: { id: userId } });
        if (!user?.companyId) return res.status(400).json({ error: 'User/Company not found' });

        const { firstName, lastName, email, phone, jobOpeningId, resumePath, notes } = req.body;

        if (jobOpeningId) {
            const existingApplication = await prisma.candidate.findFirst({
                where: { email, jobOpeningId, companyId: user.companyId }
            });
            if (existingApplication) return res.status(400).json({ error: 'Candidate has already applied for this job' });
        }

        const candidate = await prisma.candidate.create({
            data: {
                companyId: user.companyId,
                firstName, lastName, email, phone, jobOpeningId, resumePath, notes,
                status: 'applied',
                currentStage: 'Applied'
            },
        });

        res.status(201).json(candidate);
    } catch (error) {
        console.error('Create candidate error:', error);
        res.status(500).json({ error: 'Failed to create candidate' });
    }
};

// Public: Create a new candidate (External application)
export const createPublicCandidate = async (req: Request, res: Response) => {
    try {
        const { firstName, lastName, email, phone, jobOpeningId, resumePath, notes } = req.body;

        if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
            return res.status(400).json({ error: 'A valid email is required' });
        }

        if (!jobOpeningId || typeof jobOpeningId !== 'string') {
            return res.status(400).json({ error: 'jobOpeningId is required' });
        }

        // Company body se nahi, job opening se derive hoti hai. Sirf open + public job accept.
        const job = await prisma.jobOpening.findFirst({
            where: { id: jobOpeningId, status: 'open', isPublic: true },
            select: { id: true, companyId: true }
        });
        if (!job) {
            return res.status(404).json({ error: 'Job opening not found or no longer accepting applications' });
        }

        const companyId = job.companyId;
        const normalizedEmail = email.trim().toLowerCase();

        // Dedupe (companyId, email) par, chahe job diya ho ya na diya ho.
        const existingCandidate = await prisma.candidate.findFirst({
            where: { companyId, email: { equals: normalizedEmail, mode: 'insensitive' } }
        });
        if (existingCandidate) {
            return res.status(409).json({ error: 'A candidate with this email already exists for this company' });
        }

        const candidate = await prisma.candidate.create({
            data: {
                companyId,
                firstName: typeof firstName === 'string' ? firstName.trim() : '',
                lastName: typeof lastName === 'string' ? lastName.trim() : '',
                email: normalizedEmail,
                phone: typeof phone === 'string' ? phone.trim() : undefined,
                jobOpeningId: job.id,
                resumePath: typeof resumePath === 'string' ? resumePath : undefined,
                notes: typeof notes === 'string' ? notes : undefined,
                status: 'applied',
                currentStage: 'Applied'
            },
        });

        res.status(201).json(candidate);
    } catch (error) {
        console.error('Create public candidate error:', error);
        res.status(500).json({ error: 'Failed to process application' });
    }
};

// Get all candidates with filters
export const getCandidates = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Recruitment', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { jobOpeningId, status, email } = req.query;

        const where: any = {
            companyId: req.user!.companyId
        };
        if (jobOpeningId) where.jobOpeningId = jobOpeningId as string;
        if (status) where.status = status as string;
        if (email) where.email = { contains: email as string, mode: 'insensitive' };

        const candidates = await prisma.candidate.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            include: {
                jobOpening: {
                    select: { title: true }
                }
            }
        });

        res.json(candidates);
    } catch (error) {
        console.error('Get candidates error:', error);
        res.status(500).json({ error: 'Failed to fetch candidates' });
    }
};

// Get a single candidate by ID
export const getCandidateById = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Recruitment', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { id } = req.params;

        const candidate = await prisma.candidate.findFirst({
            where: { id, companyId: req.user!.companyId },
            include: {
                jobOpening: true,
                interviews: {
                    orderBy: { scheduledAt: 'asc' }
                },
                offerLetter: true
            },
        });

        if (!candidate) {
            return res.status(404).json({ error: 'Candidate not found' });
        }

        res.json(candidate);
    } catch (error) {
        console.error('Get candidate error:', error);
        res.status(500).json({ error: 'Failed to fetch candidate' });
    }
};

// Update candidate status
export const updateCandidateStatus = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Recruitment', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for Recruitment' });
        }

        const { id } = req.params;
        const { status, currentStage, notes } = req.body;

        const existing = await prisma.candidate.findFirst({ where: { id, companyId: req.user!.companyId } });
        if (!existing) return res.status(404).json({ error: 'Not found' });

        const candidate = await prisma.candidate.update({
            where: { id },
            data: {
                status,
                currentStage,
                notes
            },
        });

        res.json(candidate);
    } catch (error) {
        console.error('Update candidate status error:', error);
        res.status(500).json({ error: 'Failed to update candidate status' });
    }
};

// Update candidate details (General)
export const updateCandidate = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Recruitment', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for Recruitment' });
        }

        const { id } = req.params;
        const { firstName, lastName, email, phone, jobOpeningId, notes } = req.body;

        const existing = await prisma.candidate.findFirst({ where: { id, companyId: req.user!.companyId } });
        if (!existing) return res.status(404).json({ error: 'Not found' });

        const candidate = await prisma.candidate.update({
            where: { id },
            data: {
                firstName,
                lastName,
                email,
                phone,
                jobOpeningId,
                notes
            },
        });

        res.json(candidate);
    } catch (error) {
        console.error('Update candidate error:', error);
        res.status(500).json({ error: 'Failed to update candidate' });
    }
};

// Delete a candidate
export const deleteCandidate = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Recruitment', 'delete')) {
            return res.status(403).json({ error: 'Access denied: No delete rights for Recruitment' });
        }

        const { id } = req.params;

        const existing = await prisma.candidate.findFirst({ where: { id, companyId: req.user!.companyId } });
        if (!existing) return res.status(404).json({ error: 'Not found' });

        await prisma.candidate.delete({
            where: { id },
        });

        res.json({ message: 'Candidate deleted successfully' });
    } catch (error) {
        console.error('Delete candidate error:', error);
        res.status(500).json({ error: 'Failed to delete candidate' });
    }
};

// AI Parsing
export const parseCandidateResume = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        if (!PermissionService.hasBasicPermission(req.user, 'Recruitment', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }
        const updatedCandidate = await RecruitmentService.parseResume(id, req.user!.companyId);
        res.json(updatedCandidate);
    } catch (error: any) {
        res.status(500).json({ error: 'Parsing failed', details: error.message });
    }
};

// Smart Matching
export const getSmartMatchScore = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { jobOpeningId } = req.query;
        if (!jobOpeningId) return res.status(400).json({ error: 'jobOpeningId is required' });

        const match = await RecruitmentService.getMatchScore(id, jobOpeningId as string, req.user!.companyId);
        res.json(match);
    } catch (error: any) {
        res.status(500).json({ error: 'Matching failed', details: error.message });
    }
};
