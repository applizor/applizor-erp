import express from 'express';
import * as jobOpeningController from '../controllers/job-opening.controller';
import * as candidateController from '../controllers/candidate.controller';
import * as interviewController from '../controllers/interview.controller';
import * as offerController from '../controllers/offer.controller';
import * as funnelController from '../controllers/funnel.controller';
import * as referralController from '../controllers/referral.controller';
import { authenticate } from '../middleware/auth';
import { publicCandidateLimiter } from '../middleware/rateLimiter';

const router = express.Router();

// Job Opening Routes
router.post('/jobs', authenticate, jobOpeningController.createJobOpening);
router.get('/jobs', authenticate, jobOpeningController.getJobOpenings);
router.get('/jobs/:id', authenticate, jobOpeningController.getJobOpeningById);
router.put('/jobs/:id', authenticate, jobOpeningController.updateJobOpening);
router.delete('/jobs/:id', authenticate, jobOpeningController.deleteJobOpening);
router.get('/public/jobs/:companyId', jobOpeningController.getPublicJobOpenings);

// Kanban Routes
import * as kanbanController from '../controllers/kanban.controller';
router.get('/kanban', authenticate, kanbanController.getKanbanBoard);
router.put('/candidates/:candidateId/stage', authenticate, kanbanController.updateCandidateStage);

// Funnel Report Route (D12-F1) — before the candidate /:id routes.
router.get('/funnel', authenticate, funnelController.getFunnelReport);

// Referral Routes (D12-R1)
router.post('/candidates/:candidateId/referral', authenticate, referralController.createReferral);
router.get('/referrals', authenticate, referralController.getReferrals);
router.put('/referrals/:id', authenticate, referralController.updateReferral);
router.delete('/referrals/:id', authenticate, referralController.deleteReferral);

// Candidate Routes
router.get('/public/captcha', publicCandidateLimiter, candidateController.getPublicCaptcha);
router.post('/candidates', authenticate, candidateController.createCandidate);
router.post('/public/candidates', publicCandidateLimiter, candidateController.createPublicCandidate);
router.get('/candidates', authenticate, candidateController.getCandidates);
router.get('/candidates/:id', authenticate, candidateController.getCandidateById);
router.put('/candidates/:id', authenticate, candidateController.updateCandidate);
router.put('/candidates/:id/status', authenticate, candidateController.updateCandidateStatus);
router.delete('/candidates/:id', authenticate, candidateController.deleteCandidate);
router.post('/candidates/:id/parse', authenticate, candidateController.parseCandidateResume);
router.get('/candidates/:id/match', authenticate, candidateController.getSmartMatchScore);

// Interview Routes
router.post('/interviews', authenticate, interviewController.scheduleInterview);
router.put('/interviews/:id/reschedule', authenticate, interviewController.rescheduleInterview);
router.get('/interviews', authenticate, interviewController.getAllInterviews); // Generic endpoint
router.get('/interviews/:id', authenticate, interviewController.getInterviewById); // Single interview
router.get('/candidates/:candidateId/interviews', authenticate, interviewController.getCandidateInterviews);
router.put('/interviews/:id/feedback', authenticate, interviewController.updateFeedback);
router.post('/interviews/:id/scorecard', authenticate, interviewController.saveScorecard); // Frontend specific
router.get('/interviews/:id/scorecard', authenticate, interviewController.getScorecard);
router.delete('/interviews/:id', authenticate, interviewController.cancelInterview);

// Offer Letter Routes
router.post('/offers', authenticate, offerController.createOffer);
router.get('/candidates/:candidateId/offer', authenticate, offerController.getOffer);
router.get('/candidates/:candidateId/offer/download', authenticate, offerController.downloadOfferLetter);
router.put('/offers/:id/status', authenticate, offerController.updateOfferStatus);

export default router;
