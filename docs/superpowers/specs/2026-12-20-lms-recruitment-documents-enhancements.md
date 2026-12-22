# LMS / Recruitment / Documents Enhancements (D12) — Implementation Spec

Date: 2026-12-20
Owner: architect (spec only; no application code in this change)
Status: Contract frozen. Devs must not invent routes, fields, error messages, permission modules, statuses or stage keys beyond this document.
Related: `docs/audit/2026-12-18-improvement-task-list.md` (D12), `okf/modules/lms.md`, `okf/modules/recruitment.md`, `okf/modules/documents.md`, `okf/routing-map.md`, `okf/backend-map.md`, `okf/frontend-map.md`, `.agent/rules/ui-rules.md` (C5/C7 standards), `docs/superpowers/specs/2026-12-19-crm-deals-pipeline.md` (format reference)

---

## 0. Verified current state (read from code, not assumed)

| What | Reality | Evidence |
|---|---|---|
| LMS models | `Student`, `Course`, `CourseEnrollment`, `OnlineClass`, `Lecture`, `LectureProgress`, `Exam`, `ExamQuestion`, `ExamSubmission` exist. **No Assignment / AssignmentSubmission model.** | `backend/prisma/schema.prisma:2957-3139` (LMS block; Student at 2959, ExamSubmission at 3125) |
| LMS routes | `/api/lms/students|courses|enrollments|classes|lectures|exams`, all `authenticate`; no assignment mount. | `backend/src/server.ts:330-335`; `backend/src/routes/exam.routes.ts:16-21`; `backend/src/routes/lecture.routes.ts:15-19` |
| LMS frontend | 6 pages. Course detail has exactly two tabs `'lectures' \| 'exams'`; classroom view type is `'syllabus' \| 'lecture' \| 'exam' \| 'result'`. **Zero "assignment" strings anywhere under `frontend/app/(main)/lms`.** | `frontend/app/(main)/lms/courses/[id]/page.tsx:44,307-330`; `frontend/app/(main)/lms/courses/[id]/classroom/page.tsx:16`; grep `assignment` in `frontend/app/(main)/lms` → 0 |
| LMS student gating | Role-name string match (`role.name.toLowerCase()==='student'`), then Student profile + enrollment checks; staff uses `PermissionService.hasBasicPermission(user,'Exam',...)`. | `backend/src/controllers/exam.controller.ts:18-40,74-89` |
| Exam grading precedent | Strict equality grading, `score% = round(correct/total*100)`, `passed = score >= passingScore`, grade band A+/A/B/C, auto-certificate with `generateCertificateNo` + P2002 retry. | `backend/src/controllers/exam.controller.ts:347-380,385-467` |
| Enrollment progress | Lecture completion recomputes `CourseEnrollment.progress = round(completed/total*100)`; certificate completion rule depends on active lecture counts. | `backend/src/controllers/lecture.controller.ts:237-258`; `backend/src/controllers/exam.controller.ts:385-409` |
| Candidate model | No `source`, `referredBy`, `referral` or any referral field. Fields are firstName/lastName/email/phone/resumePath/status/currentStage/notes/rating/parsedData/tags + timestamps. | `backend/prisma/schema.prisma:2242-2270` |
| Referral elsewhere | The only "referral" in `backend/src` is the payroll bonus type `'referral'`. | `backend/src/services/payroll-adjustment.service.ts:28`; grep `referral` in `backend/src` → nothing recruitment-related |
| Recruitment routes | Jobs, public jobs, kanban, candidates (incl. public apply + captcha), interviews, offers. **No referral, no funnel/report route.** | `backend/src/routes/recruitment.routes.ts:11-53` |
| Public careers form | Sends firstName/lastName/email/phone/notes + honeypot + signed captcha. No resume upload, no referral field. | `frontend/app/careers/[companyId]/page.tsx:88-102`; `backend/src/controllers/candidate.controller.ts:94-103` |
| Funnel source data | Kanban groups candidates into Applied/Screening/Interview/Offer/Hired/Rejected with independent filters (a candidate can double-count across columns). No funnel endpoint exists (`grep funnel` in `backend/src` → 0). | `backend/src/controllers/kanban.controller.ts:39-46` |
| Kanban drag status | Non-Hired drags set `status: 'active'` + `currentStage` text, so status alone is not a reliable stage. | `backend/src/controllers/kanban.controller.ts:64,73-78` |
| Offers | `OfferLetter` (1-1 candidate, status pending/accepted/rejected, salary Decimal). | `backend/prisma/schema.prisma:2322-2338` |
| Certificate actions | **Per-certificate only**: issue/revoke/generate-pdf/download/send-email. No bulk route; `grep bulk` in certificate/document controllers → 0. | `backend/src/routes/certificate.routes.ts:42-47` |
| Certificate PDF core | Inline Gotenberg Chromium render + `StorageService.uploadFile` + old-PDF delete, all inside one 118-line handler; vars built inline; `renderTemplate` HTML-escapes values. | `backend/src/controllers/certificate.controller.ts:105-112,625-742` |
| Certificate number | Atomic `CertificateSequence` upsert + self-heal + gap skip. | `backend/src/controllers/certificate.controller.ts:51-103` |
| Certificate list | Paginated `page/limit`, tenant-scoped, student forced to own, non-`all` scope forced to own employee. | `backend/src/controllers/certificate.controller.ts:249-341` |
| Certificate email | HTML body interpolates recipient name, title, company name **without escaping**; sends via queued `sendEmail` with PDF attachment; sets `emailSentAt` after send. | `backend/src/controllers/certificate.controller.ts:771-829` |
| Document generation | Single-recipient only: `/generate`, `/generate-from-template`, `/preview`, `/publish`; `createDocument` resolves employee by id **without a company filter** and writes `companyId: data.company?.id \|\| undefined`. | `backend/src/routes/document.routes.ts:15-35`; `backend/src/controllers/document.controller.ts:50-91,183-251` |
| Documents frontend | Two tabs `'instant' \| 'templates'`, single employee select, generate-from-template at 341, publish at 370. No bulk action. | `frontend/app/(main)/documents/page.tsx:74,118,341,370` |
| Certificates frontend | Per-row actions generate PDF / download / issue / delete; ad-hoc pagination block. No selection or bulk bar. | `frontend/app/(main)/hrms/certificates/page.tsx:86-136,461` |
| Experience letter | Controller exists and streams one PDF per employee; **zero frontend callers**. | `backend/src/controllers/experience-letter.controller.ts`; grep `experience-letter` in `frontend` → 0 |
| Shared UI primitives | `Pagination`, `EmptyState`, `ErrorState`, `MobileCardList`, `Dialog`, `PageHeader`, `ConfirmDialog`; `ExportButton`/`ImportDialog`; `PermissionGuard`, `AccessDenied`; `usePermission/useToast/useConfirm`. | `frontend/components/ui/*`; `frontend/components/import-export/*`; `frontend/components/{PermissionGuard,AccessDenied}.tsx`; `frontend/hooks/*` |
| C5/C7 adoption in target modules | LMS pages use none of EmptyState/ErrorState/Skeleton/Pagination/MobileCardList. Recruitment uses only two skeletons. Documents hub uses `EmptyState` only. | grep in `frontend/app/(main)/lms`, `/recruitment`, `/documents`, `/hrms/certificates` |
| `utils/report.ts` | **Does not exist**; `frontend/lib/utils/` has only `url.ts` and `clipboard.ts`. | `frontend/lib/utils/` |
| RBAC module list | `SYSTEM_MODULES` has no `Assignment` and no `Referral`; role UI reads it from `GET /roles/permissions`; new modules appear after `POST /roles/sync-permissions`. | `backend/src/controllers/role.controller.ts:7-22,45-97,100-116`; `backend/src/routes/role.routes.ts:17-18` |
| Tenant scoping | Prisma extension auto-injects `companyId` for models that have it and auto-audit-logs mutations; models without `companyId` are not auto-scoped. | `backend/src/prisma/client.ts:8-13,165-199` |
| Timezone / currency | `Company.timezone` (default Asia/Kolkata) and `Company.currency` (default USD) exist. | `backend/prisma/schema.prisma:126,143` |
| Background queue | `QueueService.enqueueOrExecute` + `registerWorker` exists; email dispatch already uses queue `email_dispatch` with inline fallback. | `backend/src/services/queue.service.ts:62-93`; `backend/src/services/email.service.ts:803-816,927-939` |
| Rate limits | `/api/` globally `tenantApiLimiter` (per-user, per-company); public candidate limiter exists. | `backend/src/server.ts:75-77`; `backend/src/middleware/rateLimiter.ts:51-66,89-99` |
| Upload limits | Multer memory storage, 10 MB, no file-type filter (`upload`); document upload 1 file / 10 MB. | `backend/src/middleware/upload.ts:5-19` |
| CSV hardening | `escapeCsvFormula`, `withCsvBom`, `stripCsvBom`, `hasNulByte`; PapaParse is a backend dependency. | `backend/src/utils/csv.ts:12-36`; `backend/package.json:61` |
| Tests / gates | Backend unit `npm test` (Jest, ignores `tests/integration`), integration via `npm run test:integration`, build `npm run build`. Frontend `npm run lint`, `npm run build`. | `backend/package.json:8,17-20`; `backend/jest.config.js:9-16`; `frontend/package.json:10-14` |

