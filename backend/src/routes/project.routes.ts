
import { Router } from 'express';
import { authenticate, checkPermission } from '../middleware/auth';
import { requireModule } from '../middleware/enforcePlanLimit';
import { upload, documentUpload } from '../middleware/upload';
import * as projectController from '../controllers/project.controller';
import * as projectStatusController from '../controllers/project-status.controller';
import * as automationController from '../controllers/automation.controller';
import * as sharepointController from '../controllers/sharepoint.controller';
import { projectApiCollectionRouter } from './api-workspace.routes';

const router = Router();

// API Workspace project-scoped routes (staff + client portal dual actor).
// Ye staff-only `authenticate` se PEHLE register hote hain taaki portal JWT bhi
// accept ho sake; sub-router khud auth + Project permission lagata hai.
router.use(projectApiCollectionRouter);

// Apply auth middleware to all routes
router.use(authenticate);
router.use(requireModule('projects'));

// List & Create
router.get('/', checkPermission('Project', 'read'), projectController.getProjects);
router.get('/export', checkPermission('Project', 'read'), projectController.exportProjectsCsv);
router.post('/', checkPermission('Project', 'create'), projectController.createProject);

// Single Project Operations
router.get('/:id', checkPermission('Project', 'read'), projectController.getProjectById);
router.get('/:id/activity', checkPermission('Project', 'read'), projectController.getProjectActivity);
router.get('/:id/workload', checkPermission('Project', 'read'), projectController.getProjectWorkload);
router.put('/:id', checkPermission('Project', 'update'), projectController.updateProject);
router.patch('/:id/archive', checkPermission('Project', 'update'), projectController.archiveProject);
router.delete('/:id', checkPermission('Project', 'delete'), projectController.deleteProject);
router.get('/:id/sow', checkPermission('Project', 'read'), projectController.generateSOW);

// Custom workflow statuses (per project)
router.get('/:id/statuses', checkPermission('Project', 'read'), projectStatusController.getProjectStatuses);
router.post('/:id/statuses', checkPermission('Project', 'update'), projectStatusController.createProjectStatus);
router.put('/:id/statuses/reorder', checkPermission('Project', 'update'), projectStatusController.reorderProjectStatuses);
router.put('/statuses/:statusId', checkPermission('Project', 'update'), projectStatusController.updateProjectStatus);
router.delete('/statuses/:statusId', checkPermission('Project', 'update'), projectStatusController.deleteProjectStatus);

// Calendar (Microsoft 365 Outlook sync)
router.post('/:id/calendar/sync', checkPermission('Project', 'update'), projectController.syncProjectCalendarEvents);
// Calendar feed (iCal subscribe)
router.get('/:id/calendar.ics', checkPermission('Project', 'read'), projectController.getProjectCalendarFeed);

// Members
router.post('/:id/members', checkPermission('Project', 'update'), projectController.addProjectMember);
router.put('/:id/members/:memberId', checkPermission('Project', 'update'), projectController.updateProjectMember);
router.delete('/:id/members/:memberId', checkPermission('Project', 'update'), projectController.removeProjectMember);

// Client Team Members (portal identities)
router.get('/:id/client-members', checkPermission('Project', 'read'), projectController.getProjectClientMembers);
router.post('/:id/client-members', checkPermission('Project', 'update'), projectController.addProjectClientMember);
router.put('/:id/client-members/:memberId', checkPermission('Project', 'update'), projectController.updateProjectClientMember);
router.delete('/:id/client-members/:memberId', checkPermission('Project', 'update'), projectController.removeProjectClientMember);

// Milestones
router.post('/:id/milestones', checkPermission('Project', 'update'), projectController.createMilestone);
router.post('/:id/milestones/:milestoneId/bill', checkPermission('Project', 'update'), projectController.billMilestone);

