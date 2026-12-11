---
type: Module
title: LMS (Academy)
description: Students with optional logins, courses/classes/lectures, enrollments, exams with auto-grading + auto-certificate issuance, student-role gating.
tags: [lms, students, courses, exams, lectures, enrollments]
timestamp: 2026-12-11T00:00:00Z
---

# LMS

## Purpose

Tenant-scoped academy: students (jinhe login mil bhi sakta hai), courses with lectures and online
classes, exams jinका grading automatic hai — exam pass + saare lectures complete hone par
enrollment completed hoti hai aur **certificate auto-issue** ho jata hai.

## Frontend

`lms/*` (6 pages): students admin CRUD (employee picker, optional account/password/role),
courses page (student ke liye "My Courses" enrollments se, admin ke liye course list — dono views isi page par),
courses/[id] admin detail (lectures+exams management, editor asset upload; students ko classroom par redirect),
courses/[id]/classroom (student: lecture list/video mp4-vs-embed, mark-complete, exam lena/submit, pass/fail + certificate notice jo `/hrms/certificates` par le jata hai),
classes (OnlineClass schedule CRUD), enrollments CRUD.

Student sidebar: role `student` ko sirf Dashboard/My Courses/Online Classes/My Certificates dikhte hain (renamed labels, certificates hrms/certificates par jata hai).
Lib: `lib/api/lms.ts` — saare CRUD + `mapCourse/mapStudent/…` payload mappers. Classroom/active-editor images `/upload/editor-asset` use karte hain.

## Backend

Mounts `/api/lms/students|courses|enrollments|classes|lectures|exams`, sab `authenticate`. Student gating **role-name string match** par hai (`role.name.toLowerCase()==='student'`).

| Controller | Kaam |
|------------|------|
| student.controller | CRUD; create par employeeId link ho to Employee se name/email/phone/DOB copy (pehle se student ho to reject), auto `STU-NNNN`; password diya ho to User create (role lookup Student/student/Employee); update par linked User sync (profile/password/portalActive→isActive); delete par Student + linked User tx me delete; audit log |
| course.controller | CRUD (code+title required, fees parseFloat, P2002→400); update par purani company pre-check ke bina seedha update ⚠️ |
| enrollment.controller | CRUD; auto completionDate completed par set, active par clear; dup unique→400 |
| class.controller (OnlineClass) | Plain CRUD (title/schedule required, status scheduled default) — koi join/notification logic nahi |
| lecture.controller | list (student: Student profile + enrollment required, sirf active lectures, `completed` flag LectureProgress se attach; staff: Lecture/read), CRUD company-verified, `completeLecture` student-only upsert + enrollment progress recompute (`round(completedActive/totalActive*100)`) |
| exam.controller | list (student: enrolled + active only, question count), get (student view **`correctOption` strip** hokar jata hai + apni submissions), create (Exam+questions loop, passingScore default 60), update (questions sync: missing delete, incoming upsert), delete, `submitExam` auto-grade (neeche) |

## Prisma Models

Sab LMS models `@@map` snake_case tables par hain. `Student` (companyId, userId unique optional 1-1, studentId-code unique per company, email unique **nahi**) · `Course` (courseCode unique per company, fees Decimal) · `CourseEnrollment` (unique student+course, status active/completed/dropped, progress Float, grade) · `OnlineClass` (schedule DateTime, meetingUrl, status scheduled/ongoing/completed/cancelled) · `Lecture` (order field, videoUrl/content, isActive) · `LectureProgress` (unique student+lecture, completed/completedAt; companyId nahi) · `Exam` (passingScore Float default 60) · `ExamQuestion` (options Json required, correctOption Int 0-indexed) · `ExamSubmission` (score %, passed, answers Json `{questionId: selectedIndex}`) · certificates share: `CertificateTemplate`/`Certificate` documents module me detail hai.

## Key Flows

1. **Enroll**: admin Student banata hai (optional login/employee link) → `POST /lms/enrollments` (unique student+course).
2. **Classroom**: student classroom kholta hai — server enrollment enforce karta hai, inactive lectures/exams hidden, exam me correct answers kabhi nahi jate. Lecture complete → progress upsert + enrollment % recompute.
3. **Exam submit → auto-certificate**: strict int equality grading `answers[qid] === correctOption`; `score% = round(correct/total×100)`; `passed = score >= passingScore`. Agar passed **aur** completed lectures >= total active lectures ⇒ enrollment `completed` + grade (≥90 A+, ≥80 A, ≥70 B, else C) + agar isi student+courseName ki certificate exist nahi to Certificate auto-issue (`status=issued, type=course, recipientType=student`, company ka pehla CertificateTemplate kisi bhi type ka use hota hai) → certificates UI se download/email.

## Gotchas

- Student authorization role **name** par hai — role rename karne se gating toot sakti hai; permission module (`Student/Course/Exam` etc.) staff side par hota hai.
- `updateCourse` bina company pre-check update karta hai dusre handlers ke muqable.
- Exam update questions ko sync karta hai (delete missing) — submissions ke answers purane question ids par rehte hain, matching strict equality par hi hai.
- Auto-certificate pehla template (koi bhi type) uthata hai — agar pehla template internship type ka hai to course certificate usi se render hoga.
- OnlineClass sirf schedule entries hain — meeting join/notification logic code me nahi hai.
- `Lecture.order` aur Milestone.order SQL reserved-word field hain (raw SQL me care karo).

## Related

- [documents.md](./documents.md) (Certificate/Template models, PDF generation) · [hrms.md](./hrms.md) (certificates UI `/hrms/certificates`, employee→student link) · [auth-rbac.md](./auth-rbac.md) (student login User)
- Test cases: TC-LMS-* in `../test-cases.md`
