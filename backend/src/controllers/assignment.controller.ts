import { Response } from 'express';
import { Readable } from 'stream';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { PermissionService } from '../services/permission.service';
import { StorageService } from '../services/storage.service';
import { buildContentDisposition } from '../utils/http';

// D12-A1: staff assignment CRUD + grade/return (spec rows 1-5, 8-10).
// D12-A2: student submit + submission file download (spec rows 6-7).

const ASSIGNMENT_MODULE = 'Assignment';
const MAX_TITLE_LENGTH = 200;
const MAX_SCORE_LIMIT = 1000;
const MAX_ATTACHMENT_PATH_LENGTH = 500;
const MAX_FEEDBACK_LENGTH = 5000;
const MAX_CONTENT_LENGTH = 20000;

// Extension allowlist -> forced content type used on download (never the
// uploaded mimetype) and the accepted upload mimetypes per family (spec §3.3).
const FORCED_CONTENT_TYPES: Record<string, string> = {
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    zip: 'application/zip',
};
const ALLOWED_UPLOAD_MIME_TYPES: Record<string, string[]> = {
    pdf: ['application/pdf'],
    doc: ['application/msword'],
    docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    png: ['image/png'],
    jpg: ['image/jpeg'],
    jpeg: ['image/jpeg'],
    zip: ['application/zip', 'application/x-zip-compressed', 'multipart/x-zip'],
};

function fileExtension(name: string | null | undefined): string {
    if (!name) return '';
    const base = name.split(/[\\/]/).pop() || '';
    const dot = base.lastIndexOf('.');
    return dot >= 0 ? base.slice(dot + 1).toLowerCase() : '';
}


const STUDENT_SUMMARY_SELECT = {
    id: true,
    studentId: true,
    firstName: true,
    lastName: true,
    email: true,
} as const;

/** Role-name string match - same LMS gating precedent as exam.controller. */
function isStudentUser(user: any): boolean {
    return !!user?.roles?.some((r: any) => r.role?.name?.toLowerCase() === 'student');
}

function requirePermission(user: any, action: 'create' | 'read' | 'update' | 'delete', res: Response): boolean {
    if (!PermissionService.hasBasicPermission(user, ASSIGNMENT_MODULE, action)) {
        res.status(403).json({ error: `Access denied: No ${action} rights for ${ASSIGNMENT_MODULE}` });
        return false;
    }
    return true;
}

/** Student branch prerequisite: a Student profile for the logged-in user. */
async function resolveStudent(user: any, res: Response): Promise<{ id: string } | null> {
    const student = await prisma.student.findFirst({
        where: { userId: user.id, companyId: user.companyId },
        select: { id: true },
    });
    if (!student) {
        res.status(403).json({ error: 'Student profile not found' });
        return null;
    }
    return student;
}

/** Student branch prerequisite: active enrollment in the assignment's course. */
async function ensureEnrolled(studentId: string, courseId: string, companyId: string, res: Response): Promise<boolean> {
    const enrollment = await prisma.courseEnrollment.findFirst({
        where: { studentId, courseId, companyId },
        select: { id: true },
    });
    if (!enrollment) {
        res.status(403).json({ error: 'You are not enrolled in this course' });
        return false;
    }
    return true;
}

/** dueDate: undefined = untouched, null = clear, otherwise a parseable date string. */
function parseDueDate(value: unknown): { valid: boolean; value: Date | null | undefined } {
    if (value === undefined) return { valid: true, value: undefined };
    if (value === null) return { valid: true, value: null };
    if (typeof value !== 'string' || value.trim() === '') return { valid: false, value: undefined };
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return { valid: false, value: undefined };
    return { valid: true, value: date };
}

function optionalString(value: unknown): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value !== 'string') return undefined;
    return value;
}

// ---------------------------------------------------------------------------
// Row 1 + 2: course assignment list and assignment detail (staff + student)
// ---------------------------------------------------------------------------

