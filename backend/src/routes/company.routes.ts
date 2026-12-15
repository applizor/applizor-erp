import { Router } from 'express';
import { getCompany, updateCompany, uploadLetterhead, updateSignature, updateLogo, updateLetterheadAsset } from '../controllers/company.controller';
import { importDirectoryUsersFromGraph, previewDirectoryUsers } from '../controllers/directory.controller';
import { uploadLogo as uploadLogoUtils, uploadSignature, uploadLetterheadAsset } from '../utils/upload';
import { authenticate, checkPermission } from '../middleware/auth';

const router = Router();

// GET read guard jaanbujh kar nahi hai: CurrencyContext/logo/letterhead har authenticated user ke liye ise call karte hain
// (guard lagne se non-admin roles ko poora app USD/fallback dikhta tha). Writes Company/update se guarded hain.
router.get('/', authenticate, getCompany);
router.put('/', authenticate, checkPermission('Company', 'update'), updateCompany);
router.post('/letterhead', authenticate, checkPermission('Company', 'update'), uploadLetterhead);
router.put('/logo', authenticate, checkPermission('Company', 'update'), uploadLogoUtils.single('logo'), updateLogo);
router.put('/signature', authenticate, checkPermission('Company', 'update'), uploadSignature.single('signature'), updateSignature);
router.put('/letterhead-asset', authenticate, checkPermission('Company', 'update'), uploadLetterheadAsset.single('letterhead'), updateLetterheadAsset);
router.put('/continuation-sheet-asset', authenticate, checkPermission('Company', 'update'), uploadLetterheadAsset.single('continuationSheet'), updateLetterheadAsset);
router.put('/company/profile', authenticate, checkPermission('Company', 'update'), updateCompany); // Allow updating profile directly
router.get('/directory/preview', authenticate, checkPermission('Company', 'update'), previewDirectoryUsers);
router.post('/directory/import', authenticate, checkPermission('Company', 'update'), importDirectoryUsersFromGraph);

export default router;