---

## 1. Goal, scope decision, non-goals, success criteria

### Goal

Close the four D12 gaps in one change, each independently shippable:

1. **E1 Assignments (LMS)** — the only fully missing student capability: create assignments per course, students submit text/file, staff grade/return, resubmission rules.
2. **E2 Recruitment funnel** — a read-only, tenant-scoped funnel report with conversion rates and offer counts, plus CSV export.
3. **E3 Documents bulk generation** — bulk certificate PDF generation/email and bulk document generation from one template for many employees, with per-item results and partial-failure reporting.
4. **E4 Recruitment referrals** — employee referral tracking on candidates with reward status, list page and candidate surfaces.

### Priority order (all four are in v1 scope; implement in this order)

`E1` → `E2` → `E3` → `E4`. Rationale: E1 is a missing user capability; E2 requires no migration and gives immediate reporting value; E3 is isolated operational leverage; E4 adds a candidate write path and a page, so it lands last.

### Non-goals (explicitly out of scope for v1)

- **E1:** assignments do not change `CourseEnrollment.progress`, exam pass logic, grade bands or auto-certificate issuance; no assignment-based certificate rule; no peer/group assignments; no plagiarism checks; no per-question rubric; no assignment notifications/emails (v1.1); no assignment CSV import/export; no public/portal assignment access.
- **E2:** no stage-history table, no time-in-stage or time-to-hire metrics (would need a `CandidateStageEvent` model; v1.1); no charts library changes; no scheduled report emails.
- **E3:** no ZIP download of generated files; no bulk offer-letter generation (offer PDFs are per-candidate downloads, no storage registry); no bulk experience-letter stream (zero frontend callers and no stored registry); no background job progress UI (requests are synchronous, capped at 25 items); no new queue type.
- **E4:** no public/self-service referral codes on the careers page; no Employee referral-code field; no automatic reward payout (reward status is HR-managed); no referral email/notification; no referral import.
- **Cross-cutting:** no template-system consolidation (the 5 systems in `okf/modules/documents.md` stay as-is); no response-envelope or zod adoption; no `DESIGN.md` creation (none exists in the repo; UI follows `.agent/rules/ui-rules.md`).

### Success criteria

- A student enrolled in a course can submit an assignment (text and/or file), see status/score/feedback, and resubmit only when allowed; another student's submission or file is never readable.
- Staff with `Assignment` permissions can CRUD assignments and grade/return submissions; cross-tenant assignment/submission ids return 404.
- Funnel counts sum to the candidate total (no double counting), rates are never `NaN`, zero data returns a valid zero-state, and CSV carries the same numbers as JSON.
- A bulk request with 25 mixed-valid certificates/employees reports per-item outcomes, never aborts the whole batch on one failure, and never processes another tenant's rows.
- A referral exists at most once per candidate; reward transitions are validated; public apply cannot inject a referral.

---

## 2. Shared conventions (locked)

### 2.1 Permissions and tenancy

- Every new route uses `authenticate`. Permissions are checked with `PermissionService.hasBasicPermission(user, module, action)`; denied responses keep the house format `{ error: 'Access denied: No <action> rights for <Module>' }` (403).
- New permission module: `Assignment` (added to `SYSTEM_MODULES` at `backend/src/controllers/role.controller.ts:7-22`). Referrals and funnel reuse `Recruitment`; bulk reuses `Certificate` / `Document`.
- Every new model carries `companyId` (so the Prisma extension auto-scopes and audit-logs it) except where noted; every handler also filters `companyId: user.companyId` explicitly. Cross-tenant ids return **404**, never 403 with existence leakage.
- Scope-limited roles: certificate bulk actions apply the same scope rule as `listCertificates` (`backend/src/controllers/certificate.controller.ts:265-286`): student → own studentId; non-`all` staff → own employeeId; out-of-scope ids are reported `not_found`.

### 2.2 Response and error conventions

- No response envelope; JSON as today. Lists that paginate return `{ data, total, page, limit, totalPages }` (certificate list shape). Non-paginated lists return arrays.
- Error codes: `400` validation, `401` unauthenticated, `403` permission/ownership, `404` not found/cross-tenant, `409` state conflict/duplicate. Error body `{ error: string }`; optional `details` only for unexpected 500s.
- Bulk endpoints return **HTTP 200** with per-item results whenever the request itself is valid; only request-level failures use 400/403.

### 2.3 File handling

