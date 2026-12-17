import { Router } from 'express';
import { authenticate, checkPermission } from '../middleware/auth';
import * as customFieldController from '../controllers/custom-field.controller';

const router = Router();

router.use(authenticate);

// Definitions company-scoped: read = Company.read, writes = Company.update.
router.get('/', checkPermission('Company', 'read'), customFieldController.getCustomFields);
router.post('/', checkPermission('Company', 'update'), customFieldController.createCustomField);
router.put('/:id', checkPermission('Company', 'update'), customFieldController.updateCustomField);
router.delete('/:id', checkPermission('Company', 'update'), customFieldController.deleteCustomField);

export default router;
