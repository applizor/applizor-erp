import express from 'express';
import request from 'supertest';
import { Readable } from 'stream';
import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { StorageService } from '@/services/storage.service';
import assignmentRoutes from '@/routes/assignment.routes';

// D12-A1: staff assignment CRUD + grade/return, student read branch,
// RBAC gating, cross-tenant 404 and route ordering.
// D12-A2: student submit/resubmit rules + submission file download.

let mockUser: any;

jest.mock('@/middleware/auth', () => ({
    authenticate: (req: any, _res: any, next: any) => {
        req.user = mockUser;
        req.userId = mockUser?.id;
        next();
    },
}));

jest.mock('@/prisma/client', () => ({
    assignment: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    assignmentSubmission: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    course: { findFirst: jest.fn() },
    student: { findFirst: jest.fn() },
    courseEnrollment: { findFirst: jest.fn() },
}));

jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn() },
}));

jest.mock('@/services/storage.service', () => ({
    StorageService: { uploadFile: jest.fn(), deleteFile: jest.fn(), getFileStream: jest.fn() },
}));

const app = express();
app.use(express.json());
app.use('/api/lms/assignments', assignmentRoutes);

const staffUser = () => ({ id: 'user-1', companyId: 'comp-1', roles: [{ role: { name: 'Admin', permissions: [] } }] });
const studentUser = () => ({ id: 'user-2', companyId: 'comp-1', roles: [{ role: { name: 'Student', permissions: [] } }] });

beforeEach(() => {
    mockUser = staffUser();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
});

describe('D12-A1 assignment routes: RBAC + route order', () => {
    it('GET /course/:courseId is not shadowed by /:id', async () => {
        (prisma.assignment.findMany as jest.Mock).mockResolvedValue([]);

        const res = await request(app).get('/api/lms/assignments/course/course-1');

        expect(res.status).toBe(200);
        expect(prisma.assignment.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: expect.objectContaining({ courseId: 'course-1' }) })
        );
        expect(prisma.assignment.findFirst).not.toHaveBeenCalled();
    });

    it('403 with the house message when staff lacks Assignment read', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);

        const res = await request(app).get('/api/lms/assignments/course/course-1');

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'Access denied: No read rights for Assignment' });
        expect(PermissionService.hasBasicPermission).toHaveBeenCalledWith(mockUser, 'Assignment', 'read');
    });

    it('staff course list includes the submission count', async () => {
        const rows = [{ id: 'a1', _count: { submissions: 2 } }];
        (prisma.assignment.findMany as jest.Mock).mockResolvedValue(rows);

        const res = await request(app).get('/api/lms/assignments/course/course-1');

        expect(res.status).toBe(200);
        expect(res.body).toEqual(rows);
        expect(prisma.assignment.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ include: { _count: { select: { submissions: true } } } })
        );
        expect(prisma.assignment.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { courseId: 'course-1', companyId: 'comp-1' } })
        );
    });

    it('GET /:id returns 404 for a cross-tenant assignment id', async () => {
        (prisma.assignment.findFirst as jest.Mock).mockResolvedValue(null);

        const res = await request(app).get('/api/lms/assignments/assignment-x');

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: 'Assignment not found' });
        expect(prisma.assignment.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: 'assignment-x', companyId: 'comp-1' } })
        );
    });

    it('GET /:id staff view includes course summary and student-submission select', async () => {
        (prisma.assignment.findFirst as jest.Mock).mockResolvedValue({ id: 'a1', submissions: [] });

        const res = await request(app).get('/api/lms/assignments/a1');

        expect(res.status).toBe(200);
        const include = (prisma.assignment.findFirst as jest.Mock).mock.calls[0][0].include;
        expect(include.course).toEqual({ select: { id: true, title: true } });
        expect(include.submissions.include.student.select).toEqual({
            id: true, studentId: true, firstName: true, lastName: true, email: true,
        });
    });

    it('DELETE /:id returns 404 for a cross-tenant id', async () => {
        (prisma.assignment.findFirst as jest.Mock).mockResolvedValue(null);

        const res = await request(app).delete('/api/lms/assignments/assignment-x');

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: 'Assignment not found' });
        expect(prisma.assignment.delete).not.toHaveBeenCalled();
    });

    it('DELETE /:id deletes and returns the success message', async () => {
        (prisma.assignment.findFirst as jest.Mock).mockResolvedValue({ id: 'a1' });
        (prisma.assignment.delete as jest.Mock).mockResolvedValue({ id: 'a1' });

        const res = await request(app).delete('/api/lms/assignments/a1');

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ message: 'Assignment deleted successfully' });
        expect(prisma.assignment.delete).toHaveBeenCalledWith({ where: { id: 'a1' } });
    });
});

