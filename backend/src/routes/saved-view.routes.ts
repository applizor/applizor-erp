import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import * as savedViewController from '../controllers/saved-view.controller';

const router = Router();

router.use(authenticate);

router.get('/', savedViewController.getSavedViews);
router.post('/', savedViewController.createSavedView);
router.put('/:id', savedViewController.updateSavedView);
router.delete('/:id', savedViewController.deleteSavedView);

export default router;
