import { Router } from 'express';
import { authenticate, checkPermission } from '../middleware/auth';
import {
  triggerGoogleLogin,
  handleGoogleCallback,
  saveSamlConfig,
  getSamlConfig,
  triggerSamlLogin,
  handleSamlCallback,
  startMicrosoftLogin,
  handleMicrosoftCallback,
  getMicrosoftSsoConfig,
  saveMicrosoftSsoConfig
} from '../controllers/sso.controller';

const router = Router();

// Google OAuth SSO
router.get('/google', triggerGoogleLogin);
router.get('/google/callback', handleGoogleCallback);

// SAML SSO Configuration (Enterprise Settings)
router.post('/saml/config', authenticate, checkPermission('Company', 'update'), saveSamlConfig);
router.get('/saml/config', authenticate, checkPermission('Company', 'read'), getSamlConfig);

// SAML SSO Login Lifecycle
router.get('/saml/login', triggerSamlLogin);
router.post('/saml/callback', handleSamlCallback);

// Microsoft OAuth SSO (login public, config authenticated)
router.get('/microsoft', startMicrosoftLogin);
router.get('/microsoft/callback', handleMicrosoftCallback);
router.get('/microsoft/config', authenticate, checkPermission('Company', 'read'), getMicrosoftSsoConfig);
router.post('/microsoft/config', authenticate, checkPermission('Company', 'update'), saveMicrosoftSsoConfig);

export default router;
