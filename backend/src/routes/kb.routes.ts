import express from 'express';
import { authenticate } from '../middleware/auth';
import { publicHelpCenterLimiter } from '../middleware/rateLimiter';
import * as kbController from '../controllers/kb.controller';

const router = express.Router();

// Public help center (D6-B10) - koi auth nahi, IP rate limit 60 req/min.
// `router.use(authenticate)` se PEHLE declare hona zaroori hai.
router.get('/public/:companyId/categories', publicHelpCenterLimiter, kbController.getPublicKbCategories);
router.get('/public/:companyId/articles', publicHelpCenterLimiter, kbController.getPublicKbArticles);
router.get('/public/:companyId/articles/:slug', publicHelpCenterLimiter, kbController.getPublicKbArticleBySlug);

// Staff routes (D6-B9).
router.use(authenticate);

// Categories
router.get('/categories', kbController.getKbCategories);
router.post('/categories', kbController.createKbCategory);
router.put('/categories/:id', kbController.updateKbCategory);
router.delete('/categories/:id', kbController.deleteKbCategory);

// Articles
router.get('/articles', kbController.getKbArticles);
router.post('/articles', kbController.createKbArticle);
router.get('/articles/:id', kbController.getKbArticleById);
router.put('/articles/:id', kbController.updateKbArticle);
router.delete('/articles/:id', kbController.deleteKbArticle);

export default router;
