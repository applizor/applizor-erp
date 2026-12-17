import prisma from '@/prisma/client';
import { submitExam } from '@/controllers/exam.controller';
import { generateCertificateNo } from '@/controllers/certificate.controller';

// Batch R1 item 1: exam auto-issue path P2002 (certificate number collision) par
// naya number generate karke retry karta hai, max 3 attempts.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        student: { findFirst: jest.fn() },
        exam: { findFirst: jest.fn() },
        courseEnrollment: { findFirst: jest.fn(), updateMany: jest.fn() },
        examSubmission: { create: jest.fn() },
        lecture: { count: jest.fn() },
        lectureProgress: { count: jest.fn() },
        certificate: { findFirst: jest.fn(), create: jest.fn() },
        certificateTemplate: { findFirst: jest.fn() },
    },
}));
jest.mock('@/controllers/certificate.controller', () => ({
    generateCertificateNo: jest.fn(),
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn().mockReturnValue(true) },
}));

const mockPrisma = prisma as any;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const p2002 = () => Object.assign(new Error('Unique constraint failed on the fields: (`certificateNo`)'), { code: 'P2002' });

beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.student.findFirst.mockResolvedValue({ id: 'stu-1' });
    mockPrisma.exam.findFirst.mockResolvedValue({
        id: 'exam-1',
        courseId: 'course-1',
        passingScore: 50,
        course: { title: 'TypeScript', duration: '1 month' },
        questions: [{ id: 'q1', questionText: 'Q1', correctOption: 0 }],
    });
    mockPrisma.courseEnrollment.findFirst.mockResolvedValue({ id: 'enr-1' });
    mockPrisma.examSubmission.create.mockResolvedValue({ id: 'sub-1' });
    mockPrisma.lecture.count.mockResolvedValue(1);
    mockPrisma.lectureProgress.count.mockResolvedValue(1);
    mockPrisma.courseEnrollment.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.certificate.findFirst.mockResolvedValue(null);
    mockPrisma.certificateTemplate.findFirst.mockResolvedValue(null);
    (generateCertificateNo as jest.Mock)
        .mockResolvedValueOnce('CERT-2026-0001')
        .mockResolvedValueOnce('CERT-2026-0002')
        .mockResolvedValueOnce('CERT-2026-0003');
});

const req = () => ({
    params: { id: 'exam-1' },
    body: { answers: { q1: 0 } },
    user: { id: 'u1', companyId: 'comp-1', roles: [] },
} as any);

describe('exam auto-issue certificate retry', () => {
    it('P2002 par naya number generate karke retry karta hai aur certificate ban jata hai', async () => {
        mockPrisma.certificate.create
            .mockRejectedValueOnce(p2002())
            .mockRejectedValueOnce(p2002())
            .mockResolvedValueOnce({ id: 'cert-1' });

        const res = mockRes();
        await submitExam(req(), res);

        expect(mockPrisma.certificate.create).toHaveBeenCalledTimes(3);
        expect(generateCertificateNo).toHaveBeenCalledTimes(3);
        const numbers = mockPrisma.certificate.create.mock.calls.map((c: any) => c[0].data.certificateNo);
        expect(numbers).toEqual(['CERT-2026-0001', 'CERT-2026-0002', 'CERT-2026-0003']);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            certificateCreated: true,
            certificateId: 'cert-1',
        }));
    });

    it('3 P2002 ke baad error deta hai (infinite retry nahi)', async () => {
        mockPrisma.certificate.create.mockRejectedValue(p2002());

        const res = mockRes();
        await submitExam(req(), res);

        expect(mockPrisma.certificate.create).toHaveBeenCalledTimes(3);
        expect(generateCertificateNo).toHaveBeenCalledTimes(3);
        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            error: expect.stringContaining('Unique constraint'),
        }));
    });
});