- Multer keeps memory storage, 10 MB. Server-side allowlist applies on top (multer has no fileFilter today, `backend/src/middleware/upload.ts:5-10`).
- Stored keys are company-prefixed for student uploads (`assignments/<companyId>/...`). Staff course-material attachments may reuse the existing authenticated `/api/upload/editor-asset` (note: its GET `/api/upload/editor/*` reader is public by design, `backend/src/routes/upload.routes.ts:9`).
- Download endpoints set an explicit `Content-Type` from the stored extension allowlist (never trust the uploaded mimetype at read time) and `Content-Disposition` via the existing `buildContentDisposition` helper (`backend/src/utils/http.ts`).
- HTML that includes user data is escaped with `escapeHtml` (`backend/src/utils/html.ts`).

### 2.4 Frontend standards (C5/C7)

C5 = shared `EmptyState`/`ErrorState` + Retry. C7 = desktop table (≥ md) + `MobileCardList` (< md) with identical data, actions and permission gates. Every new page/dialog: loading skeleton, empty, error+retry, denied (`AccessDenied` before data renders), `PageHeader`, `ent-*` classes, `Dialog`, `useToast`, `useConfirm` for destructive actions, `PermissionGuard` on actions, no hardcoded theme colors, no horizontal page overflow at 320 px. Existing target pages that lack these states get them only where a task touches the page.

---

## 3. E1 — LMS Assignments

### 3.1 Data model (additive; one migration with E4)

```prisma
model Assignment {
  id             String                 @id @default(uuid())
  companyId      String
  courseId       String
  title          String
  description    String?
  instructions   String?
  attachmentPath String?
  dueDate        DateTime?
  allowLate      Boolean                @default(false)
  maxScore       Float                  @default(100)
  isActive       Boolean                @default(true)
  createdAt      DateTime               @default(now())
  updatedAt      DateTime               @updatedAt
  company        Company                @relation(fields: [companyId], references: [id], onDelete: Cascade)
  course         Course                 @relation(fields: [courseId], references: [id], onDelete: Cascade)
  submissions    AssignmentSubmission[]

  @@index([companyId])
  @@index([courseId])
  @@map("assignments")
}

model AssignmentSubmission {
  id             String     @id @default(uuid())
  companyId      String
  assignmentId   String
  studentId      String
  content        String?
  attachmentPath String?
  fileName       String?
  attemptCount   Int        @default(1)
  isLate         Boolean    @default(false)
  status         String     @default("submitted") // submitted | graded | returned
  score          Float?
  feedback       String?
  gradedAt       DateTime?
  gradedById     String?
  submittedAt    DateTime   @default(now())
  createdAt      DateTime   @default(now())
  updatedAt      DateTime   @updatedAt
  company        Company    @relation(fields: [companyId], references: [id], onDelete: Cascade)
  assignment     Assignment @relation(fields: [assignmentId], references: [id], onDelete: Cascade)
  student        Student    @relation(fields: [studentId], references: [id], onDelete: Cascade)

  @@unique([assignmentId, studentId])
  @@index([companyId])
  @@index([studentId])
  @@index([status])
  @@map("assignment_submissions")
}
```

Relations to add: `Company.assignments Assignment[]`, `Company.assignmentSubmissions AssignmentSubmission[]`, `Course.assignments Assignment[]`, `Student.assignmentSubmissions AssignmentSubmission[]`. String statuses (no Prisma enums in this schema). `companyId` on the submission is deliberate (avoids the `LectureProgress` no-companyId gotcha, `backend/prisma/schema.prisma:3074-3089`).

### 3.2 API contract

Mount `app.use('/api/lms/assignments', assignmentRoutes);` after `backend/src/server.ts:335`. Route order: declare `/course/:courseId` and `/submissions/:submissionId/file` before `/:id` (defensive; their segment counts differ today, unlike the certificate collision in §5.1).

| # | Method + path | Who / permission | Request | Success | Errors |
|---|---|---|---|---|---|
| 1 | `GET /course/:courseId` | staff `Assignment/read`; student branch (role name `student`) | path courseId | Staff: array of assignments incl. `_count.submissions`. Student: enrolled only, active only, each with `mySubmission` (own only) | 403 not enrolled (`You are not enrolled in this course`); 403 no Student profile; 403 no read rights |
| 2 | `GET /:id` | staff `Assignment/read`; student branch | path id | Staff: assignment + `course{id,title}` + submissions (student select id/studentId/firstName/lastName/email). Student: own submission only, no submissions array | 404 `Assignment not found`; 403 not enrolled |
| 3 | `POST /` | `Assignment/create` | `{courseId, title, description?, instructions?, attachmentPath?, dueDate?, allowLate?, maxScore?, isActive?}` | 201 created | 400 `courseId and title are required`; 400 `maxScore must be between 0 and 1000`; 400 `Invalid dueDate`; 404 `Course not found` |
| 4 | `PUT /:id` | `Assignment/update` | same fields, all optional | 200 updated | 404 `Assignment not found`; 400 as above |
| 5 | `DELETE /:id` | `Assignment/delete` | path id | 200 `{ message: 'Assignment deleted successfully' }` | 404 `Assignment not found` |
| 6 | `POST /:id/submit` | student branch only | multipart: `file?` (10 MB), `content?` | 200 submission | 403 `Only student profiles can submit assignments`; 403 not enrolled; 400 `Assignment is not active`; 400 `Assignment is closed`; 400 `Submission content or file is required`; 400 `Unsupported file type`; 409 `Submission already graded. Ask your instructor to return it for revision.` |
| 7 | `GET /submissions/:submissionId/file` | staff `Assignment/read` OR owning student | path id | streamed attachment | 404 `Submission not found`; 404 `File not found`; 403 |
| 8 | `GET /:id/submissions` | staff `Assignment/read` | query `status?`, `studentId?` | array incl. student summary | 404 `Assignment not found` |
| 9 | `PUT /:id/submissions/:submissionId/grade` | `Assignment/update` | `{score, feedback?}` | 200 graded submission | 404 `Submission not found`; 400 `score must be between 0 and <maxScore>` |
| 10 | `PUT /:id/submissions/:submissionId/return` | `Assignment/update` | `{feedback}` | 200 returned submission | 400 `Feedback is required when returning a submission`; 404 |

Validation details: `title` trimmed 1–200; `maxScore` finite `> 0` and `<= 1000`; `dueDate` ISO 8601 or null; `content` ≤ 20 000 chars; `feedback` ≤ 5 000 chars; `attachmentPath` ≤ 500 chars.

### 3.3 Business rules