describe('D12-A1 assignment create/update validation', () => {
    it('POST requires courseId and title', async () => {
        const res = await request(app).post('/api/lms/assignments').send({ courseId: 'course-1' });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'courseId and title are required' });
        expect(prisma.assignment.create).not.toHaveBeenCalled();
    });

    it('POST rejects a whitespace-only title', async () => {
        const res = await request(app).post('/api/lms/assignments').send({ courseId: 'course-1', title: '   ' });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'courseId and title are required' });
    });

    it('POST rejects a title longer than 200 characters', async () => {
        const res = await request(app)
            .post('/api/lms/assignments')
            .send({ courseId: 'course-1', title: 'x'.repeat(201) });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'title must be between 1 and 200 characters' });
    });

    it.each([0, -5, 1001])('POST rejects maxScore %p outside (0, 1000]', async (maxScore) => {
        const res = await request(app)
            .post('/api/lms/assignments')
            .send({ courseId: 'course-1', title: 'Essay', maxScore });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'maxScore must be between 0 and 1000' });
    });

    it('POST rejects an invalid dueDate', async () => {
        const res = await request(app)
            .post('/api/lms/assignments')
            .send({ courseId: 'course-1', title: 'Essay', dueDate: 'not-a-date' });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'Invalid dueDate' });
    });

    it('POST returns 404 when the course is not in the caller company', async () => {
        (prisma.course.findFirst as jest.Mock).mockResolvedValue(null);

        const res = await request(app)
            .post('/api/lms/assignments')
            .send({ courseId: 'course-x', title: 'Essay' });

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: 'Course not found' });
        expect(prisma.assignment.create).not.toHaveBeenCalled();
    });

    it('POST creates with the caller companyId and a trimmed title', async () => {
        (prisma.course.findFirst as jest.Mock).mockResolvedValue({ id: 'course-1' });
        (prisma.assignment.create as jest.Mock).mockResolvedValue({ id: 'a1' });

        const res = await request(app)
            .post('/api/lms/assignments')
            .send({ courseId: 'course-1', title: '  Essay  ', dueDate: '2026-12-31T00:00:00.000Z' });

        expect(res.status).toBe(201);
        expect(res.body).toEqual({ id: 'a1' });
        expect(prisma.course.findFirst).toHaveBeenCalledWith({ where: { id: 'course-1', companyId: 'comp-1' } });
        expect(prisma.assignment.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                companyId: 'comp-1',
                courseId: 'course-1',
                title: 'Essay',
                maxScore: 100,
                dueDate: new Date('2026-12-31T00:00:00.000Z'),
            }),
        });
    });

    it('PUT returns 404 for a cross-tenant id', async () => {
        (prisma.assignment.findFirst as jest.Mock).mockResolvedValue(null);

        const res = await request(app).put('/api/lms/assignments/a-x').send({ title: 'New' });

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: 'Assignment not found' });
        expect(prisma.assignment.update).not.toHaveBeenCalled();
    });

    it('PUT updates only the provided fields', async () => {
        (prisma.assignment.findFirst as jest.Mock).mockResolvedValue({ id: 'a1' });
        (prisma.assignment.update as jest.Mock).mockResolvedValue({ id: 'a1', title: 'New' });

        const res = await request(app).put('/api/lms/assignments/a1').send({ title: 'New' });

        expect(res.status).toBe(200);
        expect(prisma.assignment.update).toHaveBeenCalledWith({ where: { id: 'a1' }, data: { title: 'New' } });
    });

    it('PUT validates maxScore when provided', async () => {
        (prisma.assignment.findFirst as jest.Mock).mockResolvedValue({ id: 'a1' });

        const res = await request(app).put('/api/lms/assignments/a1').send({ maxScore: 5000 });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'maxScore must be between 0 and 1000' });
    });
});

