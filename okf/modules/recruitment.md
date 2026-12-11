---
type: Module
title: Recruitment (ATS)
description: Job openings with public careers apply, candidate pipeline + kanban, interviews & scorecards, offer letters via templates, onboarding BGV/checklist backend, resume parse/match mocks.
tags: [recruitment, ats, candidates, interviews, offers, kanban]
timestamp: 2026-12-11T00:00:00Z
---

# Recruitment

## Purpose

Hiring pipeline: jobs → candidates (public careers apply samet) → screening/interview rounds with
scorecards → offer letter → hired. Kanban par drag karke "Hired" karne se asal Employee record
auto-create hota hai.

## Frontend

`recruitment/*` tabs layout (Jobs/Candidates/Interviews/Board/Templates): jobs CRUD (dept/position selects, isPublic toggle), candidates list+filters (CandidateModal, ScheduleInterviewModal, AI-parse button), candidate detail (interviews/feedback modal, Offer section create/accept/reject/send, **Onboard Employee modal**), interviews list (cancel/reschedule), scorecard page (`ratings.*` form), board kanban (drag → stage PUT, offer PDF blob download), templates (EmailTemplate CRUD). Public page `/careers/[companyId]` (raw axios public APIs — resume upload FE me hai hi nahi, form sirf text fields bhejta hai).

Libs: `lib/api/recruitment.ts` (jobOpenings/candidates/interviews/offers). Components: `hrms/recruitment/` aur `recruitment/` dono me ScheduleInterviewModal duplicates hain ⚠️.

## Backend

Mount `/api/recruitment`, saari routes `authenticate` (2 public exceptions neeche). Controllers andar `PermissionService` checks karte hain (`Recruitment/*`, kanban par `RecruitmentBoard/*`).

| Controller | Handlers |
|------------|----------|
| job-opening.controller | CRUD (create par Recruitment/create; isPublic ho to publicId slug+4digit generate); `getPublicJobOpenings` **unauthenticated** (status open + isPublic; company name/logo ke saath) |
| candidate.controller | create (dup email+job check; status applied/stage Applied), `createPublicCandidate` (companyId body se, bina auth — dup check bhi), list (jobOpeningId/status/email filters), get (job+interviews+offerLetter), update/status-update, delete, `parseCandidateResume` (mock ⚠️), `getSmartMatchScore` (mock-ish ⚠️) |
| kanban.controller | `getKanbanBoard` (RecruitmentBoard/read; status groups Applied/Screening/Interview/Offer/Hired/Rejected — Interview stage-text se bhi match hota hai), `updateCandidateStage` (drag: stage set; **Hired par Employee auto-create** EMP-NNNN, dept/position name-match, Employee.candidateId set, socket `recruitment:candidate-moved` company room) |
| interview.controller | schedule (candidate company verify; status interview + stage `Round N (type)`; invite email dynamic import se), reschedule (company check nahi ⚠️), list/get (getPrice: scorecard frontend shape `ratings{technical,communication,problem_solving,culture}` me remap; company check nahi ⚠️), feedback (tx: interview+scorecard upsert), saveScorecard (interview completed, rating = mean 4), getScorecard (company check nahi ⚠️), cancel (soft status cancelled) |
| offer.controller | create (one-per-candidate, status pending, candidate offer/Offer Generated), get by candidate, status update (accepted → candidate hired/Hired ⚠️ Employee **nahi** banta; rejected → rejected), download PDF (templateId → latest active DocumentTemplate type 'Offer Letter' → hardcoded fallback HTML; `useLetterhead:true` forced; company filter ke bina candidateId se fetch ⚠️) |
| email-template.controller | EmailTemplate CRUD + `sendMockEmail` (⚠️ sirf log karta hai, kuch bhejta nahi; jobTitle hardcoded 'Software Engineer') |
| recruitment.service | `parseResume` **mock** (hardcoded skills, confidence 0.95, tags ai-parsed/top-tech); `getMatchScore` = candidate skills substring job requirements me % match |

Public routes: `GET /api/recruitment/public/jobs/:companyId`, `POST /api/recruitment/public/candidates` — dono bina auth. Templates+email-send bhi isi mount par hain (POST `/email/send` = mock).

## Prisma Models

`JobOpening` (companyId, department/position **plain strings** FK nahi, isPublic/publicId unique) · `Candidate` (email required par unique nahi, status lowercase `applied`…, currentStage free text, resumePath, parsedData Json, tags, rating) · `Interview` (round, type, interviewer plain string, status scheduled) · `InterviewScorecard` (1-1 interview unique; technical/communication/problemSolving/cultureFit ints) · `OfferLetter` (1-1 candidate unique, salary, templateId plain → DocumentTemplate) · `BackgroundVerification` (1-1, status pending/in_progress/passed/failed — onboarding API hrms me hai) · `OnboardingChecklist` (1-1, items Json required)

## Key Flows

1. **Public apply**: careers page → `GET public/jobs/:companyId` (sirf open+public) → form `POST public/candidates {companyId, jobOpeningId, …}` — resume file FE bhejta hi nahi (backend resumePath accept karta hai par khaali rehta hai); duplicate email+job reject; Candidate `applied/Applied`.
2. **Screening→Interview**: status/stage edits ya kanban drag. Schedule interview → candidate `interview` + stage `Round N (type)`, invite email (careers department). Feedback/scorecard se interview completed + mean rating candidate par.
3. **Offer**: create (candidate `offer/Offer Generated`) → PDF download (template ya fallback, letterhead forced) → accept (`hired/Hired`) ya reject. ⚠️ Accept par Employee **nahi** banta.
4. **Hire→Employee (asal)**: kanban drag ko **Hired** column me drop karne par hi Employee auto-create hota hai (department/position naam se match, na mile to bina link), ya candidate detail page ke Onboard modal se manually create (candidateId link, leave balances seed, candidate hired). Do raste, do alag side-effects — onboarding BGV/checklist inme se kisi se bhi nahi banta.

## Gotchas

- **Do "hired" outcomes**: offer accept = sirf status hired (koi Employee nahi); kanban Hired = Employee auto-create. Process define karte waqt ye yaad rakho.
- Kanban drag non-Hired stages par status `'active'` set karta hai — board use group nahi karta (stage text se match hota hai), drift possible hai.
- Resume parsing + match score + mock email teeno **placeholders/mocks** hain — production decision in par mat rakho.
- Company checks inconsistent: reschedule/getInterview/getScorecard/downloadOfferLetter bina company filter ke id/candidateId se fetch karte hain; candidate.controller apna PrismaClient use karta hai (extension bypass — public create sirf body companyId par bharosa karta hai).
- Duplicate modals: ScheduleInterviewModal components/hrms/recruitment aur components/recruitment dono me.
- Interviewer plain string hai (User FK nahi) — interviewer assignments DB me enforce nahi hote.

## Related

- [hrms.md](./hrms.md) (onboarding BGV/checklist API, Employee create side-effects) · [documents.md](./documents.md) (offer PDF template, letterhead) · [portal-public.md](./portal-public.md) (careers page)
- Test cases: TC-REC-* in `../test-cases.md`