export const getAssignmentsByCourse = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) return res.status(401).json({ error: 'Unauthorized' });
        const { courseId } = req.params;

        if (isStudentUser(user)) {
            const student = await resolveStudent(user, res);
            if (!student) return;
            if (!(await ensureEnrolled(student.id, courseId, user.companyId, res))) return;

            // Students see active assignments only, each with their own submission only.
            const assignments = await prisma.assignment.findMany({
                where: { courseId, companyId: user.companyId, isActive: true },
                include: {
                    submissions: {
                        where: { studentId: student.id },
                        orderBy: { submittedAt: 'desc' },
                        take: 1,
                    },
                },
                orderBy: { createdAt: 'desc' },
            });
            return res.json(assignments.map((a: any) => {
                const { submissions, ...rest } = a;
                return { ...rest, mySubmission: submissions[0] || null };
            }));
        }

        if (!requirePermission(user, 'read', res)) return;

        const assignments = await prisma.assignment.findMany({
            where: { courseId, companyId: user.companyId },
            include: { _count: { select: { submissions: true } } },
            orderBy: { createdAt: 'desc' },
        });
        return res.json(assignments);
    } catch (error) {
        console.error('getAssignmentsByCourse failed', error);
        return res.status(500).json({ error: 'Failed to fetch assignments' });
    }
};

export const getAssignment = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) return res.status(401).json({ error: 'Unauthorized' });
        const { id } = req.params;

        if (isStudentUser(user)) {
            const assignment = await prisma.assignment.findFirst({
                where: { id, companyId: user.companyId },
                include: { course: { select: { id: true, title: true } } },
            });
            if (!assignment) return res.status(404).json({ error: 'Assignment not found' });

            const student = await resolveStudent(user, res);
            if (!student) return;
            if (!(await ensureEnrolled(student.id, assignment.courseId, user.companyId, res))) return;

            const mySubmission = await prisma.assignmentSubmission.findFirst({
                where: { assignmentId: assignment.id, studentId: student.id, companyId: user.companyId },
            });
            // Own submission only - never the full submissions array.
            return res.json({ ...assignment, mySubmission });
        }

        if (!requirePermission(user, 'read', res)) return;

        const assignment = await prisma.assignment.findFirst({
            where: { id, companyId: user.companyId },
            include: {
                course: { select: { id: true, title: true } },
                submissions: {
                    include: { student: { select: STUDENT_SUMMARY_SELECT } },
                    orderBy: { submittedAt: 'desc' },
                },
            },
        });
        if (!assignment) return res.status(404).json({ error: 'Assignment not found' });
        return res.json(assignment);
    } catch (error) {
        console.error('getAssignment failed', error);
        return res.status(500).json({ error: 'Failed to fetch assignment' });
    }
};

// ---------------------------------------------------------------------------
// Rows 3-5: staff create / update / delete
// ---------------------------------------------------------------------------

