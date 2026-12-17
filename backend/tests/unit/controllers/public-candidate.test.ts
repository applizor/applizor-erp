import express from 'express';
import request from 'supertest';
import { createPublicCandidate, issueCaptchaChallenge } from '@/controllers/candidate.controller';
import { publicCandidateLimiter } from '@/middleware/rateLimiter';

// B1a-5: public candidate endpoint — company jobOpening se derive, dedupe, strict limiter.
// B3: candidate.controller shared extended client se aata hai, isliye @/prisma/client mock hota hai.
jest.mock('@/prisma/client', () => {
    const instance: any = {
        jobOpening: { findFirst: jest.fn() },
        candidate: { findFirst: jest.fn(), create: jest.fn() },
    };
    return { __esModule: true, default: instance, __instance: instance };
});
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn() },
}));
jest.mock('@/services/recruitment.service', () => ({
    RecruitmentService: { parseResume: jest.fn(), getMatchScore: jest.fn() },
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const prisma: any = require('@/prisma/client').__instance;

const JOB_A = { id: 'job-a', companyId: 'comp-A', status: 'open', isPublic: true, title: 'Dev' };

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const caller = (body: any) => {
    // PM-5b: public apply ab captcha + honeypot demand karta hai.
    const { question, token } = issueCaptchaChallenge();
    const match = question.match(/(\d+)\s*\+\s*(\d+)/)!;
    return {
        body: {
            ...body,
            website: '',
            captchaChallenge: token,
            captchaAnswer: Number(match[1]) + Number(match[2]),
        },
        headers: {},
    } as any;
};

beforeEach(() => {
    (prisma.jobOpening.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        where.id === JOB_A.id && where.status === 'open' && where.isPublic === true ? JOB_A : null
    );
    (prisma.candidate.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.candidate.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'cand-1', ...data }));
});

describe('B1a-5 public candidate endpoint', () => {
    it('bina jobOpeningId 400, koi candidate create nahi', async () => {
        const res = mockRes();
        await createPublicCandidate(caller({ firstName: 'A', lastName: 'B', email: 'a@x.com' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.candidate.create).not.toHaveBeenCalled();
    });

    it('body companyId dusri company ka ho par job A ka ho: candidate A company me banta hai', async () => {
        const res = mockRes();
        await createPublicCandidate(
            caller({ firstName: 'A', lastName: 'B', email: 'a@x.com', jobOpeningId: 'job-a', companyId: 'comp-EVIL' }),
            res
        );

        expect(prisma.jobOpening.findFirst).toHaveBeenCalledWith({
            where: { id: 'job-a', status: 'open', isPublic: true },
            select: { id: true, companyId: true },
        });
        expect((prisma.candidate.create as jest.Mock).mock.calls[0][0].data.companyId).toBe('comp-A');
        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('duplicate (companyId,email) par 409, job ke bina bhi dedupe', async () => {
        (prisma.candidate.findFirst as jest.Mock).mockResolvedValue({ id: 'existing' });
        const res = mockRes();
        await createPublicCandidate(
            caller({ firstName: 'A', lastName: 'B', email: 'a@x.com', jobOpeningId: 'job-a' }),
            res
        );

        expect(prisma.candidate.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ companyId: 'comp-A' }),
        }));
        expect(res.status).toHaveBeenCalledWith(409);
        expect(prisma.candidate.create).not.toHaveBeenCalled();
    });

    it('closed/private job par 404, create nahi', async () => {
        const res = mockRes();
        await createPublicCandidate(
            caller({ firstName: 'A', lastName: 'B', email: 'a@x.com', jobOpeningId: 'job-closed' }),
            res
        );

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.candidate.create).not.toHaveBeenCalled();
    });

    it('strict limiter: 10 requests ke baad 11th request 429', async () => {
        const app = express();
        app.use(express.json());
        app.post('/public/candidates', publicCandidateLimiter, (_req, res) => {
            res.json({ ok: true });
        });

        for (let i = 0; i < 10; i++) {
            await request(app).post('/public/candidates').send({}).expect(200);
        }
        await request(app).post('/public/candidates').send({}).expect(429);
    });
});
