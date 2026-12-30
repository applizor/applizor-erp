import express from 'express';
import { authenticate, checkPermission } from '../middleware/auth';
import {
    getTaxRates,
    createTaxRate,
    updateTaxRate,
    deleteTaxRate,
    getUnitTypes,
    createUnitType,
    updateUnitType,
    deleteUnitType,
    getEmailConfig,
    saveEmailConfig,
    testEmailConfig,
    getEmailLogs,
    retryEmail,
    getPaymentConfig,
    savePaymentConfig,
    getStorageConfig,
    saveStorageConfig,
    testStorageConfig,
    getPlanFeatures,
    getIntegrations,
    getMicrosoftGraphConnectUrl,
    getMicrosoftAdminConsentUrl,
    handleMicrosoftGraphCallback,
    disconnectMicrosoftGraph,
    saveMicrosoftAppOnlySettings,
    testMicrosoftAppOnlyConnection,
    getSlackConnectUrl,
    handleSlackCallback,
    disconnectSlack,
    getSlackConfig,
    saveSlackConfig
} from '../controllers/settings.controller';
import * as sharepointController from '../controllers/sharepoint.controller';
import {
    getMyNotificationPreferences,
    updateMyNotificationPreferences,
} from '../controllers/notification-preference.controller';
import {
    listEmailTemplates,
    getEmailTemplateTypes,
    getEmailTemplateById,
    createEmailTemplate,
    updateEmailTemplate,
    deleteEmailTemplate,
    previewEmailTemplate,
    installEmailTemplatePresets,
} from '../controllers/email-template.controller';
import { requireFeature } from '../middleware/enforcePlanLimit';

const router = express.Router();

// Public: Microsoft redirects the browser here (no bearer token). The signed
// OAuth state ties the callback to the right company.
router.get('/integrations/microsoft/callback', handleMicrosoftGraphCallback);

// Public: Slack redirects the browser here (no bearer token). Same signed state pattern.
router.get('/integrations/slack/callback', handleSlackCallback);

router.use(authenticate);

// Notification Preferences (self-service; koi module permission nahi chahiye)
router.get('/notifications', getMyNotificationPreferences);
router.put('/notifications', updateMyNotificationPreferences);

// Tax Rates
// Read guard nahi: invoice/quotation forms bhi inhe call karte hain (non-admin sales roles ko Company.read ke bina dropdowns khaali milte).
router.get('/taxes', getTaxRates);
router.post('/taxes', checkPermission('Company', 'update'), createTaxRate);
router.put('/taxes/:id', checkPermission('Company', 'update'), updateTaxRate);
router.delete('/taxes/:id', checkPermission('Company', 'update'), deleteTaxRate);

// Unit Types
// Read guard nahi: invoice/quotation forms bhi inhe call karte hain (upar wahi reason).
router.get('/units', getUnitTypes);
router.post('/units', checkPermission('Company', 'update'), createUnitType);
router.put('/units/:id', checkPermission('Company', 'update'), updateUnitType);
router.delete('/units/:id', checkPermission('Company', 'update'), deleteUnitType);

// Email Configuration
router.get('/email', checkPermission('Company', 'read'), getEmailConfig);
router.post('/email', checkPermission('Company', 'update'), saveEmailConfig);
router.post('/email/test', checkPermission('Company', 'update'), testEmailConfig);

// Email Audit Logs
router.get('/email/logs', checkPermission('Company', 'read'), getEmailLogs);
router.post('/email/logs/:id/retry', checkPermission('Company', 'update'), retryEmail);

// Email Templates (company configuration; D11)
// `/types` and `/preview` must be registered before `/:id` (route shadowing).
router.get('/email-templates', checkPermission('Company', 'read'), listEmailTemplates);
router.get('/email-templates/types', checkPermission('Company', 'read'), getEmailTemplateTypes);
router.post('/email-templates/preview', checkPermission('Company', 'read'), previewEmailTemplate);
router.post('/email-templates/install-presets', checkPermission('Company', 'update'), installEmailTemplatePresets);
router.get('/email-templates/:id', checkPermission('Company', 'read'), getEmailTemplateById);
router.post('/email-templates', checkPermission('Company', 'update'), createEmailTemplate);
router.put('/email-templates/:id', checkPermission('Company', 'update'), updateEmailTemplate);
router.delete('/email-templates/:id', checkPermission('Company', 'update'), deleteEmailTemplate);

// Payment Configuration (gated by whiteLabel feature)
router.get('/payments', requireFeature('whiteLabel'), checkPermission('Company', 'read'), getPaymentConfig);
router.post('/payments', requireFeature('whiteLabel'), checkPermission('Company', 'update'), savePaymentConfig);

// Plan Features (for frontend to know what's enabled)
router.get('/plan-features', checkPermission('Company', 'read'), getPlanFeatures);

// Storage Configuration
router.get('/storage', checkPermission('Company', 'read'), getStorageConfig);
router.post('/storage', checkPermission('Company', 'update'), saveStorageConfig);
router.post('/storage/test', checkPermission('Company', 'update'), testStorageConfig);

// Integrations (Microsoft 365 Graph connect/disconnect, status)
router.get('/integrations', checkPermission('Company', 'read'), getIntegrations);
router.get('/integrations/microsoft/connect', checkPermission('Company', 'update'), getMicrosoftGraphConnectUrl);
router.get('/integrations/microsoft/admin-consent', checkPermission('Company', 'update'), getMicrosoftAdminConsentUrl);
router.delete('/integrations/microsoft', checkPermission('Company', 'update'), disconnectMicrosoftGraph);
router.put('/integrations/microsoft/app-only', checkPermission('Company', 'update'), saveMicrosoftAppOnlySettings);
router.post('/integrations/microsoft/app-only/test', checkPermission('Company', 'update'), testMicrosoftAppOnlyConnection);

// Slack OAuth install (tenant app from ssoConfig.slack or env)
router.get('/integrations/slack/connect', checkPermission('Company', 'update'), getSlackConnectUrl);
router.delete('/integrations/slack', checkPermission('Company', 'update'), disconnectSlack);

// Slack app credentials (client id/secret, signing secret) from ssoConfig.slack
router.get('/integrations/slack/config', checkPermission('Company', 'read'), getSlackConfig);
router.post('/integrations/slack/config', checkPermission('Company', 'update'), saveSlackConfig);

// Microsoft 365 SharePoint / Teams discovery (allowed for Company managers or Project managers)
const requireDiscoveryAccess = (req: any, res: any, next: any) => {
    const roles = req.user?.roles || [];
    const allowed = roles.some(
        (ur: any) =>
            ur.role?.name === 'Admin' ||
            ur.role?.isSystem ||
            ur.role?.permissions?.some(
                (p: any) =>
                    (p.module === 'Company' && p.updateLevel !== 'none') ||
                    (p.module === 'Project' && (p.updateLevel !== 'none' || p.readLevel !== 'none'))
            )
    );
    if (!allowed) return res.status(403).json({ error: 'Insufficient permissions for Microsoft 365 discovery' });
    return next();
};

router.get('/integrations/microsoft/sharepoint/sites', requireDiscoveryAccess, sharepointController.listSites);
router.get('/integrations/microsoft/sharepoint/sites/:siteId/drives', requireDiscoveryAccess, sharepointController.listSiteDrives);
router.get('/integrations/microsoft/sharepoint/drives/:driveId/browse', requireDiscoveryAccess, sharepointController.browseFolders);
router.get('/integrations/microsoft/teams', requireDiscoveryAccess, sharepointController.listTeams);

export default router;