export const createAssignment = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) return res.status(401).json({ error: 'Unauthorized' });
        if (!requirePermission(user, 'create', res)) return;

        const { courseId, title } = req.body || {};
        if (!courseId || typeof courseId !== 'string' || !title || typeof title !== 'string' || !title.trim()) {
            return res.status(400).json({ error: 'courseId and title are required' });
        }
        const cleanTitle = title.trim();
        if (cleanTitle.length > MAX_TITLE_LENGTH) {
            return res.status(400).json({ error: `title must be between 1 and ${MAX_TITLE_LENGTH} characters` });
        }

        const maxScore = req.body.maxScore === undefined ? 100 : req.body.maxScore;
        if (typeof maxScore !== 'number' || !Number.isFinite(maxScore) || maxScore <= 0 || maxScore > MAX_SCORE_LIMIT) {
            return res.status(400).json({ error: `maxScore must be between 0 and ${MAX_SCORE_LIMIT}` });
        }

        const dueDate = parseDueDate(req.body.dueDate);
        if (!dueDate.valid) return res.status(400).json({ error: 'Invalid dueDate' });

        const attachmentPath = optionalString(req.body.attachmentPath);
        if (attachmentPath && attachmentPath.length > MAX_ATTACHMENT_PATH_LENGTH) {
            return res.status(400).json({ error: `attachmentPath must be at most ${MAX_ATTACHMENT_PATH_LENGTH} characters` });
        }
        if (req.body.allowLate !== undefined && typeof req.body.allowLate !== 'boolean') {
            return res.status(400).json({ error: 'allowLate must be a boolean' });
        }
        if (req.body.isActive !== undefined && typeof req.body.isActive !== 'boolean') {
            return res.status(400).json({ error: 'isActive must be a boolean' });
        }

        const course = await prisma.course.findFirst({ where: { id: courseId, companyId: user.companyId } });
        if (!course) return res.status(404).json({ error: 'Course not found' });

        const assignment = await prisma.assignment.create({
            data: {
                companyId: user.companyId,
                courseId,
                title: cleanTitle,
                description: optionalString(req.body.description) ?? null,
                instructions: optionalString(req.body.instructions) ?? null,
                attachmentPath: attachmentPath ?? null,
                dueDate: dueDate.value ?? null,
                allowLate: req.body.allowLate ?? false,
                maxScore,
                isActive: req.body.isActive ?? true,
            },
        });
        return res.status(201).json(assignment);
    } catch (error) {
        console.error('createAssignment failed', error);
        return res.status(500).json({ error: 'Failed to create assignment' });
    }
};

export const updateAssignment = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) return res.status(401).json({ error: 'Unauthorized' });
        if (!requirePermission(user, 'update', res)) return;

        const { id } = req.params;
        const existing = await prisma.assignment.findFirst({ where: { id, companyId: user.companyId } });
        if (!existing) return res.status(404).json({ error: 'Assignment not found' });

        const data: Record<string, any> = {};

        if (req.body.title !== undefined) {
            if (typeof req.body.title !== 'string' || !req.body.title.trim()) {
                return res.status(400).json({ error: `title must be between 1 and ${MAX_TITLE_LENGTH} characters` });
            }
            const cleanTitle = req.body.title.trim();
            if (cleanTitle.length > MAX_TITLE_LENGTH) {
                return res.status(400).json({ error: `title must be between 1 and ${MAX_TITLE_LENGTH} characters` });
            }
            data.title = cleanTitle;
        }

        if (req.body.maxScore !== undefined) {
            const maxScore = req.body.maxScore;
            if (typeof maxScore !== 'number' || !Number.isFinite(maxScore) || maxScore <= 0 || maxScore > MAX_SCORE_LIMIT) {
                return res.status(400).json({ error: `maxScore must be between 0 and ${MAX_SCORE_LIMIT}` });
            }
            data.maxScore = maxScore;
        }

        const dueDate = parseDueDate(req.body.dueDate);
        if (!dueDate.valid) return res.status(400).json({ error: 'Invalid dueDate' });
        if (dueDate.value !== undefined) data.dueDate = dueDate.value;

        if (req.body.attachmentPath !== undefined) {
            const attachmentPath = optionalString(req.body.attachmentPath);
            if (attachmentPath && attachmentPath.length > MAX_ATTACHMENT_PATH_LENGTH) {
                return res.status(400).json({ error: `attachmentPath must be at most ${MAX_ATTACHMENT_PATH_LENGTH} characters` });
            }
            data.attachmentPath = attachmentPath ?? null;
        }

        for (const field of ['description', 'instructions'] as const) {
            if (req.body[field] !== undefined) data[field] = optionalString(req.body[field]) ?? null;
        }
        for (const field of ['allowLate', 'isActive'] as const) {
            if (req.body[field] !== undefined) {
                if (typeof req.body[field] !== 'boolean') {
                    return res.status(400).json({ error: `${field} must be a boolean` });
                }
                data[field] = req.body[field];
            }
        }

        if (req.body.courseId !== undefined) {
            if (typeof req.body.courseId !== 'string' || !req.body.courseId) {
                return res.status(400).json({ error: 'courseId and title are required' });
            }
            const course = await prisma.course.findFirst({ where: { id: req.body.courseId, companyId: user.companyId } });
            if (!course) return res.status(404).json({ error: 'Course not found' });
            data.courseId = req.body.courseId;
        }

        const assignment = await prisma.assignment.update({ where: { id }, data });
        return res.json(assignment);
    } catch (error) {
        console.error('updateAssignment failed', error);
        return res.status(500).json({ error: 'Failed to update assignment' });
    }
};