// Notes (Wiki)
router.get('/:id/notes', checkPermission('Project', 'read'), projectController.getProjectNotes);
router.post('/:id/notes', checkPermission('Project', 'update'), projectController.createProjectNote);
router.put('/notes/:noteId', checkPermission('Project', 'update'), projectController.updateProjectNote);
router.delete('/notes/:noteId', checkPermission('Project', 'update'), projectController.deleteProjectNote);

// Documents (Files)
router.get('/:id/documents', checkPermission('Project', 'read'), projectController.getProjectDocuments);
router.get('/:id/documents/:docId/download', checkPermission('Project', 'read'), projectController.downloadProjectDocument);
router.post('/:id/documents', checkPermission('Project', 'update'), upload.single('file'), projectController.uploadProjectDocument);
router.post('/:id/documents/create', checkPermission('Project', 'update'), projectController.createProjectDocument);
router.delete('/documents/:docId', checkPermission('Project', 'update'), projectController.deleteProjectDocument);

// SharePoint Folder Sync (strictly locked to configured folder per project)
router.get('/:id/sharepoint/config', checkPermission('Project', 'read'), sharepointController.getProjectSharePointConfig);
router.put('/:id/sharepoint/config', checkPermission('Project', 'update'), sharepointController.saveProjectSharePointConfig);
router.delete('/:id/sharepoint/config', checkPermission('Project', 'update'), sharepointController.unlinkProjectSharePointConfig);
router.get('/:id/sharepoint/items', checkPermission('Project', 'read'), sharepointController.listProjectSharePointItems);
router.post('/:id/sharepoint/sync', checkPermission('Project', 'update'), sharepointController.syncProjectSharePointDelta);
router.post('/:id/sharepoint/folders', checkPermission('Project', 'update'), sharepointController.createProjectSharePointFolder);
router.post('/:id/sharepoint/files', checkPermission('Project', 'update'), sharepointController.createProjectSharePointFile);
router.post('/:id/sharepoint/upload', checkPermission('Project', 'update'), documentUpload.single('file'), sharepointController.uploadProjectSharePointFile);
router.get('/:id/sharepoint/items/:itemId/content', checkPermission('Project', 'read'), sharepointController.downloadProjectSharePointItem);
router.post('/:id/sharepoint/items/:itemId/preview', checkPermission('Project', 'read'), sharepointController.getProjectSharePointItemPreview);
router.get('/:id/sharepoint/items/:itemId/preview-pdf', checkPermission('Project', 'read'), sharepointController.streamProjectSharePointItemPdf);
router.delete('/:id/sharepoint/items/:itemId', checkPermission('Project', 'update'), sharepointController.deleteProjectSharePointItem);

// Sprints
router.get('/:id/sprints', checkPermission('Project', 'read'), projectController.getSprints);
router.get('/:id/sprints/:sprintId/metrics', checkPermission('Project', 'read'), projectController.getSprintMetrics);
router.post('/:id/sprints', checkPermission('Project', 'update'), projectController.createSprint);
router.put('/sprints/:sprintId', checkPermission('Project', 'update'), projectController.updateSprint);
router.delete('/sprints/:sprintId', checkPermission('Project', 'update'), projectController.deleteSprint);

// Epics
router.get('/:id/epics', checkPermission('Project', 'read'), projectController.getEpics);
router.post('/:id/epics', checkPermission('Project', 'update'), projectController.createEpic);
router.put('/epics/:epicId', checkPermission('Project', 'update'), projectController.updateEpic);
router.delete('/epics/:epicId', checkPermission('Project', 'update'), projectController.deleteEpic);

// Automation
router.get('/:projectId/automation', checkPermission('Project', 'read'), automationController.getRules);
router.post('/:projectId/automation', checkPermission('Project', 'update'), automationController.createRule);
router.put('/automation/:ruleId', checkPermission('Project', 'update'), automationController.updateRule);
router.delete('/automation/:ruleId', checkPermission('Project', 'update'), automationController.deleteRule);
router.get('/automation/:ruleId/logs', checkPermission('Project', 'read'), automationController.getRuleLogs);

// Tasks (handled via Task controller usually but can be here too)

export default router;
