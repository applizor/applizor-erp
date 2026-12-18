import { Router } from 'express';
import { register, login, getProfile, forgotPassword, resetPassword, listUsers, updateUser, inviteUser, changePassword } from '../controllers/auth.controller';
import { authenticate, checkPermission } from '../middleware/auth';
import ssoRoutes from './sso.routes';

const router = Router();

router.post('/register', register);
router.post('/login', login);
router.get('/profile', authenticate, getProfile);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);
router.post('/change-password', authenticate, changePassword);

// SSO Authentication endpoints
router.use('/sso', ssoRoutes);

router.get('/', authenticate, listUsers);
router.put('/:id', authenticate, checkPermission('User', 'update'), updateUser);
router.post('/invite', authenticate, inviteUser);

export default router;