export const deleteAssignment = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) return res.status(401).json({ error: 'Unauthorized' });
        if (!requirePermission(user, 'delete', res)) return;

        const { id } = req.params;
        const existing = await prisma.assignment.findFirst({ where: { id, companyId: user.companyId } });
        if (!existing) return res.status(404).json({ error: 'Assignment not found' });

        await prisma.assignment.delete({ where: { id } });
        return res.json({ message: 'Assignment deleted successfully' });
    } catch (error) {
        console.error('deleteAssignment failed', error);
        return res.status(500).json({ error: 'Failed to delete assignment' });
    }
};

// ---------------------------------------------------------------------------
// Row 8: staff submission list
// ---------------------------------------------------------------------------

export const getAssignmentSubmissions = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) return res.status(401).json({ error: 'Unauthorized' });
        if (!requirePermission(user, 'read', res)) return;

        const { id } = req.params;
        const assignment = await prisma.assignment.findFirst({ where: { id, companyId: user.companyId } });
        if (!assignment) return res.status(404).json({ error: 'Assignment not found' });

        const where: Record<string, any> = { assignmentId: id, companyId: user.companyId };
        if (typeof req.query.status === 'string' && req.query.status) where.status = req.query.status;
        if (typeof req.query.studentId === 'string' && req.query.studentId) where.studentId = req.query.studentId;

        const submissions = await prisma.assignmentSubmission.findMany({
            where,
            include: { student: { select: STUDENT_SUMMARY_SELECT } },
            orderBy: { submittedAt: 'desc' },
        });
        return res.json(submissions);
    } catch (error) {
        console.error('getAssignmentSubmissions failed', error);
        return res.status(500).json({ error: 'Failed to fetch submissions' });
    }
};

// ---------------------------------------------------------------------------
// Rows 9-10: staff grade / return
// ---------------------------------------------------------------------------

export const gradeSubmission = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) return res.status(401).json({ error: 'Unauthorized' });
        if (!requirePermission(user, 'update', res)) return;

        const { id, submissionId } = req.params;
        const submission = await prisma.assignmentSubmission.findFirst({
            where: { id: submissionId, assignmentId: id, companyId: user.companyId },
            include: { assignment: { select: { maxScore: true } } },
        });
        if (!submission) return res.status(404).json({ error: 'Submission not found' });

        const maxScore = submission.assignment?.maxScore ?? 100;
        const score = req.body.score;
        if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > maxScore) {
            return res.status(400).json({ error: `score must be between 0 and ${maxScore}` });
        }

        const feedback = optionalString(req.body.feedback);
        if (feedback && feedback.length > MAX_FEEDBACK_LENGTH) {
            return res.status(400).json({ error: `feedback must be at most ${MAX_FEEDBACK_LENGTH} characters` });
        }

        const updated = await prisma.assignmentSubmission.update({
            where: { id: submissionId },
            data: {
                score,
                status: 'graded',
                gradedAt: new Date(),
                gradedById: user.id,
                ...(req.body.feedback !== undefined ? { feedback: feedback ?? null } : {}),
            },
            include: { student: { select: STUDENT_SUMMARY_SELECT } },
        });
        return res.json(updated);
    } catch (error) {
        console.error('gradeSubmission failed', error);
        return res.status(500).json({ error: 'Failed to grade submission' });
    }
};