describe('D12-A1 submissions list, grade and return', () => {
    it('GET /:id/submissions returns 404 when the assignment is missing', async () => {
        (prisma.assignment.findFirst as jest.Mock).mockResolvedValue(null);

        const res = await request(app).get('/api/lms/assignments/a1/submissions');

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: 'Assignment not found' });
    });

    it('GET /:id/submissions applies status/studentId filters and includes the student summary', async () => {
        (prisma.assignment.findFirst as jest.Mock).mockResolvedValue({ id: 'a1' });
        (prisma.assignmentSubmission.findMany as jest.Mock).mockResolvedValue([]);

        const res = await request(app).get('/api/lms/assignments/a1/submissions?status=graded&studentId=st1');

        expect(res.status).toBe(200);
        expect(prisma.assignmentSubmission.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { assignmentId: 'a1', companyId: 'comp-1', status: 'graded', studentId: 'st1' },
                include: {
                    student: { select: { id: true, studentId: true, firstName: true, lastName: true, email: true } },
                },
            })
        );
    });

    it('grade returns 404 when the submission is not in this assignment/company', async () => {
        (prisma.assignmentSubmission.findFirst as jest.Mock).mockResolvedValue(null);

        const res = await request(app).put('/api/lms/assignments/a1/submissions/s-x/grade').send({ score: 10 });

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: 'Submission not found' });
        expect(prisma.assignmentSubmission.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: 's-x', assignmentId: 'a1', companyId: 'comp-1' } })
        );
    });

    it.each([-1, 101])('grade rejects score %p outside [0, maxScore]', async (score) => {
        (prisma.assignmentSubmission.findFirst as jest.Mock).mockResolvedValue({
            id: 's1', assignment: { maxScore: 100 },
        });

        const res = await request(app).put('/api/lms/assignments/a1/submissions/s1/grade').send({ score });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'score must be between 0 and 100' });
        expect(prisma.assignmentSubmission.update).not.toHaveBeenCalled();
    });

    it('grade stores graded metadata and the grading user', async () => {
        (prisma.assignmentSubmission.findFirst as jest.Mock).mockResolvedValue({
            id: 's1', assignment: { maxScore: 100 },
        });
        (prisma.assignmentSubmission.update as jest.Mock).mockResolvedValue({ id: 's1', status: 'graded' });

        const res = await request(app)
            .put('/api/lms/assignments/a1/submissions/s1/grade')
            .send({ score: 85, feedback: 'Good work' });

        expect(res.status).toBe(200);
        expect(prisma.assignmentSubmission.update).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { id: 's1' },
                data: expect.objectContaining({
                    score: 85,
                    feedback: 'Good work',
                    status: 'graded',
                    gradedById: 'user-1',
                    gradedAt: expect.any(Date),
                }),
            })
        );
    });

    it('return requires non-empty feedback before any lookup', async () => {
        const res = await request(app)
            .put('/api/lms/assignments/a1/submissions/s1/return')
            .send({ feedback: '  ' });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'Feedback is required when returning a submission' });
        expect(prisma.assignmentSubmission.findFirst).not.toHaveBeenCalled();
    });

    it('return sets status returned and keeps the previous score', async () => {
        (prisma.assignmentSubmission.findFirst as jest.Mock).mockResolvedValue({ id: 's1', score: 70 });
        (prisma.assignmentSubmission.update as jest.Mock).mockResolvedValue({ id: 's1', status: 'returned' });

        const res = await request(app)
            .put('/api/lms/assignments/a1/submissions/s1/return')
            .send({ feedback: 'Please revise' });

        expect(res.status).toBe(200);
        const data = (prisma.assignmentSubmission.update as jest.Mock).mock.calls[0][0].data;
        expect(data).toEqual({ status: 'returned', feedback: 'Please revise' });
        expect(data.score).toBeUndefined();
    });
});

