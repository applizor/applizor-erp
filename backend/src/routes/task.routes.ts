import { Router } from 'express';
import { authenticate, checkPermission } from '../middleware/auth';
import { upload } from '../middleware/upload';
import * as taskController from '../controllers/task.controller';

const router = Router();

router.use(authenticate);

// List & Create
router.get('/', checkPermission('ProjectTask', 'read'), taskController.getTasks);
router.get('/counts', checkPermission('ProjectTask', 'read'), taskController.getTaskCounts);
router.get('/export', checkPermission('ProjectTask', 'read'), taskController.exportTasksCsv);
router.post('/import', checkPermission('ProjectTask', 'create'), upload.single('file'), taskController.importTasksCsv);
router.get('/analysis/me', taskController.getMyTaskAnalysis);
router.get('/user-order', checkPermission('ProjectTask', 'read'), taskController.getTaskUserOrder);
router.put('/user-order', checkPermission('ProjectTask', 'read'), taskController.putTaskUserOrder);
router.put('/bulk-update', checkPermission('ProjectTask', 'update'), taskController.bulkUpdateTasks);
router.post('/', checkPermission('ProjectTask', 'create'), upload.array('files'), taskController.createTask); // Support multiple files

// Details, Update, Delete
router.get('/:id', checkPermission('ProjectTask', 'read'), taskController.getTaskById);
router.put('/:id', checkPermission('ProjectTask', 'update'), taskController.updateTask);
router.delete('/:id', checkPermission('ProjectTask', 'delete'), taskController.deleteTask);
router.post('/:id/documents', checkPermission('ProjectTask', 'update'), upload.array('files'), taskController.uploadTaskDocument);
router.post('/:id/documents/:docId/replace', checkPermission('ProjectTask', 'update'), upload.single('file'), taskController.replaceTaskDocument);

// Dependencies / links (P3a item 1) — permission/visibility same as task read
router.get('/:id/links', checkPermission('ProjectTask', 'read'), taskController.getTaskLinks);
router.post('/:id/links', checkPermission('ProjectTask', 'update'), taskController.createTaskLink);
router.delete('/links/:linkId', checkPermission('ProjectTask', 'update'), taskController.deleteTaskLink);

// Watchers (P3a item 3) — permission/visibility same as task read
router.post('/:id/watch', checkPermission('ProjectTask', 'read'), taskController.watchTask);
router.delete('/:id/watch', checkPermission('ProjectTask', 'read'), taskController.unwatchTask);

// Checklists (P3 item 27) — ProjectTask update; handler andar task scope bhi check karta hai
router.post('/:id/checklist', checkPermission('ProjectTask', 'update'), taskController.addChecklistItem);
router.put('/:id/checklist/reorder', checkPermission('ProjectTask', 'update'), taskController.reorderChecklistItems);
router.put('/checklist/:itemId', checkPermission('ProjectTask', 'update'), taskController.updateChecklistItem);
router.delete('/checklist/:itemId', checkPermission('ProjectTask', 'update'), taskController.deleteChecklistItem);

// Comments
router.get('/:id/comments', taskController.getComments);
router.post('/:id/comments', taskController.addComment);
router.get('/:id/history', taskController.getTaskHistory);
router.delete('/:id/comments/:commentId', taskController.deleteTaskComment);

export default router;