export const returnSubmission = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) return res.status(401).json({ error: 'Unauthorized' });
        if (!requirePermission(user, 'update', res)) return;

        const feedback = req.body.feedback;
        if (typeof feedback !== 'string' || !feedback.trim()) {
            return res.status(400).json({ error: 'Feedback is required when returning a submission' });
        }
        if (feedback.length > MAX_FEEDBACK_LENGTH) {
            return res.status(400).json({ error: `feedback must be at most ${MAX_FEEDBACK_LENGTH} characters` });
        }

        const { id, submissionId } = req.params;
        const submission = await prisma.assignmentSubmission.findFirst({
            where: { id: submissionId, assignmentId: id, companyId: user.companyId },
        });
        if (!submission) return res.status(404).json({ error: 'Submission not found' });

        // Last score stays visible until the student resubmits (spec §3.3).
        const updated = await prisma.assignmentSubmission.update({
            where: { id: submissionId },
            data: { status: 'returned', feedback: feedback.trim() },
            include: { student: { select: STUDENT_SUMMARY_SELECT } },
        });
        return res.json(updated);
    } catch (error) {
        console.error('returnSubmission failed', error);
        return res.status(500).json({ error: 'Failed to return submission' });
    }
};

// ---------------------------------------------------------------------------
// Row 6: student submit / resubmit
// ---------------------------------------------------------------------------

export const submitAssignment = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) return res.status(401).json({ error: 'Unauthorized' });

        if (!isStudentUser(user)) {
            return res.status(403).json({ error: 'Only student profiles can submit assignments' });
        }

        const { id } = req.params;
        const assignment = await prisma.assignment.findFirst({ where: { id, companyId: user.companyId } });
        if (!assignment) return res.status(404).json({ error: 'Assignment not found' });

        const student = await resolveStudent(user, res);
        if (!student) return;
        if (!(await ensureEnrolled(student.id, assignment.courseId, user.companyId, res))) return;

        if (!assignment.isActive) return res.status(400).json({ error: 'Assignment is not active' });

        const now = new Date();
        // Late rule (spec §3.3): flagged at submit time; rejected unless allowLate.
        const isLate = assignment.dueDate !== null && now > assignment.dueDate;
        if (isLate && !assignment.allowLate) return res.status(400).json({ error: 'Assignment is closed' });

        const rawContent = req.body?.content;
        if (rawContent !== undefined && rawContent !== null && typeof rawContent !== 'string') {
            return res.status(400).json({ error: 'content must be a string' });
        }
        const content = typeof rawContent === 'string' ? rawContent : '';
        if (content.length > MAX_CONTENT_LENGTH) {
            return res.status(400).json({ error: `content must be at most ${MAX_CONTENT_LENGTH} characters` });
        }

        const file = req.file;
        let originalName = '';
        let extension = '';
        if (file) {
            originalName = (file.originalname || 'file').split(/[\\/]/).pop() || 'file';
            extension = fileExtension(originalName);
            const allowedMimes = ALLOWED_UPLOAD_MIME_TYPES[extension];
            if (!allowedMimes || !allowedMimes.includes((file.mimetype || '').toLowerCase())) {
                return res.status(400).json({ error: 'Unsupported file type' });
            }
        }

        if (!content.trim() && !file) {
            return res.status(400).json({ error: 'Submission content or file is required' });
        }

        const existing = await prisma.assignmentSubmission.findFirst({
            where: { assignmentId: assignment.id, studentId: student.id, companyId: user.companyId },
        });
        if (existing && existing.status === 'graded') {
            return res.status(409).json({ error: 'Submission already graded. Ask your instructor to return it for revision.' });
        }

        // Store first, then persist the row; a failed row write must not orphan the object.
        let attachmentPath: string | undefined;
        let fileName: string | undefined;
        if (file) {
            const sanitizedName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'file';
            const storageKey = `assignments/${user.companyId}/${assignment.id}/${student.id}_${now.getTime()}_${sanitizedName}`;
            attachmentPath = await StorageService.uploadFile(
                file.buffer,
                storageKey,
                FORCED_CONTENT_TYPES[extension],
                user.companyId
            );
            fileName = originalName;
        }

        try {
            if (existing) {
                // Resubmission updates the single row: attemptCount + 1, status reset,
                // score/feedback/graded* cleared; a returned submission's feedback is
                // visible until this moment (spec §3.3).
                const updated = await prisma.assignmentSubmission.update({
                    where: { id: existing.id },
                    data: {
                        content: content.trim() ? content : null,
                        isLate,
                        status: 'submitted',
                        submittedAt: now,
                        attemptCount: existing.attemptCount + 1,
                        score: null,
                        feedback: null,
                        gradedAt: null,
                        gradedById: null,
                        ...(file ? { attachmentPath, fileName } : {}),
                    },
                });
                // Best-effort cleanup of the replaced object; never fails the request.
                if (file && existing.attachmentPath) {
                    StorageService.deleteFile(existing.attachmentPath, user.companyId)
                        .catch((err: any) => console.error('Old assignment file delete failed', err));
                }
                return res.json(updated);
            }

            const created = await prisma.assignmentSubmission.create({
                data: {
                    companyId: user.companyId,
                    assignmentId: assignment.id,
                    studentId: student.id,
                    content: content.trim() ? content : null,
                    attachmentPath: attachmentPath ?? null,
                    fileName: fileName ?? null,
                    isLate,
                    status: 'submitted',
                    submittedAt: now,
                    attemptCount: 1,
                },
            });
            return res.json(created);
        } catch (dbError) {
            if (attachmentPath) {
                StorageService.deleteFile(attachmentPath, user.companyId)
                    .catch((err: any) => console.error('Orphan assignment file delete failed', err));
            }
            throw dbError;
        }
    } catch (error) {
        console.error('submitAssignment failed', error);
        return res.status(500).json({ error: 'Failed to submit assignment' });
    }
};