describe('D12-A1 student branch', () => {
    beforeEach(() => {
        mockUser = studentUser();
    });

    it('403 when the user has no Student profile', async () => {
        (prisma.student.findFirst as jest.Mock).mockResolvedValue(null);

        const res = await request(app).get('/api/lms/assignments/course/c1');

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'Student profile not found' });
    });

    it('403 when the student is not enrolled in the course', async () => {
        (prisma.student.findFirst as jest.Mock).mockResolvedValue({ id: 'st1' });
        (prisma.courseEnrollment.findFirst as jest.Mock).mockResolvedValue(null);

        const res = await request(app).get('/api/lms/assignments/course/c1');

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'You are not enrolled in this course' });
        expect(prisma.assignment.findMany).not.toHaveBeenCalled();
    });

    it('lists active assignments only with mySubmission (own submission)', async () => {
        (prisma.student.findFirst as jest.Mock).mockResolvedValue({ id: 'st1' });
        (prisma.courseEnrollment.findFirst as jest.Mock).mockResolvedValue({ id: 'e1' });
        (prisma.assignment.findMany as jest.Mock).mockResolvedValue([
            { id: 'a1', title: 'Essay', submissions: [{ id: 's1', studentId: 'st1' }] },
        ]);

        const res = await request(app).get('/api/lms/assignments/course/c1');

        expect(res.status).toBe(200);
        expect(res.body).toEqual([{ id: 'a1', title: 'Essay', mySubmission: { id: 's1', studentId: 'st1' } }]);
        expect(res.body[0].submissions).toBeUndefined();
        expect(prisma.assignment.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { courseId: 'c1', companyId: 'comp-1', isActive: true },
                include: expect.objectContaining({
                    submissions: expect.objectContaining({ where: { studentId: 'st1' }, take: 1 }),
                }),
            })
        );
        expect(PermissionService.hasBasicPermission).not.toHaveBeenCalled();
    });

    it('detail returns only the own submission, never the submissions array', async () => {
        (prisma.assignment.findFirst as jest.Mock).mockResolvedValue({
            id: 'a1', courseId: 'c1', course: { id: 'c1', title: 'Course' },
        });
        (prisma.student.findFirst as jest.Mock).mockResolvedValue({ id: 'st1' });
        (prisma.courseEnrollment.findFirst as jest.Mock).mockResolvedValue({ id: 'e1' });
        (prisma.assignmentSubmission.findFirst as jest.Mock).mockResolvedValue({ id: 's1', studentId: 'st1' });

        const res = await request(app).get('/api/lms/assignments/a1');

        expect(res.status).toBe(200);
        expect(res.body.mySubmission).toEqual({ id: 's1', studentId: 'st1' });
        expect(res.body.submissions).toBeUndefined();
        expect(prisma.assignmentSubmission.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({ where: { assignmentId: 'a1', studentId: 'st1', companyId: 'comp-1' } })
        );
    });
});

