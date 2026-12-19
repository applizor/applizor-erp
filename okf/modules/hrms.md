---
type: Module
title: HRMS
description: Employee master, attendance punch+geofence security, leave pipeline with accrual cron, shifts/roster validator, performance OKR/reviews/FnF, dual exit flows, onboarding BGV/checklist, assets, policies, timesheets.
tags: [hrms, employees, attendance, leave, roster, performance, exit]
timestamp: 2026-12-11T00:00:00Z
---

# HRMS

## Purpose

Poora employee lifecycle ek company ke andar: master data (departments/positions/teams), roz ka
attendance aur muster, leave apply→approve→balance, shift roster planning, performance (OKR/reviews),
onboarding (BGV/checklist), exit + FnF settlement, assets aur policies. Sab `companyId`-scoped;
authorization aksar controller me `PermissionService.hasBasicPermission` + scope se hoti hai.

## Frontend

(`/hrms/*` 26 pages + `/attendance/settings/*` 2 + `/calendar`)

Libs: `lib/api/hrms.ts` (departments/positions/employees/documents/shifts), `attendance.ts` (attendance/leaves/holidays/leaveTypes/rosters), `performance.ts`, `policies.ts`, `teams.ts`, `employee-documents.ts` — aur ⚠️ dusra `employeesApi` `lib/api/employees.ts` me (project members pages use karte hain).

Pages: employees list ("Resource Directory")/new ("Resource Registration")/[id] profile+documents workflow,
departments, positions, teams, shifts, roster (weekly grid), attendance punch page, my-attendance,
attendance register (muster), admin attendance register (915 lines — dusra muster UI ⚠️), leaves
(apply+balances), leaves/approvals, leaves/balances, leaves/types, holidays, policies, assets,
timesheets, exit hub, performance/okrs, certificates (documents module se).

⚠️ Wiring gaps: `rostersApi` me upload/sync wrappers nahi (roster page sirf batch+sync-prev use karta hai, CSV upload UI hai hi nahi); `policiesApi` me update nahi (page direct apiClient use karta hai); `performanceApi` me cycles wrappers nahi; legacy `attendance/settings/holidays` page **galat endpoint** `/attendance/holidays` call karta hai (broken — sahi page `hrms/holidays` hai); `hrms/exit` page ka employee fetch bare `fetch('/api/employees')` bina auth header ke hai us function me.

## Backend — Routes & Controllers

Mounts: `/api/employees` (+experience-letter dusra mount documents me), `/api/departments`, `/api/positions`,
`/api/employee-teams`, `/api/attendance-leave` (attendance+leaves+balances+holidays sab yahi),
`/api/shifts`, `/api/shift-rosters`, `/api/policies`, `/api/employee-documents`, `/api/assets`,
`/api/performance`, `/api/exit`, `/api/onboarding`, `/api/timesheets`.

| Area | Controllers (handlers) | Notes |
|------|------------------------|-------|
| Employee | employee.controller: create (tx User+role+balances seed, EMP-NNNN, PII encrypted), update, list (scope+manual join), getById, uploadDocument, delete (Employee only, User rehta hai; system admins blocked) | Route-level: create par plan-limit+checkPermission; baaki aksar controller me |
| Org | department / position / employeeTeam controllers | Unique per company/dept; team members add/remove |
| Attendance | attendance.controller: checkIn/checkOut (security+geofence), getAllAttendance (list ya month muster matrix leaves+holidays overlay), my/today-status, manual bulk upsert, delete; attendance register CSV report (`/reports/attendance-register`, shared report.ts, muster extraction) | Detail neeche |
| Leave | leave.controller: types CRUD, createLeaveRequest (poora validation pipeline), status approve/reject/revert, balances, calculate dry-run, attachment upload · leave-carry-forward.controller (`processCarryForward`, apna client, **bina permission check**) · holiday.controller | Detail neeche |
| Shifts/Roster | shift.controller (CRUD+assign; isDefault set karne par baaki clear) · shift-roster.controller: getRoster (approved-leave virtual cells), updateRoster batch (validator partial-accept), uploadCSV, syncPreviousWeek | Roster controller par **koi PermissionService check nahi** |
| Performance | performance.controller: OKRs, reviews, cycles (create/list/close), initiateExit, getFnFStatement | FnF + cycles par permission check nahi hai |
| Exit | exit.controller: resign, list, clearDepartmentNOC, NOC | Dusra flow performance/exit hai — neeche |
| Onboarding | onboarding.controller: BGV trigger/update, checklist init/update-task, status | **FE caller zero** — backend-only API |
| Others | policy (DRAFT/PUBLISHED, non-admin ko sirf published, soft delete), asset (price>0 journal Dr 1500 Fixed Assets/Cr 1001 Bank; apna PrismaClient), employee-document (apne docs), timesheet (projects-tasks me detail) | |

Services: `attendance-security.service` (Haversine distance; impossible-travel: last punch <1min pehle + >1km ya speed >180km/h fail; IP-geo >800km fail — ip-api.com, **fail-open** error par; GPS mocked/accuracy>1500m fail) · `leave-accrual.service` (monthly accrual idempotent per month, `maxAccrual` cap pro-rated last chunk; probation bonus; caste `accrualStartMonth` kabhi consult nahi hota, company filter bhi nahi) · `roster-validator.service` (offDays skip, approved-leave skip, double-booking, rest <11h violation; invalid rows skip, valid save) · `performance.service` (OKR progress = KR avg; FnF: gratuity ≥5y `floor(lastGross*15/26*floor(years))`, encashment cap 30 din × lastGross/30, noticeRecovery hardcoded 0).

