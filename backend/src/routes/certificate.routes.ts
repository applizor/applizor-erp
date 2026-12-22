import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { enforcePlanLimit } from '../middleware/enforcePlanLimit';
import {
    // Templates
    listCertificateTemplates,
    getCertificateTemplate,
    createCertificateTemplate,
    updateCertificateTemplate,
    deleteCertificateTemplate,
    // Certificates
    listCertificates,
    getCertificate,
    createCertificate,
    updateCertificate,
    deleteCertificate,
    revokeCertificate,
    issueCertificate,
    generateCertificatePDF,
    downloadCertificatePDF,
    sendCertificateEmail,
} from '../controllers/certificate.controller';
import {
    bulkGenerateCertificatePdf,
    bulkSendCertificateEmail,
} from '../controllers/certificate-bulk.controller';

const router = Router();

// All routes require authentication
router.use(authenticate);

// ─── Certificate Templates ─────────────────────────────────────────────────
router.get('/templates', listCertificateTemplates);
router.post('/templates', createCertificateTemplate);
router.get('/templates/:id', getCertificateTemplate);
router.put('/templates/:id', updateCertificateTemplate);
router.delete('/templates/:id', deleteCertificateTemplate);

// ─── Bulk actions (cap 25) ─────────────────────────────────────────────────
// `/:id/generate-pdf` / `/:id/send-email` se PEHLE register karna zaroori hai:
// warna POST /bulk/generate-pdf `/:id/generate-pdf` se id='bulk' match kar leta.
router.post('/bulk/generate-pdf', enforcePlanLimit('maxStorageGb'), bulkGenerateCertificatePdf);
router.post('/bulk/send-email', enforcePlanLimit('maxStorageGb'), bulkSendCertificateEmail);

// ─── Certificates ──────────────────────────────────────────────────────────
router.get('/', listCertificates);
router.post('/', createCertificate);
router.get('/:id', getCertificate);
router.put('/:id', updateCertificate);
router.delete('/:id', deleteCertificate);

// ─── Actions ──────────────────────────────────────────────────────────────
router.post('/:id/issue', issueCertificate);
router.post('/:id/revoke', revokeCertificate);
router.post('/:id/generate-pdf', generateCertificatePDF);
router.get('/:id/download', downloadCertificatePDF);
router.post('/:id/send-email', sendCertificateEmail);

export default router;