describe('D12-A2 student submit', () => {
    const openAssignment = {
        id: 'a1', courseId: 'c1', isActive: true, dueDate: null as Date | null, allowLate: false, maxScore: 100,
    };

    beforeEach(() => {
        mockUser = studentUser();
        (prisma.assignment.findFirst as jest.Mock).mockResolvedValue({ ...openAssignment });
        (prisma.student.findFirst as jest.Mock).mockResolvedValue({ id: 'st1' });
        (prisma.courseEnrollment.findFirst as jest.Mock).mockResolvedValue({ id: 'e1' });
        (prisma.assignmentSubmission.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.assignmentSubmission.create as jest.Mock).mockImplementation((args: any) =>
            Promise.resolve({ id: 'sub1', ...args.data }));
        (prisma.assignmentSubmission.update as jest.Mock).mockImplementation((args: any) =>
            Promise.resolve({ id: 'sub1', ...args.data }));
        (StorageService.uploadFile as jest.Mock).mockResolvedValue('https://storage.example/comp-1/assignments/a1/file.pdf');
        (StorageService.deleteFile as jest.Mock).mockResolvedValue(undefined);
    });

    it('403 for non-student users', async () => {
        mockUser = staffUser();

        const res = await request(app).post('/api/lms/assignments/a1/submit').send({ content: 'Answer' });

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'Only student profiles can submit assignments' });
    });

    it('403 when the student has no Student profile', async () => {
        (prisma.student.findFirst as jest.Mock).mockResolvedValue(null);

        const res = await request(app).post('/api/lms/assignments/a1/submit').send({ content: 'Answer' });

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'Student profile not found' });
    });

    it('403 when the student is not enrolled', async () => {
        (prisma.courseEnrollment.findFirst as jest.Mock).mockResolvedValue(null);

        const res = await request(app).post('/api/lms/assignments/a1/submit').send({ content: 'Answer' });

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'You are not enrolled in this course' });
    });

    it('404 for a cross-tenant assignment id', async () => {
        (prisma.assignment.findFirst as jest.Mock).mockResolvedValue(null);

        const res = await request(app).post('/api/lms/assignments/a-x/submit').send({ content: 'Answer' });

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: 'Assignment not found' });
    });

    it('400 when the assignment is inactive', async () => {
        (prisma.assignment.findFirst as jest.Mock).mockResolvedValue({ ...openAssignment, isActive: false });

        const res = await request(app).post('/api/lms/assignments/a1/submit').send({ content: 'Answer' });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'Assignment is not active' });
    });

    it('400 Assignment is closed when past due and late is not allowed', async () => {
        (prisma.assignment.findFirst as jest.Mock).mockResolvedValue({
            ...openAssignment, dueDate: new Date('2020-01-01T00:00:00.000Z'), allowLate: false,
        });

        const res = await request(app).post('/api/lms/assignments/a1/submit').send({ content: 'Answer' });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'Assignment is closed' });
    });

    it('accepts a late submission flagged isLate when allowLate is true', async () => {
        (prisma.assignment.findFirst as jest.Mock).mockResolvedValue({
            ...openAssignment, dueDate: new Date('2020-01-01T00:00:00.000Z'), allowLate: true,
        });

        const res = await request(app).post('/api/lms/assignments/a1/submit').send({ content: 'Answer' });

        expect(res.status).toBe(200);
        expect(prisma.assignmentSubmission.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ isLate: true, status: 'submitted' }),
        });
    });

    it('400 when neither content nor file is provided', async () => {
        const res = await request(app).post('/api/lms/assignments/a1/submit').send({ content: '   ' });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'Submission content or file is required' });
    });

    it('400 when content exceeds 20000 characters', async () => {
        const res = await request(app)
            .post('/api/lms/assignments/a1/submit')
            .send({ content: 'x'.repeat(20001) });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'content must be at most 20000 characters' });
    });

    it('400 Unsupported file type for a disallowed extension', async () => {
        const res = await request(app)
            .post('/api/lms/assignments/a1/submit')
            .attach('file', Buffer.from('MZ'), { filename: 'virus.exe', contentType: 'application/octet-stream' });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'Unsupported file type' });
        expect(StorageService.uploadFile).not.toHaveBeenCalled();
    });

    it('400 Unsupported file type when the mimetype is not in the extension family', async () => {
        const res = await request(app)
            .post('/api/lms/assignments/a1/submit')
            .attach('file', Buffer.from('not a png'), { filename: 'notes.png', contentType: 'application/pdf' });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'Unsupported file type' });
    });

    it('409 when the existing submission is already graded', async () => {
        (prisma.assignmentSubmission.findFirst as jest.Mock).mockResolvedValue({
            id: 'sub1', status: 'graded', attemptCount: 1,
        });

        const res = await request(app).post('/api/lms/assignments/a1/submit').send({ content: 'Answer' });

        expect(res.status).toBe(409);
        expect(res.body).toEqual({ error: 'Submission already graded. Ask your instructor to return it for revision.' });
        expect(StorageService.uploadFile).not.toHaveBeenCalled();
        expect(prisma.assignmentSubmission.update).not.toHaveBeenCalled();
    });

    it('first submission creates attemptCount 1 with a company-prefixed stored file', async () => {
        const res = await request(app)
            .post('/api/lms/assignments/a1/submit')
            .field('content', 'My answer')
            .attach('file', Buffer.from('pdf-bytes'), { filename: 'homework.pdf', contentType: 'application/pdf' });

        expect(res.status).toBe(200);
        expect(StorageService.uploadFile).toHaveBeenCalledWith(
            expect.any(Buffer),
            expect.stringMatching(/^assignments\/comp-1\/a1\/st1_\d+_homework\.pdf$/),
            'application/pdf',
            'comp-1'
        );
        expect(prisma.assignmentSubmission.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                companyId: 'comp-1',
                assignmentId: 'a1',
                studentId: 'st1',
                attemptCount: 1,
                status: 'submitted',
                isLate: false,
                content: 'My answer',
            }),
        });
    });

    it('resubmission after return increments attemptCount, resets the lifecycle and deletes the old file', async () => {
        (prisma.assignmentSubmission.findFirst as jest.Mock).mockResolvedValue({
            id: 'sub1', status: 'returned', attemptCount: 2, attachmentPath: 'https://old/file.pdf',
        });

        const res = await request(app)
            .post('/api/lms/assignments/a1/submit')
            .field('content', 'Revised answer')
            .attach('file', Buffer.from('new'), { filename: 'revised.pdf', contentType: 'application/pdf' });

        expect(res.status).toBe(200);
        expect(prisma.assignmentSubmission.update).toHaveBeenCalledWith({
            where: { id: 'sub1' },
            data: expect.objectContaining({
                attemptCount: 3,
                status: 'submitted',
                score: null,
                feedback: null,
                gradedAt: null,
                gradedById: null,
                submittedAt: expect.any(Date),
            }),
        });
        await new Promise((resolve) => setImmediate(resolve));
        expect(StorageService.deleteFile).toHaveBeenCalledWith('https://old/file.pdf', 'comp-1');
    });
});

