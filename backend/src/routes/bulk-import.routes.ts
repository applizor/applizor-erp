import express from 'express';
import { authenticate, checkPermission } from '../middleware/auth';
import { upload } from '../middleware/upload';
import {
  importEmployees,
  importAttendance,
  importShiftRoster,
  downloadEmployeeTemplate,
  downloadAttendanceTemplate,
  downloadShiftRosterTemplate,
} from '../controllers/bulk-import.controller';

const router = express.Router();

router.use(authenticate);

// Templates download (D9-9: RBAC import ke same permission se)
router.get('/templates/employees', checkPermission('Employee', 'create'), downloadEmployeeTemplate);
router.get('/templates/attendance', checkPermission('Attendance', 'create'), downloadAttendanceTemplate);
router.get('/templates/shift-roster', checkPermission('ShiftRoster', 'update'), downloadShiftRosterTemplate);

// Bulk imports (D9-9: pehle sirf authenticate tha, ab module permission bhi)
router.post('/employees', checkPermission('Employee', 'create'), upload.single('file'), importEmployees);
router.post('/attendance', checkPermission('Attendance', 'create'), upload.single('file'), importAttendance);
router.post('/shift-roster', checkPermission('ShiftRoster', 'update'), upload.single('file'), importShiftRoster);

export default router;
