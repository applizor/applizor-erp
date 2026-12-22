import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { upload } from '../middleware/upload';
import {
    getAssignmentsByCourse,
    getAssignment,
    createAssignment,
    updateAssignment,
    deleteAssignment,
    getAssignmentSubmissions,
    gradeSubmission,
    returnSubmission,
    submitAssignment,
    downloadSubmissionFile,
} from '../controllers/assignment.controller';

const router = Router();

router.use(authenticate);

// Route order (spec §3.2): static/multi-segment paths before /:id (defensive).
router.get('/course/:courseId', getAssignmentsByCourse);
router.get('/submissions/:submissionId/file', downloadSubmissionFile);
router.get('/:id/submissions', getAssignmentSubmissions);
router.put('/:id/submissions/:submissionId/grade', gradeSubmission);
router.put('/:id/submissions/:submissionId/return', returnSubmission);
router.post('/:id/submit', upload.single('file'), submitAssignment);
router.get('/:id', getAssignment);
router.post('/', createAssignment);
router.put('/:id', updateAssignment);
router.delete('/:id', deleteAssignment);

export default router;