describe('D12-A2 submission file download', () => {
    beforeEach(() => {
        mockUser = staffUser();
        (prisma.assignmentSubmission.findFirst as jest.Mock).mockResolvedValue({
            id: 'sub1', studentId: 'st1', companyId: 'comp-1',
            attachmentPath: 'https://storage.example/comp-1/assignments/a1/file.pdf',
            fileName: 'homework.pdf',
        });
        (StorageService.getFileStream as jest.Mock).mockResolvedValue(Readable.from(Buffer.from('file-bytes')));
    });

    it('staff without Assignment read gets the house 403', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);

        const res = await request(app).get('/api/lms/assignments/submissions/sub1/file');

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'Access denied: No read rights for Assignment' });
        expect(StorageService.getFileStream).not.toHaveBeenCalled();
    });

    it('cross-tenant submission id is 404', async () => {
        (prisma.assignmentSubmission.findFirst as jest.Mock).mockResolvedValue(null);

        const res = await request(app).get('/api/lms/assignments/submissions/sub-x/file');

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: 'Submission not found' });
        expect(prisma.assignmentSubmission.findFirst).toHaveBeenCalledWith({
            where: { id: 'sub-x', companyId: 'comp-1' },
        });
    });

    it('404 File not found when the submission has no attachment', async () => {
        (prisma.assignmentSubmission.findFirst as jest.Mock).mockResolvedValue({
            id: 'sub1', studentId: 'st1', companyId: 'comp-1', attachmentPath: null, fileName: null,
        });

        const res = await request(app).get('/api/lms/assignments/submissions/sub1/file');

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: 'File not found' });
    });

    it('404 File not found when the storage object is missing', async () => {
        (StorageService.getFileStream as jest.Mock).mockResolvedValue(null);

        const res = await request(app).get('/api/lms/assignments/submissions/sub1/file');

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ error: 'File not found' });
    });

    it('owning student streams the file with a forced content type', async () => {
        mockUser = studentUser();
        (prisma.student.findFirst as jest.Mock).mockResolvedValue({ id: 'st1' });

        const res = await request(app).get('/api/lms/assignments/submissions/sub1/file');

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toBe('application/pdf');
        expect(res.headers['content-disposition']).toContain('attachment; filename="homework.pdf"');
        expect(res.headers['x-content-type-options']).toBe('nosniff');
    });

    it('student cannot read another student submission', async () => {
        mockUser = studentUser();
        (prisma.student.findFirst as jest.Mock).mockResolvedValue({ id: 'st1' });
        (prisma.assignmentSubmission.findFirst as jest.Mock).mockResolvedValue({
            id: 'sub2', studentId: 'st2', companyId: 'comp-1',
            attachmentPath: 'https://storage.example/comp-1/assignments/a1/other.pdf',
            fileName: 'other.pdf',
        });

        const res = await request(app).get('/api/lms/assignments/submissions/sub2/file');

        expect(res.status).toBe(403);
        expect(res.body).toEqual({ error: 'Access denied' });
        expect(StorageService.getFileStream).not.toHaveBeenCalled();
    });

    it('staff can download any in-company submission with the extension-forced type', async () => {
        (prisma.assignmentSubmission.findFirst as jest.Mock).mockResolvedValue({
            id: 'sub2', studentId: 'st2', companyId: 'comp-1',
            attachmentPath: 'https://storage.example/comp-1/assignments/a1/photo.png',
            fileName: 'photo.png',
        });

        const res = await request(app).get('/api/lms/assignments/submissions/sub2/file');

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toBe('image/png');
    });
});
