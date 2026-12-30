import { Router } from 'express';
import {
    getPublicProjectPreview,
    getPublicTaskPreview,
} from '../controllers/public-link-preview.controller';

const router = Router();

router.get('/task', getPublicTaskPreview);
router.get('/project', getPublicProjectPreview);

export default router;