## Prisma Models (HRMS 19)

`Department`, `Position`, `EmployeeTeam`+`EmployeeTeamMember`, `Employee` (userId unique 1-1, employeeId-code unique per company, email **globally** unique, salaryStructure JSON legacy + EmployeeSalaryStructure table dono), `Attendance` (unique employee+date), `LeaveType` (**bina companyId — global catalog**, name globally unique, dept/pos/status applicability `String[]` ids), `EmployeeLeaveBalance`, `LeaveAccrual`, `LeaveRequest` (approvedBy/assignedBy plain strings), `Holiday` (**`@@unique([companyId, date])`** — per-company unique; global holidays ke liye companyId null rahega aur app-level duplicate check 409 deta hai), `Shift` (String times), `ShiftRoster` (**status/publish field hai hi nahi**), `Asset`, `Policy`, `PerformanceReviewCycle`, `PerformanceReview` (reviewerId plain string), `OKR`, `KeyResult`, `ExitDetail` (employee unique).

## Key Flows

1. **Attendance punch**: TopHeader/my-attendance se geolocation ke saath `POST /attendance-leave/check-in` → employee by userId → teeno security checks (403 with reason) → company geofence (lat/lng set ho to radius default 100m) → shift start+15min ke baad first punch = `late` → row IST day-start par. Check-out mirror. **Regularization (request/approval) exist hi nahi karta** — correction seedha manager manual upsert/delete hai. Muster cell overlay (precedence): present/late/half-day > leave > absent > holiday. Muster me wo employees aate hain jo us month me kabhi active the (exitDate ya ExitDetail.lastWorkingDay window se). Punch dates company timezone ke date-only helpers se banate hain (@db.Date). Night shift (22:00–06:00) ka checkout agle din pichhle din ka open record close karta hai.
2. **Leave apply→approve→balance**: apply par applicability (requester ke dept/pos par — admin-assign me bug: target employee ke bajaye requester check hota hai ⚠️), minServiceDays, day-walk (workDays default Mon–Sat, holidays/sandwich rules, half-day 0.5), probation quota, proof rules, maxConsecutive, monthly/quarterly limits, LOP = overdraft portion. Self-apply pending; admin assign (employeeId body me) turant approved. Approve par `used += days−lopDays`; revert-to-pending/delete par restore; **already-approved ko reject karne par balance restore NAHI hota**. Balances: allocated+carriedOver−used, seeded yearly (pro-rated) + monthly accrual cron (1st 00:00) + probation bonus (daily 00:01) + manual carry-forward. `getMyBalances` carriedOver ignore karke `allocated−used` deta hai (computed value fek diya jata hai ⚠️).
3. **Roster publish**: UI "PUBLISH" = `POST /shift-rosters/batch` → validator → tx upsert/delete sirf valid rows, `{saved, skipped, warnings}` return. Koi draft/published state nahi. Backend CSV upload bhi hai (FE UI nahi).
4. **Hire/onboard**: asal conversion ke 2 raste — (a) recruitment kanban drag → Hired: auto Employee (recruitment dekho), (b) candidate page Onboard modal: `employeesApi.create` with candidateId → candidate hired + leave balances seed. Onboarding BGV/checklist API inme se kisi se create nahi hota (backend-only feature).
5. **Exit — do disconnected flows** (`ExitDetail.employeeId` unique par takrate hain): (A) self-service `/api/exit`: resign → departments clearance (IT/HR/Finance/Admin) → saare clear hue to `fnfStatus='completed'`, employee inactive+exitDate → NOC JSON. (B) HR-initiated `/api/performance/exit` (FE exit hub yahi use karta hai): ExitDetail bina clearances, employee turant `resigned`, FnF statement alag endpoint se. Jo pehle chalega dusre ko block karega.

## Gotchas

- Attendance: `allowedIPs` enforcement 403 return commented out hai; overtime branch kuch nahi karta; doosra punch cycle same day unique constraint ki wajah se existing row return karta hai (multi-session unreachable code).
- Roster: validator same-date batch-vs-batch conflict nahi pakadta (last upsert jeet jata hai); controller par permission check bilkul nahi — koi bhi authenticated company user rosters rewrite kar sakta hai (company counts verify hote hain bas).
- Leave: `calculateLeaveDaysValue` day logic duplicate karta hai par `includeNonWorkingDays` policy ignore karta hai; `getAllBalances` pending hardcoded 0.
- Permission gaps (sirf authenticate+company scope): getTeamWithMembers, getOnboardingStatus, NOC generation, performance FnF/cycles, processCarryForward, poora shift-roster controller.
- Duplicates: muster UIs ×2, punch UIs ×2, leave-types pages ×2 (`hrms/leaves/types` aur `settings/leave-types`), employeesApi ×2, teen document-upload paths ek hi Document model par alag statuses ke saath, asset+leave-carry controllers apne PrismaClient par.
- Employee controller me `$queryRawUnsafe` (createdById), stale-client workarounds, `@ts-ignore` comments.
- Calendar page sirf holidays dikhati hai (project deadlines comment me "not yet integrated").

## Related

- [payroll.md](./payroll.md) (LOP attendance se, FnF payroll gross se) · [recruitment.md](./recruitment.md) (hire conversion) · [projects-tasks.md](./projects-tasks.md) (timesheets) · [documents.md](./documents.md) (certificates/experience letter)
- Test cases: TC-HRMS-* in `../test-cases.md`
