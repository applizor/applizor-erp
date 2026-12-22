import { Request, Response } from 'express';
import crypto from 'crypto';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { PermissionService } from '../services/permission.service';
import { RecruitmentService } from '../services/recruitment.service';
import { CANDIDATE_REFERRAL_SELECT } from './referral.controller';

// PM-5b: public careers apply par honeypot + signed arithmetic captcha.
const CAPTCHA_TTL_MS = 10 * 60 * 1000;
const processCaptchaSecret = crypto.randomBytes(32).toString('hex');
const getCaptchaSecret = () => process.env.CAPTCHA_SECRET || process.env.JWT_SECRET || processCaptchaSecret;

const signCaptchaPayload = (payload: string) =>
    crypto.createHmac('sha256', getCaptchaSecret()).update(payload).digest('hex');

export const issueCaptchaChallenge = () => {
    const a = crypto.randomInt(2, 10);
    const b = crypto.randomInt(2, 10);
    const payload = Buffer.from(
        JSON.stringify({ a, b, exp: Date.now() + CAPTCHA_TTL_MS })
    ).toString('base64url');
    return { question: `${a} + ${b} = ?`, token: `${payload}.${signCaptchaPayload(payload)}` };
};

export const verifyCaptchaResponse = (token: any, answer: any): boolean => {
    if (typeof token !== 'string' || answer === undefined || answer === null || answer === '') return false;
    const parts = token.split('.');
    if (parts.length !== 2) return false;
    const [payload, signature] = parts;

    const expected = signCaptchaPayload(payload);
    const signatureBuf = Buffer.from(signature, 'utf8');
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (signatureBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(signatureBuf, expectedBuf)) {
        return false;
    }

    try {
        const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        if (typeof data?.a !== 'number' || typeof data?.b !== 'number' || typeof data?.exp !== 'number') return false;
        if (Date.now() > data.exp) return false;
        return Number(answer) === data.a + data.b;
    } catch {
        return false;
    }
};

// GET /api/recruitment/public/captcha
export const getPublicCaptcha = (_req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    return res.json(issueCaptchaChallenge());
};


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
        const companyId = user.companyId;

        const { firstName, lastName, email, phone, jobOpeningId, resumePath, notes, referringEmployeeId } = req.body;

        if (jobOpeningId) {
            const existingApplication = await prisma.candidate.findFirst({
                where: { email, jobOpeningId, companyId }
            });
            if (existingApplication) return res.status(400).json({ error: 'Candidate has already applied for this job' });
        }

        // D12-R1: optional referral on create. Employee must belong to the caller's company.
        let referrer: { id: string } | null = null;
        if (referringEmployeeId !== undefined && referringEmployeeId !== null) {
            if (typeof referringEmployeeId !== 'string' || !referringEmployeeId) {
                return res.status(404).json({ error: 'Referring employee not found' });
            }
            referrer = await prisma.employee.findFirst({
                where: { id: referringEmployeeId, companyId },
                select: { id: true },
            });
            if (!referrer) return res.status(404).json({ error: 'Referring employee not found' });
        }

        const candidateData = {
            companyId,
            firstName, lastName, email, phone, jobOpeningId, resumePath, notes,
            status: 'applied',
            currentStage: 'Applied'
        };

        // Candidate + referral ek hi transaction me (spec §6.2).
        const referrerId = referrer ? referrer.id : null;
        const candidate = referrerId
            ? await prisma.$transaction(async (tx: any) => {
                const created = await tx.candidate.create({ data: candidateData });
                await tx.referral.create({
                    data: {
                        companyId,
                        candidateId: created.id,
                        referringEmployeeId: referrerId,
                    },
                });
                return created;
            })
            : await prisma.candidate.create({ data: candidateData });

        res.status(201).json(candidate);
    } catch (error) {
        console.error('Create candidate error:', error);
        res.status(500).json({ error: 'Failed to create candidate' });
    }
};

// Public: Create a new candidate (External application)
export const createPublicCandidate = async (req: Request, res: Response) => {
    try {
        const { firstName, lastName, email, phone, jobOpeningId, resumePath, notes, website, captchaChallenge, captchaAnswer } = req.body;

        // Honeypot: hidden field bots bharte hain - silent reject (hint nahi).
        if (typeof website === 'string' && website.trim() !== '') {
            return res.status(400).json({ error: 'Application could not be processed' });
        }

        if (!verifyCaptchaResponse(captchaChallenge, captchaAnswer)) {
            return res.status(400).json({ error: 'Captcha verification failed' });
        }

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
                },
                referral: { select: CANDIDATE_REFERRAL_SELECT },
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
                offerLetter: true,
                referral: { select: CANDIDATE_REFERRAL_SELECT },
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
