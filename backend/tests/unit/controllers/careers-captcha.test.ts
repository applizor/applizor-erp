import prisma from '@/prisma/client';
import {
    createPublicCandidate,
    getPublicCaptcha,
    issueCaptchaChallenge,
} from '@/controllers/candidate.controller';

// PM-5b item 7: careers public apply par honeypot + arithmetic captcha.
// - hidden `website` field non-empty => silent 400
// - captcha token HMAC-signed, expiry ke saath; galat answer => 400
// - sahi answer => application create

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        jobOpening: { findFirst: jest.fn() },
        candidate: { findFirst: jest.fn(), create: jest.fn() },
    },
}));

jest.mock('@/services/permission.service', () => ({ PermissionService: {} }));
jest.mock('@/services/recruitment.service', () => ({ RecruitmentService: {} }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.set = jest.fn().mockReturnValue(res);
    return res;
};

const solve = (question: string): number => {
    const match = question.match(/(\d+)\s*\+\s*(\d+)/);
    if (!match) throw new Error(`Unexpected captcha question: ${question}`);
    return Number(match[1]) + Number(match[2]);
};

const applyBody = (overrides: any = {}) => {
    const { question, token } = issueCaptchaChallenge();
    return {
        firstName: 'Asha',
        lastName: 'Rao',
        email: 'asha@example.com',
        jobOpeningId: 'job-1',
        captchaChallenge: token,
        captchaAnswer: solve(question),
        website: '',
        ...overrides,
    };
};

beforeEach(() => {
    jest.clearAllMocks();
    process.env.CAPTCHA_SECRET = 'test-captcha-secret';
    (prisma.jobOpening.findFirst as jest.Mock).mockResolvedValue({ id: 'job-1', companyId: 'comp-1' });
    (prisma.candidate.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.candidate.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'cand-1', ...data }));
});

describe('careers apply captcha/honeypot (PM-5b item 7)', () => {
    it('honeypot `website` filled => 400 silent, candidate create nahi', async () => {
        const res = mockRes();
        await createPublicCandidate({
            body: applyBody({ website: 'https://spam.example' }),
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.candidate.create).not.toHaveBeenCalled();
    });

    it('galat captcha answer => 400, candidate create nahi', async () => {
        const res = mockRes();
        await createPublicCandidate({
            body: applyBody({ captchaAnswer: -1 }),
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.candidate.create).not.toHaveBeenCalled();
    });

    it('captcha token tamper => 400', async () => {
        const body = applyBody();
        const res = mockRes();
        await createPublicCandidate({
            body: { ...body, captchaChallenge: `${body.captchaChallenge}x` },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.candidate.create).not.toHaveBeenCalled();
    });

    it('missing captcha => 400', async () => {
        const body = applyBody();
        delete (body as any).captchaChallenge;
        delete (body as any).captchaAnswer;

        const res = mockRes();
        await createPublicCandidate({ body } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.candidate.create).not.toHaveBeenCalled();
    });

    it('sahi captcha + clean honeypot => application create hoti hai', async () => {
        const res = mockRes();
        await createPublicCandidate({ body: applyBody() } as any, res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.candidate.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                companyId: 'comp-1',
                email: 'asha@example.com',
                jobOpeningId: 'job-1',
            }),
        }));
    });

    it('GET captcha endpoint {question, token} deta hai jo verify hota hai', async () => {
        const res = mockRes();
        getPublicCaptcha({} as any, res);

        const payload = (res.json as jest.Mock).mock.calls[0][0];
        expect(typeof payload.question).toBe('string');
        expect(typeof payload.token).toBe('string');

        const applyRes = mockRes();
        await createPublicCandidate({
            body: applyBody({
                captchaChallenge: payload.token,
                captchaAnswer: solve(payload.question),
            }),
        } as any, applyRes);
        expect(applyRes.status).toHaveBeenCalledWith(201);
    });
});