- **Late rule:** at submit time `isLate = dueDate !== null && now > dueDate`. If `isLate` and `!allowLate` → 400 `Assignment is closed`. If `allowLate`, the submission is accepted and flagged.
- **One row per student+assignment** (`@@unique([assignmentId, studentId])`). Resubmission is an update of that row: `attemptCount + 1`, `submittedAt = now`, `status = 'submitted'`, `score/feedback/gradedAt/gradedById = null` (a returned submission's reason is visible until resubmission, then cleared).
- Resubmission allowed only when current status is `submitted` or `returned`; `graded` → 409. A graded row becomes resubmittable only after staff returns it.
- **Grading:** manual only. Staff sets `score` within `[0, maxScore]`; sets `status='graded'`, `gradedAt=now`, `gradedById=user.id`. Display percentage = `Math.round(score/maxScore*100)` (display only; never stored on enrollment).
- **Return:** sets `status='returned'` and keeps the last score/feedback visible until resubmission; requires non-empty feedback.
- Assignment completion does **not** touch `CourseEnrollment.progress` or certificates (non-goal; existing lecture rule at `backend/src/controllers/lecture.controller.ts:237-258` unchanged).
- File allowlist (extension → forced content type): `pdf`, `doc`, `docx`, `png`, `jpg`/`jpeg`, `zip`. Extension is taken from the original name, lowercased; mimetype must be in the same family or the upload is rejected. Stored name `assignments/<companyId>/<assignmentId>/<studentId>_<timestamp>_<sanitized-name>`. On successful replacement, the previous object is deleted best-effort.
- Deleting an assignment deletes its submission rows (cascade) and then best-effort deletes the stored objects; storage failures are logged, never turned into a request failure.

### 3.4 Frontend surfaces

- `frontend/lib/api/lms.ts`: add `Assignment`, `AssignmentSubmission` interfaces and `assignmentApi` (`listByCourse`, `get`, `create`, `update`, `remove`, `submit`, `listSubmissions`, `grade`, `returnSubmission`, `downloadFile`) with payload mappers in the existing `mapCourse` style.
- `frontend/app/(main)/lms/courses/[id]/page.tsx`: extend the tab union at line 44 to `'lectures' | 'exams' | 'assignments'`, add the third tab button, and an assignments panel: list (title, due date, max score, submissions count, active badge), create/edit dialog (`PermissionGuard module="Assignment" action="create|update|delete"`), delete via `useConfirm`. New dialog component `frontend/components/lms/AssignmentFormDialog.tsx`.
- `frontend/app/(main)/lms/courses/[id]/classroom/page.tsx`: extend `View` (line 16) with `'assignment'`; syllabus lists assignments beside lectures/exams; assignment view shows instructions, due date, status/score/feedback, submit form (textarea + file input), resubmit button per rules, disabled state after grading. Never render another student's data.
- Staff submission review page: `frontend/app/(main)/lms/assignments/[id]/page.tsx` with submission list (C5/C7), grade dialog, return dialog, file download.
- No sidebar/CommandPalette entry in v1 (surfaces live inside courses/classroom).
- C5/C7 on every new surface; denied page when the staff user lacks `Assignment/read`.

### 3.5 Edge cases

| Case | Rule |
|---|---|
| Resubmission after grading | 409; staff must Return first |
| Resubmission after return | Allowed; clears score/feedback; attemptCount increments |
| Late submission | Flagged `isLate`; rejected when `allowLate=false` |
| File replaced | New upload stored, old object deleted best-effort |
| Student not enrolled / inactive assignment | 403 / 400 respectively, never data |
| Deleted course | Assignments cascade-delete |
| Zero assignments | Empty state on both staff tab and classroom |

---

## 4. E2 — Recruitment Funnel Report

### 4.1 API contract

`GET /api/recruitment/funnel` (added in `backend/src/routes/recruitment.routes.ts` before the candidate `/:id` routes; `authenticate` + `Recruitment/read`).

Query: `jobOpeningId?` (uuid), `from?` / `to?` (`YYYY-MM-DD`, inclusive, interpreted in the company timezone), `format=json|csv` (default json).

Validation: bad date → 400 `from/to must be YYYY-MM-DD`; `from > to` → 400 `from must be before to`; job opening outside company → 404 `Job opening not found`.

JSON response:

```json
{
  "range": { "from": "2026-11-20", "to": "2026-12-20", "timezone": "Asia/Kolkata" },
  "jobOpeningId": null,
  "total": 145,
  "stages": [
    { "key": "applied", "label": "Applied", "count": 120 },
    { "key": "screening", "label": "Screening", "count": 60 },
    { "key": "interview", "label": "Interview", "count": 40 },
    { "key": "offer", "label": "Offer", "count": 15 },
    { "key": "hired", "label": "Hired", "count": 10 },
    { "key": "rejected", "label": "Rejected", "count": 35 }
  ],
  "conversion": [
    { "from": "applied", "to": "screening", "rate": 50.0 },
    { "from": "screening", "to": "interview", "rate": 66.7 },
    { "from": "interview", "to": "offer", "rate": 37.5 },
    { "from": "offer", "to": "hired", "rate": 66.7 }
  ],
  "offers": { "pending": 3, "accepted": 8, "rejected": 4 },
  "generatedAt": "2026-12-20T10:00:00.000Z"
}
```

### 4.2 Metric definitions (locked)

- **Bucketing (mutually exclusive, priority order):** `rejected` (status) > `hired` (status) > `offer` (status or currentStage contains `offer`) > `interview` (status or currentStage contains `interview`) > `screening` (status or currentStage contains `screening`) > `applied` (status `applied` or anything else). This intentionally differs from the kanban's independent filters (`backend/src/controllers/kanban.controller.ts:39-46`) so `total = sum(stages)` always holds; document the divergence in a code comment.
- `total` = candidate rows matching `companyId` + optional `jobOpeningId` + optional `createdAt` range.
- Date range: `from` = 00:00:00 local in `Company.timezone` (fallback UTC when null/invalid), `to` = 23:59:59.999 local; converted to UTC instants server-side.
- `rate = round(next/current*1000)/10` (one decimal); `current === 0` → `0`, never `NaN`/`Infinity`.
- Rejected is terminal and not part of the conversion chain.
- `offers`: group `OfferLetter.status` over candidates matching the same company/job/date filters (`candidate.companyId`; OfferLetter has no companyId). Statuses outside pending/accepted/rejected are omitted.
- **CSV:** PapaParse `unparse` + `escapeCsvFormula` per string cell + `withCsvBom` (`backend/src/utils/csv.ts:12-36`). Header `key,label,count,rate_to_next`. Rows: the six stages in fixed order (rate empty for rejected), then `offer_pending`, `offer_accepted`, `offer_rejected` with empty rate. Filename `recruitment-funnel_<from|all>_<to|all>.csv`; `Content-Type: text/csv`; errors on the CSV path stay JSON.

### 4.3 Frontend surfaces

- New `frontend/app/(main)/recruitment/reports/page.tsx` ("Funnel Report"): `AccessDenied` when `!can('Recruitment','read')`; filters (job opening select, from/to dates defaulting to the last 30 days); summary cards (Total candidates, Hired, Hire rate = hired/total, Rejected); CSS-width funnel bars for the five chain stages with counts and conversion labels (no chart dependency); offers chips; `ExportButton` wired to the CSV endpoint and hidden without read permission.
- `frontend/lib/api/recruitment.ts`: add `funnelApi.get(params)` and `funnelApi.exportCsv(params)`.
- Sidebar (`frontend/components/Sidebar.tsx` after line 130) and CommandPalette (`frontend/components/ui/CommandPalette.tsx` after line 75): `{ name: 'Funnel Report', href: '/recruitment/reports', icon: Filter, category: 'Recruitment', module: 'Recruitment', planModule: 'recruitment' }` (add the icon import).
- C5: skeleton cards + chart placeholder; empty (`total 0`) uses `EmptyState` ("No candidates in this range", action resets the range) while still showing zero cards; error uses `ErrorState` with Retry; denied page. C7: cards stack 1-col, no table overflow.

### 4.4 Edge cases

| Case | Rule |
|---|---|
| Zero candidates | `total 0`, all stage counts 0, all rates 0, offers zeros; valid CSV with header + zero rows |
| Candidate with `status='active'` + stage text | Bucketed by stage text; unknown → applied |
| Candidate matching two predicates | Counted once by priority |
| Job filter with no candidates | Same zero-state |
| Huge date range | Same query, no cap; existing Candidate indexes on `companyId`/`jobOpeningId`/`status` help, `createdAt` is unindexed (accepted at current volumes) |
| CSV on error | JSON error, never a partial CSV |

---

## 5. E3 — Documents Bulk Generation

### 5.1 API contract

| # | Method + path | Permission | Body | Cap |
|---|---|---|---|---|
| 1 | `POST /api/certificates/bulk/generate-pdf` | `Certificate/update` (+ scope) | `{ ids: string[], regenerate?: boolean }` | 25 |
| 2 | `POST /api/certificates/bulk/send-email` | `Certificate/update` (+ scope) | `{ ids: string[], resend?: boolean }` | 25 |
| 3 | `POST /api/documents/bulk-generate` | `Document/create` | `{ templateId: string, employeeIds: string[], saveAsDraft?: boolean, useLetterhead?: boolean }` | 25 |

**Route ordering (hard requirement):** register both certificate bulk routes **before** `/:id/issue|revoke|generate-pdf|...` in `backend/src/routes/certificate.routes.ts` (POST `/bulk/generate-pdf` would otherwise match `/:id/generate-pdf` with `id='bulk'`). `POST /documents/bulk-generate` is declared before `/:id` routes in `backend/src/routes/document.routes.ts` for consistency (no current collision: 1 segment vs 2). Bulk certificate routes also use `enforcePlanLimit('maxStorageGb')`.

Request-level validation (all bulk routes): array required, all strings, dedupe preserving order, `1..25` after dedupe → 400 `ids must contain between 1 and 25 certificate ids` / `employeeIds must contain between 1 and 25 employee ids`; `templateId` required → 400 `templateId is required`; template same company → 404 `Template not found`.

Common response (HTTP 200):

```json
{
  "summary": { "requested": 3, "succeeded": 2, "skipped": 1, "notFound": 0, "failed": 0 },
  "results": [
    { "id": "cert-1", "status": "succeeded", "pdfPath": "certificates/CERT-2026-0001_....pdf" },
    { "id": "cert-2", "status": "skipped", "reason": "pdf_exists" },
    { "id": "cert-3", "status": "failed", "error": "PDF generation failed" }
  ]
}
```

Per-item status values: `succeeded` | `skipped` | `not_found` | `failed`. `skipped.reason` is one of `pdf_exists`, `not_issued`, `recipient_missing`, `already_sent`, `pdf_missing`. Summary keys count each status (`succeeded`, `skipped`, `notFound`, `failed`).

### 5.2 Processing rules

- Sequential loop (no `Promise.all`) to protect Gotenberg and storage; each item in its own try/catch; **one item's failure never aborts the batch**.
- Every lookup is `{ id, companyId: user.companyId }` plus the certificate scope filter (§2.1). Out-of-scope/other-tenant ids → `not_found` (no leakage).
- Certificate PDF generation is extracted from `generateCertificatePDF` into a shared `backend/src/services/certificate-render.service.ts`: variable builder (same map as `backend/src/controllers/certificate.controller.ts:658-685`), template render via the existing escaped `renderTemplate` (`:105-112`), Gotenberg Chromium call, storage upload, then old-file delete. The single-id handler is refactored to call it with identical behavior.
- `skipExisting` semantics: PDF generation skips items with `pdfPath` unless `regenerate: true` (idempotent default). Email skips items with `emailSentAt` unless `resend: true`.
- **Email claim (idempotency):** for each item without `resend`, atomically `updateMany({ where: { id, companyId, emailSentAt: null }, data: { emailSentAt: now } })`; if `count === 0` → `skipped/already_sent`; if enqueue throws → revert `emailSentAt` to null and report `failed`. Email HTML is built by a shared helper that escapes recipient name, certificate title, certificate number and company name (`escapeHtml`), fixing the unescaped interpolation at `backend/src/controllers/certificate.controller.ts:806-813` for both single and bulk paths.
- Certificates require `status === 'issued'` (else `skipped/not_issued`), `pdfPath` for email (else `skipped/pdf_missing`), and a recipient email (else `skipped/recipient_missing`).
- Documents bulk: extract the core of `createDocument` into a shared helper that (a) resolves the employee **with `companyId: user.companyId`**, (b) always writes `companyId: user.companyId`, (c) renders template content or legacy DOCX, (d) uploads with a company-safe unique key, (e) creates the `Document` row with `status = saveAsDraft ? 'draft' : 'pending_signature'`. The single `/publish` handler is refactored onto the helper (closing the cross-tenant employee gap at `backend/src/controllers/document.controller.ts:55-61,234`). Each employee id is verified in-company; invalid ids produce `not_found` items.
- No transaction spans items. Certificates/PDFs already written stay written when a later item fails (report lists them).
- Storage plan limit is checked once per request by middleware; per-item upload failures are reported as `failed` with a generic message (no storage internals leaked).

### 5.3 Frontend surfaces

- `frontend/app/(main)/hrms/certificates/page.tsx`: add a per-row checkbox column + header select-all (current page only), a sticky bulk toolbar shown when selection > 0 (`Generate PDFs`, `Send emails`), both wrapped in `PermissionGuard module="Certificate" action="update"`, confirm via `useConfirm` (count + action), pending state disables both, and a result dialog (summary counts + failures list with per-row reason + "Retry failed" that reselects only failed ids). Reuse `frontend/components/ui/Dialog`. New `frontend/components/hrms/CertificateBulkActions.tsx`.
- `frontend/app/(main)/documents/page.tsx`: add a `Bulk Generate` button on the templates tab (or the instant tab header) gated `Document/create`, opening `frontend/components/documents/BulkGenerateDialog.tsx`: template select, employee multi-select (searchable, from the employees already loaded at line 118), draft toggle, letterhead toggle, preflight count, submit, then the same result-summary pattern. Partial failures keep the dialog open with failed employee names and a Retry.
- API clients: certificate bulk calls go into the existing `frontend/lib/api/certificate.ts` (`certificateApi`), documents bulk call into `frontend/lib/api/documents.ts` alongside `documentTemplatesApi`.
- C5/C7: toolbar/dialog states, selection persists across pagination? **No** — selection resets when page/filter changes (documented); no horizontal overflow at 320 px; dialogs scroll on small screens.

### 5.4 Edge cases

| Case | Rule |
|---|---|
| Partial failure | 200 + per-item results; UI lists failures and can retry only those |
| Duplicate ids in body | Deduped before processing; summary counts deduped count |
| > 25 ids | 400, nothing processed |
| Other-tenant id | `not_found`, no detail |
| Certificate already has PDF | `skipped/pdf_exists` unless `regenerate` |
| Email already sent | `skipped/already_sent` unless `resend` |
| Enqueue failure after claim | Claim reverted, item `failed` |
| Template with no content and no filePath | Item `failed` with `Content missing` (single path already 500s at `document.controller.ts:220-222`) |
| Employee id from another company | `not_found` (fixed in the shared helper) |
| Double-click | Button disabled while pending; server has no request-level dedupe (documented) |

---

## 6. E4 — Recruitment Referrals

### 6.1 Data model (same migration as E1)

```prisma
model Referral {
  id                  String    @id @default(uuid())
  companyId           String
  candidateId         String    @unique
  referringEmployeeId String?
  rewardAmount        Decimal?  @db.Decimal(12, 2)
  rewardStatus        String    @default("pending") // pending | eligible | paid | void
  notes               String?
  createdAt           DateTime  @default(now())
  updatedAt           DateTime  @updatedAt
  company             Company   @relation(fields: [companyId], references: [id], onDelete: Cascade)
  candidate           Candidate @relation(fields: [candidateId], references: [id], onDelete: Cascade)
  referringEmployee   Employee? @relation(fields: [referringEmployeeId], references: [id], onDelete: SetNull)

  @@index([companyId])
  @@index([referringEmployeeId])
  @@index([rewardStatus])
  @@map("referrals")
}
```

Relations: `Candidate.referral Referral?`, `Employee.referrals Referral[]`, `Company.referrals Referral[]`. `rewardAmount` is in `Company.currency`. JSON serializes Decimal as a string (e.g. `"5000.00"`); the frontend formats with `Number()` + currency.

### 6.2 API contract

| # | Method + path | Permission | Request | Success | Errors |
|---|---|---|---|---|---|
| 1 | `POST /api/recruitment/candidates/:candidateId/referral` | `Recruitment/update` | `{ referringEmployeeId, rewardAmount?, notes? }` | 201 referral | 404 `Candidate not found`; 404 `Referring employee not found`; 409 `Candidate already has a referral`; 400 `rewardAmount must be a non-negative number` |
| 2 | `GET /api/recruitment/referrals` | `Recruitment/read` | `rewardStatus?`, `employeeId?`, `candidateStatus?`, `page=1`, `limit=20` (max 100) | `{ data, total, page, limit, totalPages }` | 400 invalid limit |
| 3 | `PUT /api/recruitment/referrals/:id` | `Recruitment/update` | `{ rewardAmount?, rewardStatus?, notes? }` | 200 referral | 404 `Referral not found`; 409 transition messages below |
| 4 | `DELETE /api/recruitment/referrals/:id` | `Recruitment/delete` | path id | 200 `{ message: 'Referral deleted successfully' }` | 404 |

Candidate integration: `POST /api/recruitment/candidates` accepts optional `referringEmployeeId`; when present the candidate + referral are created in one transaction (employee must be in the caller's company). Candidate list/get include `referral: { id, rewardStatus, rewardAmount, referringEmployee: { id, firstName, lastName, employeeId } }`. `POST /public/candidates` ignores referral fields entirely (body whitelist already applies).

Reward transitions: `pending → eligible` only when the candidate's status is `hired` (case-insensitive; 409 `Referral can become eligible only after the candidate is hired`); `eligible → paid` requires `rewardAmount > 0` (409 `rewardAmount is required before marking paid`); `pending|eligible → void` allowed; `paid` and `void` are terminal (409 `Referral reward is already <status>`). Same-status updates are no-ops (200). `rewardAmount` may be edited while not `paid`/`void`.

### 6.3 Frontend surfaces

- `frontend/lib/api/recruitment.ts`: `referralsApi` (create, list, update, remove).
- `frontend/components/recruitment/CandidateModal.tsx`: optional "Referred by" employee select on create only (employee list from the existing employees API used by the documents page or a scoped search).
- `frontend/app/(main)/recruitment/candidates/[id]/page.tsx`: Referral card (referrer, reward amount, status badge, actions eligible/paid/void gated by `Recruitment/update`, add-referral form when none).
- New `frontend/app/(main)/recruitment/referrals/page.tsx`: filters (reward status, employee), table (Candidate, Referrer, Candidate status, Reward, Status, Created), reward dialog, delete confirm, pagination with shared `Pagination`, C5/C7.
- Sidebar + CommandPalette entries "Referrals" (`module: 'Recruitment'`, `planModule: 'recruitment'`) added in the same tasks as the funnel entries (shared files, sequenced).

### 6.4 Edge cases

| Case | Rule |
|---|---|
| Duplicate referral | Unique candidateId → 409; UI hides the form when a referral exists |
| Referring employee deleted | `SetNull`; UI shows "Former employee"; reward record survives |
| Employee from another company | 404 `Referring employee not found` |
| Candidate hired via kanban vs offer accept | Both set candidate status hired eventually; eligibility reads current status |
| Reward amount edit after paid | 409 (terminal) |
| Public apply with referral fields | Ignored, never trusted |
| Zero referrals | EmptyState on the page; CSV not in scope |

---

## 7. Security and data-integrity checklist (consolidated)

- [ ] Tenant filter on every read/write for `Assignment`, `AssignmentSubmission`, `Referral` (models have `companyId`) and on certificate/document lookups `{ id, companyId }`.
- [ ] Cross-tenant ids → 404; scope-limited certificate users limited to own employee/student rows.
- [ ] Student endpoints require role-name student **and** Student profile **and** enrollment; students never receive other students' submissions, files or scores.
- [ ] File uploads: 10 MB multer cap, extension+mimetype allowlist, sanitized stored name, company-prefixed key, forced Content-Type on download, `Content-Disposition` via helper.
- [ ] HTML generated for PDFs/emails escapes every user value (`escapeHtml`); certificate email body fixed for single and bulk.
- [ ] Bulk: cap 25, sequential processing, per-item try/catch, email claim with revert, no cross-item transaction, no storage internals in error messages.
- [ ] Public candidate apply cannot set referral/employee/reward fields.
- [ ] Rate limits: all routes inherit `tenantApiLimiter`; bulk is additionally bounded by the 25-item cap.
- [ ] RBAC: `Assignment` added to `SYSTEM_MODULES`; role UI shows it only after `POST /roles/sync-permissions`.
- [ ] Audit: mutations on new tenant models are auto-logged; grade/return/reward transitions carry `gradedById` / actor in the audit log.
- [ ] No secrets or storage keys leaked in responses.

---

## 8. Task graph

### 8.1 Tasks (dependency ordered)

| ID | Goal (one sentence) | Files in scope | Depends on | Acceptance (testable) | Verify command |
|---|---|---|---|---|---|
| **S1** | Add the three models and their relations in one additive migration. | `backend/prisma/schema.prisma`, `backend/prisma/migrations/<ts>_d12_lms_recruitment_documents/migration.sql` | — | `prisma validate` passes; migration creates `assignments`, `assignment_submissions`, `referrals` with FKs/unique/indexes; existing tables unchanged. | `cd backend && npx prisma validate && npx prisma migrate dev --name d12_lms_recruitment_documents && npx prisma generate` |
| **A1** | Build staff assignment CRUD API, RBAC module and mount. | `backend/src/controllers/assignment.controller.ts` (new), `backend/src/routes/assignment.routes.ts` (new), `backend/src/server.ts`, `backend/src/controllers/role.controller.ts`, `backend/tests/unit/lms/assignment-rules.test.ts` (new) | S1 | §3.2 rows 1–5,8,9,10; `Assignment` in `SYSTEM_MODULES`; cross-tenant 404; route ordering correct. | `cd backend && npm run build && npx jest tests/unit/lms/assignment-rules.test.ts --runInBand` |
| **A2** | Add student submit/file/grade/return handlers. | `backend/src/controllers/assignment.controller.ts`, `backend/src/routes/assignment.routes.ts`, `backend/tests/integration/lms/assignments.test.ts` (new) | A1 | §3.2 rows 6,7; §3.3 late/resubmission rules; allowlist enforced; old file deleted after successful replace. | `cd backend && npm run build && npm run test:integration -- tests/integration/lms/assignments.test.ts` |
| **A3** | Add LMS API client and the course-detail assignments tab. | `frontend/lib/api/lms.ts`, `frontend/app/(main)/lms/courses/[id]/page.tsx`, `frontend/components/lms/AssignmentFormDialog.tsx` (new) | A1 | Third tab; CRUD dialogs; permission gates; C5 states; C7 at 320 px. | `cd frontend && npm run lint && npm run build` |
| **A4** | Add the student classroom assignment view and staff review page. | `frontend/app/(main)/lms/courses/[id]/classroom/page.tsx`, `frontend/app/(main)/lms/assignments/[id]/page.tsx` (new), `frontend/lib/api/lms.ts` | A2, A3 | Submit/resubmit states; score/feedback; no other-student data; review list + grade/return dialogs; C5/C7. | `cd frontend && npm run lint && npm run build` |
| **A5** | Extend assignment coverage to the full edge matrix. | `backend/tests/unit/lms/assignment-rules.test.ts`, `backend/tests/integration/lms/assignments.test.ts` | A2 | Late flag, score bounds, resubmission 409/allow, cross-tenant 404, student isolation, file allowlist all covered. | `cd backend && npx jest tests/unit/lms --runInBand && npm run test:integration -- tests/integration/lms` |
| **F1** | Build the funnel aggregation endpoint plus CSV. | `backend/src/controllers/funnel.controller.ts` (new), `backend/src/routes/recruitment.routes.ts`, `backend/tests/unit/recruitment/funnel.test.ts` (new) | — | §4.1/§4.2 shapes; buckets mutually exclusive and sum to total; zero-state; CSV matches JSON; tenant + permission enforced. | `cd backend && npm run build && npx jest tests/unit/recruitment/funnel.test.ts --runInBand` |
| **F2** | Build the funnel report page with export, nav entries and C5/C7. | `frontend/app/(main)/recruitment/reports/page.tsx` (new), `frontend/lib/api/recruitment.ts`, `frontend/components/Sidebar.tsx`, `frontend/components/ui/CommandPalette.tsx` | F1 | Filters, cards, bars, conversion labels, offers; ExportButton hidden without read; denied/empty/error/loading states; mobile stacking. | `cd frontend && npm run lint && npm run build` |
| **F3** | Cover funnel math and tenancy with tests. | `backend/tests/unit/recruitment/funnel.test.ts`, `backend/tests/integration/recruitment/funnel.test.ts` (new) | F1 | Priority bucketing, double-count prevention, zero division, date-range bounds, company isolation, CSV escaping (formula injection). | `cd backend && npx jest tests/unit/recruitment --runInBand && npm run test:integration -- tests/integration/recruitment/funnel.test.ts` |
| **B1** | Extract certificate rendering into a shared service without behavior change. | `backend/src/services/certificate-render.service.ts` (new), `backend/src/controllers/certificate.controller.ts`, `backend/tests/unit/documents/certificate-render.test.ts` (new) | — | Single generate-pdf response and stored path unchanged; variables/escaping identical; unit tests cover render + variable map. | `cd backend && npm run build && npx jest tests/unit/documents/certificate-render.test.ts --runInBand` |
| **B2** | Add bulk certificate PDF/email endpoints. | `backend/src/controllers/certificate-bulk.controller.ts` (new), `backend/src/routes/certificate.routes.ts`, `backend/tests/integration/documents/certificate-bulk.test.ts` (new) | B1 | §5.1 rows 1–2; route ordering; cap/validation; per-item statuses; email claim/revert; scope filter; plan-limit middleware. | `cd backend && npm run build && npm run test:integration -- tests/integration/documents/certificate-bulk.test.ts` |
| **B3** | Extract document generation core with tenant fix and add bulk-generate. | `backend/src/controllers/document.controller.ts`, `backend/src/controllers/document-bulk.controller.ts` (new), `backend/src/routes/document.routes.ts`, `backend/tests/integration/documents/document-bulk.test.ts` (new) | — | Single `/publish` still works; cross-tenant employee now 404; bulk §5.1 row 3 with per-item results and `companyId` always from the caller. | `cd backend && npm run build && npm run test:integration -- tests/integration/documents/document-bulk.test.ts` |
| **B4** | Add certificate selection + bulk toolbar + result dialog. | `frontend/app/(main)/hrms/certificates/page.tsx`, `frontend/components/hrms/CertificateBulkActions.tsx` (new), `frontend/lib/api/certificate.ts` | B2 | Select-all current page, toolbar gating, confirm, pending disable, result summary, retry failed only, selection reset on page/filter change. | `cd frontend && npm run lint && npm run build` |
| **B5** | Add the documents bulk-generate dialog. | `frontend/app/(main)/documents/page.tsx`, `frontend/components/documents/BulkGenerateDialog.tsx` (new), `frontend/lib/api/documents.ts` | B3 | Template + multi-employee + toggles; preflight count; partial-failure summary with retry; permission gate; C5/C7. | `cd frontend && npm run lint && npm run build` |
| **B6** | Cover bulk processing with tests. | `backend/tests/unit/documents/bulk-generation.test.ts` (new), `backend/tests/integration/documents/certificate-bulk.test.ts`, `backend/tests/integration/documents/document-bulk.test.ts` | B2, B3 | Partial failure, cap, dedupe, tenant isolation, skip/regenerate/resend, claim revert, no cross-item abort. | `cd backend && npx jest tests/unit/documents --runInBand && npm run test:integration -- tests/integration/documents` |
| **R1** | Add referral model endpoints and candidate create hook. | `backend/src/controllers/referral.controller.ts` (new), `backend/src/routes/recruitment.routes.ts`, `backend/src/controllers/candidate.controller.ts`, `backend/tests/integration/recruitment/referrals.test.ts` (new) | S1, F1 | §6.2 rows 1–4; transitions; duplicate 409; employee company check; public apply ignores referral; candidate list/get include referral. | `cd backend && npm run build && npm run test:integration -- tests/integration/recruitment/referrals.test.ts` |
| **R2** | Build referral page, candidate surfaces and nav entries. | `frontend/app/(main)/recruitment/referrals/page.tsx` (new), `frontend/components/recruitment/CandidateModal.tsx`, `frontend/app/(main)/recruitment/candidates/[id]/page.tsx`, `frontend/lib/api/recruitment.ts`, `frontend/components/Sidebar.tsx`, `frontend/components/ui/CommandPalette.tsx` | R1, F2 | List/filters/pagination; reward actions gated; candidate create select; detail card; nav entries; C5/C7. | `cd frontend && npm run lint && npm run build` |
| **R3** | Cover referral rules and isolation with tests. | `backend/tests/unit/recruitment/referral-rules.test.ts` (new), `backend/tests/integration/recruitment/referrals.test.ts` | R1 | Duplicate, transition matrix, terminal states, employee-company check, tenant isolation, SetNull display data. | `cd backend && npx jest tests/unit/recruitment --runInBand && npm run test:integration -- tests/integration/recruitment/referrals.test.ts` |
| **Q1** | Run the full gate and record evidence. | none (read-only gate) | A5, B6, F3, R3, A4, B4, B5, F2, R2 | Full unit suite, full integration suite, backend build, frontend lint+build all pass; spec checklist §7 ticked in the handoff. | `cd backend && npm test -- --runInBand && npm run test:integration && npm run build` then `cd frontend && npm run lint && npm run build` |

### 8.2 Parallel-safe groups (never two devs on the same file)

- **G0:** `S1` alone (single migration owner).
- **G1:** `F1 ∥ B1 ∥ B3` start immediately; `A1` joins after `S1` (`A1 ∥ F1 ∥ B1 ∥ B3`) — different files (`server.ts`/assignment files, `funnel.controller.ts`, `certificate*`, `document*`).
- **G2 (after G1 pieces):** `A2 ∥ A3 ∥ B2 ∥ F3`; `R1` only after `F1` (both edit `recruitment.routes.ts`).
- **G3:** `A4` (needs A2+A3), `A5` (needs A2), `B4` (needs B2), `B5` (needs B3), `F2` (needs F1), `R3` (needs R1).
- **G4:** `B6` (needs B2+B3), `R2` only after `F2` + `R1` (shared `Sidebar.tsx`, `CommandPalette.tsx`, `lib/api/recruitment.ts`).
- **G5:** `Q1` last.

Frontend shared-file conflicts: `frontend/lib/api/lms.ts` (A3 → A4), `frontend/lib/api/recruitment.ts` + Sidebar + CommandPalette (F2 → R2). Backend shared-file conflicts: `backend/src/routes/recruitment.routes.ts` (F1 → R1), `backend/src/controllers/assignment.controller.ts` (A1 → A2), `backend/src/controllers/certificate.controller.ts` (B1 only).

### 8.3 Migration and rollback notes

- One additive migration for E1+E4: new tables only, no column changes to existing tables, no data backfill. Apply with `npx prisma migrate dev --name d12_lms_recruitment_documents` (dev) / `npx prisma migrate deploy` (deploy, matching the 110-migration history).
- Rollback: Prisma migrations are forward-only here; since the change is additive, rollback = stop using the feature + a compensating migration that drops `assignment_submissions`, `assignments`, `referrals` (manual SQL, reviewed). Certificate/document/funnel changes have no schema impact and roll back with the code.
- New `Assignment` module in `SYSTEM_MODULES` requires `POST /api/roles/sync-permissions` per tenant after deploy (or the role UI sync button); until then the module is simply absent from role matrices and staff assignment routes are 403 for non-admin roles.

---

## 9. Cross-cutting acceptance matrix

| ID | Criterion |
|---|---|
| AC-1 | Assignment resubmission: graded → 409; returned → allowed and score/feedback cleared; attemptCount increments. |
| AC-2 | Assignment late: past due and `allowLate=false` → 400; `true` → accepted with `isLate=true`. |
| AC-3 | Duplicate referral: second POST for the same candidate → 409; unique constraint also holds under concurrency (P2002 mapped to 409). |
| AC-4 | Funnel zero-state: zero candidates → total 0, rates 0, no `NaN`, UI EmptyState, CSV valid. |
| AC-5 | Funnel no double count: a candidate with offer status + interview stage text appears only under Offer and `sum(stages) === total`. |
| AC-6 | Bulk partial failure: one invalid id among valid ones → HTTP 200, other items processed, failed item listed with reason. |
| AC-7 | Bulk cap: 26 ids → 400 and nothing processed. |
| AC-8 | Bulk tenant isolation: another company's certificate/employee id → `not_found`, no data returned. |
| AC-9 | Bulk idempotency: existing PDF skipped by default; `regenerate` forces; already-emailed skipped unless `resend`; claim reverted when enqueue fails. |
| AC-10 | Student isolation: a student token can never read another student's submission, score or file (403/404). |
| AC-11 | C5/C7: every new page has loading/empty/error/denied states and a mobile layout with no horizontal overflow at 320 px. |
| AC-12 | Permissions: a role without `Assignment` read gets 403 on every assignment staff route; without `Recruitment` read gets 403 on funnel/referrals; certificate bulk honors `Certificate` update and scope. |

---

## 10. Open questions / deferred to v1.1

1. Should assignments count toward enrollment completion/certificate issuance? Deferred: it changes an existing certificate rule; needs a separate decision and migration of progress semantics.
2. Time-in-stage / time-to-hire funnel metrics need a `CandidateStageEvent` history model (written by kanban drag + status updates); deferred.
3. Bulk offer-letter/experience-letter generation needs a ZIP strategy or a stored registry; deferred.
4. Referral reward payout integration with payroll bonus (`'referral'` bonus type exists at `backend/src/services/payroll-adjustment.service.ts:28`) is not wired; deferred.
5. Public self-service referral codes need an Employee referral-code field and anti-abuse design; deferred.
6. `DESIGN.md` does not exist in the repo; UI standards come from `.agent/rules/ui-rules.md`. Creating it is out of scope.