// ---------------------------------------------------------------------------
// Row 7: submission file download (staff Assignment/read OR owning student)
// ---------------------------------------------------------------------------

export const downloadSubmissionFile = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) return res.status(401).json({ error: 'Unauthorized' });
        const { submissionId } = req.params;

        let ownStudentId: string | null = null;
        if (isStudentUser(user)) {
            const student = await resolveStudent(user, res);
            if (!student) return;
            ownStudentId = student.id;
        } else if (!requirePermission(user, 'read', res)) {
            return;
        }

        // Company-scoped lookup: cross-tenant ids are 404, never 403 with existence leakage.
        const submission = await prisma.assignmentSubmission.findFirst({
            where: { id: submissionId, companyId: user.companyId },
        });
        if (!submission) return res.status(404).json({ error: 'Submission not found' });

        if (ownStudentId && submission.studentId !== ownStudentId) {
            return res.status(403).json({ error: 'Access denied' });
        }

        if (!submission.attachmentPath) return res.status(404).json({ error: 'File not found' });

        const stream: Readable | null = await StorageService.getFileStream(submission.attachmentPath, user.companyId);
        if (!stream) return res.status(404).json({ error: 'File not found' });

        // Forced content type from the stored extension allowlist - never the uploaded mimetype.
        const extension = fileExtension(submission.fileName) || fileExtension(submission.attachmentPath);
        res.setHeader('Content-Type', FORCED_CONTENT_TYPES[extension] || 'application/octet-stream');
        res.setHeader('Content-Disposition', buildContentDisposition(submission.fileName || `submission-${submission.id}`));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');

        return stream.pipe(res);
    } catch (error) {
        console.error('downloadSubmissionFile failed', error);
        return res.status(500).json({ error: 'Failed to download submission file' });
    }
};
