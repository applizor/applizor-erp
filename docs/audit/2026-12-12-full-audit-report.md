# Full Audit Report — Applizor ERP (2026-12-12)

**Baseline:** `83a51cd` (main) · **Method:** 9 parallel audit subagents (security sweep, auth/platform/settings, HRMS, payroll+multi-country, accounting/CRM+multi-country tax, projects/recruitment/LMS, documents/portal readiness, performance/shared services, frontend) — sab ne asal code padha; main agent ne headline Criticals khud grep/read se spot-check kiye (invite `temporaryPassword` return, `company:true` payloads, bina-check `signContract`, journal create, LMS hooks violation — sab confirm).
**Scope note:** ye report sirf audit hai — is phase me koi code fix nahi hua. "Known" = `okf/modules/*.md` Gotchas me pehle se documented; "NEW" = is audit me pehli baar nikla.

## Executive Summary

System ka core (double-entry GL India happy-path, HR leave flow, payroll aaj ke seeded IN setup me) kaam karta hai, lekin audit ne **24 Critical findings** nikale — inme se zyadatar ek hi systemic kamzori se aate hain: **by-id operations par company-scoping missing hai**, aur **role-name string par bharosa** hai jahan DB flag hona chahiye tha. Paisa wale hisso me bhi garambh masle hain: payroll approve journal ganit se hi unbalanced banta hai, PT kabhi kat-ta hi nahi, leave balances crash/race par drift ho jate hain, aur payment verification order ko tenant/amount se jodta hi nahi.

**Sabse garambh 5:**
1. Koi bhi tenant user khud ko **Super Admin invite** karke poore platform (saare tenants) ka access le sakta hai.
2. Login/profile/company responses me **poora Company record** (email/payment/S3 secrets JSON samet) har logged-in user ko jata hai aur browser localStorage me rehta hai.
3. **24 Criticals me se ~10 cross-tenant by-id holes** hain (leaves, FnF, quotations, leads, employees, contracts, journals, documents, timers) — ek hi systemic fix pattern se band honge.
4. Payroll approve journal hamesha imbalance phenkta hai jab ESI/other deductions hon; PT seeded rules se **₹0** kat-ta hai.
5. Multi-country asal me **sirf India aadha chal raha hai** — US/GB/SG ke seeded rules galat base/period par hain, GB/AE/SG ki books posting-code collisions se tooti hain (neeche matrix dekho).

## Critical Findings (deduped, 24)

| # | Finding | Evidence (short) | Effort |
|---|---------|------------------|--------|
| C-01 | **Invite = Super Admin escalation**: `inviteUser` role naam se leta hai (system roles samet), caller ko hi `temporaryPassword` return karta hai, seat-check subscription na ho to skip | `auth.controller.ts:inviteUser` (route sirf `authenticate`) | S |
| C-02 | **Role-name trust ⇒ platform takeover**: tenant Admin "Super Admin" naam ka role bana sakta hai ya system role id utha sakta hai (`GET /roles` system ids deta hai), `employee.controller` me `roleId` bina ownership check assign hota hai → `requireSuperAdmin` pass | `middleware/superadmin.ts`, `employee.controller.ts:106-122,397-405`, `role.controller.ts:93-111` | S |
| C-03 | **Secrets har payload me**: login/profile `company:true` include, public invoice + portal responses me poora Company (payment/storage/sso config JSON) + Client password hash; Prisma extension audit bhi `changes` me config secrets copy karta hai (`password/token` hi redact hote hain) | `auth.controller.ts:283,400`, `invoice-public.controller.ts:25`, `portal.controller.ts` kai jagah, `prisma/client.ts:140-177` | S–M |
| C-04 | **Payment verify bina binding**: Cashfree/PayPal sirf "PAID/COMPLETED" dekhte hain, amount/order ownership compare nahi; `notes.checkoutOrderId` mismatch par current plan fallback — dusre tenant ka paid orderId dekar free activation | `platform.controller.ts:verifySubscriptionPayment:1564-1615` | M |
| C-05 | **Journal create bina tenant guard**: `createJournalEntry` kisi bhi accountId par balance badha deta hai (update wala company check karta hai, create nahi), system-prefix reference (`INV-…`) manual entry se ban sakta hai → cross-tenant ledger corruption + GST report pollution | `accounting.service.ts:94-137` | S |
| C-06 | **Contract update mass-assignment cross-tenant**: service `{...data}` spread karta hai (status/signatures/companyId sab settable), controller bina companyId ke id se update — `PUT {status:'signed', clientSignature:…}` kisi bhi tenant ke contract par | `contract.service.ts:138-145`, `contract.controller.ts:43` | S |
| C-07 | **Portal client kisi ka bhi contract sign kar sakta hai**: dusre router (`portalContractRouter`) ka `signContract` sirf id+body leta hai, clientId check hi nahi; `logView` bhi unchecked | `contract.controller.ts:135-151`, `contract.service.ts:148-198`, `server.ts:213` | S |
| C-08 | **Bina-auth accrual triggers**: `GET /api/automation/monthly-accrual` + `probation-confirmation` + `quotation-reminders` par koi auth nahi — internet se koi bhi all-tenant accrual/bonus chala sakta hai aur reminder emails blast kar sakta hai (accrual unique-guard double-accrue rokta hai, lekin early-run + probation flips irreversible hain) | `routes/automation.routes.ts:11-13` | S |
| C-09 | **Leave transitions non-atomic + raceable**: status update aur balance update alag steps, koi transaction/whitelist nahi — double-approve double-deduct, crash beech me = permanent drift | `leave.controller.ts:870-939` | M |
| C-10 | **Reject-from-approved balance leak**: restore sirf revert-to-pending par hota hai; approved→rejected par `used` deduct rehta hai, employee din kho deta hai | `leave.controller.ts:872-883,904` | S | (Known)
| C-11 | **Admin-assign cross-tenant + requester-par-checks**: target employee bina company check fetch, eligibility/min-service/probation/holiday sab **requester** par evaluate hote hain — Tenant A ka admin Tenant B employee ke liye approved leave bana sakta hai | `leave.controller.ts:339-489` | M |
| C-12 | **Approval par poora-saala balance invent**: balance row na ho to pehli approval par `allocated = leaveType.days` full quota ban jata hai — monthly-accrual/probation/pro-rata formulations bypass | `leave.controller.ts:927-937,669-678` | M |
| C-13 | **Carry-forward overwrite**: `remaining = type.days − Σdays`, purane allocated/carriedOver/accruals ignore, upsert current-year `allocated` reset kar deta hai — mid-year dobara chalane par corruption; permission check bhi nahi | `leave-carry-forward.controller.ts:32-79` | M |
| C-14 | **Accrual crash-loss + probation double-bonus**: accrual row aur balance update alag — crash beech me to rerun skip karke din kho deta hai; probation bonuses flag set hone se pehle apply hote hain — crash/concurrent rerun double-bonus | `leave-accrual.service.ts:86-221` | M |
| C-15 | **Employee create/update any-tenant references**: `roleId`/dept/position/candidateId bina company-ownership check ke assign (roleId wala hissa C-02 ko feed karta hai); candidate kisi bhi company me "hired" flip ho jata hai | `employee.controller.ts:106-172,310-341,397-405` | S |
| C-16 | **FnF cross-tenant, bina permission**: `calculateFnF` companyId parameter use hi nahi karta, employee id se fetch — kisi bhi tenant ka gross/tenure/encashment padh sakta hai jiske paas UUID hai | `performance.controller.ts:156-164`, `performance.service.ts:41-45` | S |
| C-17 | **Scope-only where clauses (all-scope = cross-tenant)**: quotations/leads/employees ke kai by-id handlers `scope.all` par `{}` where lagate hain bina companyId ke — Tenant A ka Admin Tenant B ke records read/update/delete kar sakta hai (22 call sites security sweep me ginne gaye) | `quotation.controller.ts`, `lead.controller.ts`, `employee.controller.ts:739`, `permission.service.ts:117-120` | S–M |
| C-18 | **Payroll approve journal unbalanced by construction**: imbalance = `2×otherDeductions + missing-payable amounts`; ESI ₹157 ho to ₹314 imbalance → approve hamesha throw. ESI ka koi payable account variable hi nahi; bulk path sahi sign/account codes use karta hai (2400/2410/2420/2300 vs approve 2205/2210/2220) | `payroll.controller.ts:765-807`, `payroll-accounting.service.ts` | M |
| C-19 | **PT hamesha ₹0**: seeded PT slabData state-keyed **object** hai, rule service **array** expect karta hai; `ptState` evaluate tak pahunchta hi nahi; dead private calculator asal logic rakhta hai par kabhi call nahi hota; `Infinity` max JSON me `null` ban jata hai to top slab kabhi match nahi hoga | `seed.ts:209-236`, `statutory-rule.service.ts:119,154-183`, `payroll.service.ts:206-242` | M | (Known, chain deepened)
| C-20 | **Email duplicate-send race**: BullMQ + inline + 30s sweep teeno processors, atomic claim nahi — do processors same pending row par dono bhej sakte hain; attempts counter race me jal sakta hai | `email.service.ts:480-582` | S–M |
| C-21 | **Cron lock kaam ko cover nahi karta**: advisory lock 60s interactive transaction me hai lekin jobs global client se likhte hain (lock ke bahar) — tx timeout par writes orphaned chalte rehte hain aur dusra replica wahi job shuru kar sakta hai; bada accrual 60s me fit hi nahi hota | `cron-lock.service.ts:28-46`, `leave-accrual.service.ts` per-employee ~5 queries | M |
| C-22 | **Bina token invoice/contract by-id public access**: `GET /invoices/:id/public(+pdf)` aur `GET /contracts/:id/pdf` bina kisi auth ke poora document + PII dete hain (UUID hi access hai) | `invoice.routes.ts:36-37`, `contract.routes.ts:17` | S | (Known)
| C-23 | **Frontend profile-fetch storm**: `useAuth()` context nahi hai — har `usePermission()/PermissionGuard` mount apna `GET /auth/profile` karta hai (47 files + 52 guard instances) — navigation par darjanon duplicate calls, permission flicker | `frontend/lib/auth.ts`, `hooks/usePermission.ts:52` | M | NEW
| C-24 | **LMS courses page Hooks violation crash**: student early-return hooks se pehle hai — async auth resolve hone par "fewer hooks" crash, bilkul usi role ke liye jo page special-case karta hai | `lms/courses/page.tsx:134-157` | S | NEW |

## High Findings (grouped by area)

**Auth/Platform/Settings**
- Subscription expiry kabhi enforce nahi hota (`trialEndsAt/currentPeriodEnd` write-only; `checkLimit` sirf status string dekhta hai; `maxCompanies` kabhi use nahi) — expired trials indefinite access.
- SAML: signature ke alawa replay protection nahi, issuer empty ho to check skip, domain→company resolve `findFirst` nondeterministic; FE domain lowercase nahi karta.
- Cashfree webhook: amount/status check nahi, signature re-stringified body par, `===` compare, `notes contains orderId` se pehla subscription uthata hai, `JSON.parse(notes)` unguarded crash.
- Register bina company ke global/foreign "Admin" role fallback (`findFirst({name:'Admin'})` bina filter) — C-02 ko feed karta hai.
- Password reset sessions revoke nahi karta (purane 7-day JWT chalते रहते hain); kahin password policy nahi (minimum sirf onboarding me 6 chars).
- Tenant→client Subscription: clientId/planId ownership bina check, responses me `Client.password` hash wapas jata hai.
- Settings/company/SAML writes koi bhi authenticated user kar sakta hai — bank details, `accountingLockDate`, `enabledModules`, IdP entryPoint/cert sab badal sakte hain; `testEmailConfig` arbitrary `to` par tenant SMTP se asli mail bhejta hai (relay/spam).
- Role levels/modules kabhi validate nahi hote (`ACCESS_LEVELS` unused) — `'bogus'` level route checks pass karta hai par scope khaali milta hai; system-role edit protection Prisma extension ke "accident" par nirbhar hai.
- `checkProjectAccess/isProjectManager` kabhi permissions se grant nahi karte (permissions include hi nahi load hote + module naam `'Projects'` galat hai, asal `'Project'` hai).
- Plan-limit counting dhili: maxUsers = max(users, employees) alag-alag gino to 5+5 pass; storage uncounted signed copies; module-alias map asymmetric aur case-sensitive misses; `enabledModules` do jagah (plan vs Company field jo tenant likh sakta hai — do sources of truth).
- Email config partial POST omitted departments/secrets uda deta hai (merge sirf incoming keys par); payment empty secret clears stored secret; email retry attempts 0 reset karke backoff todta hai.
- `initializeCompanyDefaults` har country ke liye India statutory hardcode karta hai (US/UAE tenant ko PF/ESI/PT-Maharashtra milta hai), idempotent nahi, register tx ke bahar chalta hai (fail = user ban gaya token nahi), warning path dead hai (catch swallow karta hai).
- Platform revenue double-post race (`SUB-{orderId}` par unique constraint nahi) + currency kabhi convert nahi hota ($29 plan Cashfree par ₹29 charge).
- Email normalization inconsistent: register/login raw email (case-sensitive unique), invite/onboard/SSO lowercase — `User@X.com` register, `user@x.com` login nahi kar sakta, case-variant duplicates.
- `encryptPII` bina `ENCRYPTION_KEY` plaintext store karta hai bina kisi error ke (bank/PAN/Aadhaar asal me plain padhe hain aisi deploys par).

**HRMS**
- LOP apply-time par freeze hota hai, approval par recheck nahi — pending LOP double-count, approval par balance negative ja sakta hai.
- Cross-month/year leaves poori start-period me charge hoti hain (Dec29–Jan5 ka hissa Jan balances ko kabhi nahi lagta).
- Overlapping leaves detect hi nahi hote — ek employee ek hi din par do approved leaves le sakta hai.
- Sandwich rule edges bhi count karta hai (leading/trailing weekends), half-day flag multi-day par bhi 0.5 charge karta hai; dry-run preview asal charge se alag hai.
- Leave day-walk roster aur company offDays ignore karta hai (static shift Mon–Sat default) — rostered working Sunday chhootta hai, rostered off weekday phir bhi cut-ta hai. **[MC]**
- Monthly accrual `accrualStartMonth` aur joining date ignore karta hai — mid-month joiner ko poora rate milta hai.
- Probation quota path-dependent hai (hire-seed vs type-seed pro-rata alag), `probationEndDate` badalne par flag reset nahi hota (bonus kabhi dobara nahi fire hota).
- Night-shift checkout impossible hai (22:00–06:00 shift ka checkout IST midnight ke baad kal ki date par dhundhta hai → 404); late calc server-local time par hai. **[MC]**
- GPS omit karne se geofence/travel/IP teeno checks skip ho jate hain; `isMocked` client bharose par hai.
- Roster validator phantom pairs par reject karta hai (candidate se unrelated pair conflict par poori row skip + galat warning date); same employee/date duplicate batch me last-wins; validate→save TOCTOU race.
- Muster me exited employees gayab ho jate hain (purane mahine bhi), overlay `checkIn` presence par keyed hai isliye manual present ko leave overwrite karta hai.
- Employee list ka in-memory user join pagination todta hai (system-admins filter ke baad chhote pages, galat totalPages).
- Dept/position transfer par leave balances reconcile nahi hote — purani type ke balances encashable rehte hain.
- FnF math edges: tenure 365.25 float + floor, encashment saare saalon ke balances (current unearned samet) sum karta hai, `lastGross` draft payroll se bhi aa sakta hai, `noticeRecovery=0` hardcoded.

**Payroll**
- Statutory pehchan **component name se** hoti hai: seeded `Employee State Insurance` skip hi nahi hota (fixed amount + rule amount **double deduction**); US/GB/SG ke human names (`Social Security`, `National Insurance`) bhi exact-match fail karke double hote hain. Fix direction: `SalaryComponent.statutoryCode` field.
- Structured **TDS component double-count**: totalDeductions me fixed TDS bhi judta hai aur calculated TDS bhi — net salary payslip breakdown se kam, bulk journal unbalanced throw karta hai.
- Old-regime TDS slab bases **ganit se galat** hain (₹9L/12L/15L par −₹7,800 / +₹15,600 / +₹31,200 ke cliffs cess samet).
- New-regime slabs sahi hain lekin standard deduction dono regimes me ₹50,000 (FY25-26 me new ka ₹75,000 hai), ₹7L rebate par marginal relief nahi (₹1 zyada income = ₹15,600 tax), surcharge bilkul nahi (₹60L par ~₹1.43L/yr kam kata).
- TDS YTD scan calendar-year hai FY nahi; breakdown key naam match (`'TDS'`/`INCOME TAX`) se hota hai — `Tax Deducted at Source` naam wala component scan me miss hokar December me poora saala tax ek saath kat-ta hai. Apr joiner par ~₹31k zyada kat sakta hai (quantified audit me).
- Declaration kabhi `approved` status par jata hi nahi (koi setter code me nahi) → TDS hamesha default `new` regime; agar koi DB me haath se approve kar de to wo FY bina filter ke hamesha ke liye lagu ho jata hai.
- PF/ESI default **off** hain har jagah (schema, auto-create, seeds) — naye IN tenant par PF/ESI ₹0 kat-ta hai jab tak admin toggles dhoondh kar on na kare; same substring logic se **SG CPF bhi delete ho jata hai** (`cpf`.includes(`pf`)).
- Employer PF/ESI contributions compute hote hain phir **drop** — GL me EMP PF payable sirf employee half rakhta hai, ECR challan alag banta hai (₹29,400/yr/employee gayab IN capped case me).
- Process run: ~10 queries/employee sequential ek interactive transaction ke andar (~500 employees = ~5,000 queries), config/rules 2 baar fetch per employee; sequential rerun update kar deta hai lekin concurrent run duplicates/races (koi unique constraint nahi), reprocess paid ko wapas processed kar deta hai aur dusre posting path se double-post mumkin hai.
- `floor()` har jagah — systematic ek-disha drift (preview floor vs bulk-assign round ka fark bhi hai).
- Compliance exports stored values nahi, config se recompute karte hain — NCP hardcoded 0 (LOP employees full-wage file hote hain), ESIC days paid-leave exclude karte hain, sirf `epfo|esic` types hain.
- Retroactive runs aaj ke rules/FY25-26 slabs se bante hain (as-of date concept hi nahi; month=13 rollover validate nahi hota).
- Salary-component/structure controllers mass-assign + bina company filter writes (`data: req.body` companyId sametbadal sakta hai).

**Accounting/CRM**
- `deleteLedgerPostings` global-by-reference hai: `PAY-` refs payment UUID ke last-6 chars hain (birthday collisions par dusre tenant ki postings uda dega), reconciled check skip karta hai, drafts ke balances bhi revert karta hai.
- System posting non-atomic hai standalone paths par (delete→create alag) — crash par sent invoice bina posting reh jata hai, failures async paths par swallow hote hain isliye report bhi green dikhta hai.
- Invoice inclusive-tax rounding phantom discount book karta hai (₹100 example: 1p discount + GST overstated, har invoice par cumulative); discount plug asli billing errors ko discount expense bana deta hai, ulta error par posting throw karke **koi posting hi nahi** hota.
- Quotation→invoice **do endpoints diverge karte hain**: ek inclusive-tax kho deta hai aur lead-only quote par FK 500 deta hai; dusra idempotent nahi (double-click = duplicate invoices). Legacy scalar-tax quotes par tax poora drop ho sakta hai.
- Invoice number generation race: "race-safe" comment ke bawjood concurrent creates same number pick karke ek 500 deta hai (save se pehle sequence upsert).
- Razorpay webhook: company secret se link banta hai lekin verify **env secret** se hota hai (per-tenant webhooks kabhi verify nahi hote), HMAC re-stringified body par (raw body capture hai hi nahi), lookup galat identifier (order_id vs plink id). Koi gate `PAID` check equivalent amount compare nahi karta (Cashfree/PayPal verify bhi sirf status dekhte hain, amount/currency kabhi compare nahi).
- Verify/payment lookup cross-tenant hai (`gatewayOrderId OR transactionId` globally), overpay/negative amount guards nahi hain (manual payment balance se zyada ya negative bhi chalega → Debtors corrupt).
- Expenses fail-open auto-approve: band gaps `(1000,1001)` par 0 levels match = turant approved; naye tenant (configs hi nahi) par sab auto-approve; currency-blind thresholds ($600 ko ₹600 band); self-approval roka nahi gaya. Approved expenses kabhi GL/payout nahi hote (books understated).
- `markReconciled` bina company/permission check ke kisi bhi line ko reconciled mark kar sakta hai — victim ke journal edits block = cross-tenant DoS, aur wapas unmark ka endpoint hi nahi hai.
- Contract sign order toota hai: client sign pehle ho to status `signed` ho jata hai, company baad me content badal kar sign kar sakta hai (signature badle text par); public accept concurrent replay dono emails bhej deta hai.
- Lead convert dual endpoints: legacy wala permission/scope checks skip karta hai aur `convertedToClientId` kabhi set nahi karta (downstream quotation-convert loop 400), enhanced wala idempotent nahi (repeat call = duplicate Clients).
- Quotation reminder casing bug confirmed: `DAILY` store hota hai, scheduler `'daily'` compare karta hai → pehle reminder ke baad series khatm.
- Sales progress stub hai — `achievedAmount` kabhi update nahi hota, dashboard hamesha ~0%.

**Projects/Recruitment/LMS**
- Project financial masking bypass ×2: list endpoint raw `budget/actualRevenue` sabko deta hai; detail spread `...p` se `invoices[]` money aur `milestones[].amount` masked user ko bhi dikhte hain (FE milestones page render bhi karta hai). SOW PDF me bhi budget leak hota hai.
- Project sub-resources (notes/sprints/epics/milestones/documents create+update) par company check hi nahi, aur models me `companyId` hai hi nahi isliye Prisma extension bhi nahi bachata — cross-tenant plant/edit/delete + socket broadcast victim project me. `removeProjectMember` zero checks ke saath kisi bhi membership ko uda deta hai.
- Member self-escalation: `Project/update` holder khud ko manager/`canViewBudget=true` bana sakta hai, employee/team ids bina company check ke.
- Comments/history endpoints sirf authenticate par hain — non-member bhi kisi task ke comments padh/sakta hai likh sakta hai.
- Timer pause/resume/stop ownership check nahi karte — koi bhi user dusre ke timer ko stop karke apne naam timesheet bana sakta hai; concurrent startTimer duplicate running timers; resumeTimer dusre timers ke seconds kho deta hai (unbounded); 12h cap chupke se max billable draft bana deta hai (koi `capped` flag nahi).
- Automation webhooks SSRF: project settings/rule URLs par bina allowlist/timeout `axios.post` — `169.254.169.254` tak POST ja sakta hai jab task event fire ho. Email HTML injection task title/comment se system mail me jata hai. `TASK_REMINDER` conditions bypass karke direct execute hota hai (filters ignore).
- Recruitment: public candidate endpoint kisi bhi company me, kisi bhi job state par inject kar sakta hai (body companyId + job ids public API se harvestable; dup check sirf job diya ho tab). Interview/offer controllers me permission checks hain hi nahi — koi bhi authenticated role interview schedule, feedback, offer with salary bana/accept kar sakta hai; reschedule/get/scorecard bina company filter cross-tenant. Resume parse/match mocks production data overwrite karte hain (tags wipe ho jate hain). Kanban Hired dedupe email-keyed global hai (dusre tenant ka same-email employee is tenant me hire rok deta hai), atomic nahi.
- LMS: exam **brute-force oracle** — unlimited submissions, response me correctCount milta hai, ek-ek question vary karke jawab nikalo; lecture complete me enrollment check hi nahi (koi bhi student saare lectures complete mark kar de) — dono milkar certificate fraud. Student delete linked employee ka login bhi uda deta hai (shared User). Progress/certificate races, zero-lecture course par sirf exam pass = certificate. Role-name gating fragility + createExam/createLecture/enrollment foreign FK company-check ke bina accept karte hain.

**Documents/Portal**
- Public/portal responses **Company poora row + Client row** serialize karte hain (secrets Critical C-03 ka hi hissa) — quotation-public ka company select safe pattern hai, baaki sab jagah `company:true`.
- Document generation IDOR: template/employee/client lookups bina company filter, victim ki company adopt hoti hai — salary/CTC/GSTIN dusre tenant ki render ho sakti hai. Experience-letter par permission check hi nahi.
- Sign/review/publish workflow ke **koi state transitions guard nahi** hain — draft ko bina signature approve kar sakte ho, submitted ko wapas pending kar sakte ho, publish/sign cross-tenant by UUID hota hai. Audit trail meaningless hai.
- Raw HTML injection: template data values bina escape Chromium me jate hain (fake terms/bank details spoofing + external resource fetch), processed HTML staff preview me `dangerouslySetInnerHTML` se render hota hai (stored XSS). Certificate customFields vars ko override kar sakte hain (`certificate_no` tak).
- `getImageBase64` SSRF: koi bhi http URL backend fetch karke PDF me base64 embed karta hai — metadata endpoint tak (client-supplied signature strings bhi isi raaste jate hain).
- DOCX generation: user-uploaded docx template commands Node vm me JS execute karte hain (Document/create permission wala staff = potential RCE), multer limits hi nahi hain, LibreOffice conversion par timeout nahi.
- Certificate lifecycle bypasses: `updateCertificate` arbitrary status set kar sakta hai (issued→draft un-issue), revoked→issued resurrection, draft/revoked par PDF/email generate ho jata hai, list scope query-param se overwrite ho jata hai. Certificate number race (last+1 pattern, unique par 500/reuse risk).
- Portal document visibility zyada broad hai: saari statuses + storage paths client ko milti hain, staff drafts bhi; client staff project documents delete kar sakta hai; signed document download asal me unsigned original deta hai.
- Portal milestone/task approvals state-guard bina: koi bhi status `done/completed` kar sakta hai, completed ko reject karne par contradictory state, remarks description me append hote hain.
- Portal comment parent cross-task graft ho sakta hai + raw HTML staff UI me XSS + mention spoofing (members endpoint userIds deta hai).
- Public tokens: uuid entropy acchi hai lekin invoice tokens auto-send par **bina expiry** ban jate hain, signed PDF me live token print hota hai ("ID:"), har GET activity rows likhta hai, pay-link har call par naya pending Payment banata hai (idempotency nahi).
- Careers/portal-login spam surface: public candidates par captcha/rate-limit nahi (global 1000/15min/IP hi hai), portal login par authLimiter mount hi nahi (credential stuffing), duplicate email par portal login arbitrary pehla client row uthata hai.
- Multer document routes par size limit hi nahi; portal storage paths par company context set nahi hota isliye env S3 config use hota hai (tenant prefix segregation silently nahi lagta portal paths par).

**Shared Services**
- Email attachments sweep/retry par hamesha kho jate hain (EmailLog par attachment storage hi nahi; invoice PDF attachment retry par gayab).
- Resolve-email-config: company resolve na ho to **pehli company DB se** uth kar uske credentials se mail jata hai — sahi tenant ki BAHAAR jata hai (wrong tenant identity se mail).
- Scheduler jobs unlimited loads karte hain (invoice reminders saare sent/partial + items dates filter JS me), failures sirf console.error (koi run-record/alert nahi), 32-bit lock hash collisions future keys par job starve karenge.
- Currency miss par: bina timeout ke external fetch + ~160 upserts user request ke andar (extension audit samet), fail ho to silent `1.0` rate — financial correctness hazard.
- Bulk import request ke andar sequential per-row writes (10k rows = minutes tak request hold, koi job/cancel/row-cap nahi); attendance import saara historical load karta hai bina date filter.
- Storage: har file op par naya S3Client + company query; `getFileBuffer` poori file memory me; signed URLs kabhi use nahi hote (public bucket assumption + legacy `/uploads` ACAO:* static).
- Audit double system: Prisma extension audit + `logAction` (awaited, companyId hamesha null isliye invisible) + direct creates — ek action par 2–3 rows, up to 2× write load; extension audit tx commit se pehle fire hota hai (rollback par phantom rows).
- 12 jagah `new PrismaClient()` — 12 extra connection pools, tenant extension bypass (security sweep ne bhi ginne hain: permission, asset, candidate, email-template, exam, interview, job-opening, kanban, leave-carry-forward, lecture, offer, quotation-template).

**Frontend**
- `useAuth` profile storm (C-23) ke alawa: socket reconnects `user` object identity badalne par; permission flicker har navigation par.
- Zero code-splitting: `next/dynamic`/lazy 0 jagah — Lexical editors 14 pages par statically bundle hote hain (list pages par bhi), dashboard teeno views (Recharts samet) har user ke liye, TaskDetailModal 1216 lines static.
- Fetch-all-then-compute: dashboard 8 calls limit 500/200 par aggregate client me (500 se zyada rows silently gayab), invoices list date/overdue filters client-side (200 limit ke baad ke results gayab), client detail counts 1000-limit fetches se, employees/students/enrollments/leads fetch-all + in-memory filter.
- Dead/broken libs naye mile: `cms.ts` poora dead hai (backend mount hi nahi), `subscriptions.ts` contract theek par 0 importers, `leads.ts`/`policies.ts` 0 importers, performance cycles wrappers missing. Upar se documented tickets/sales/document-templates duplicates.
- Project permission matrix `manager`/`lead` roles ko define hi nahi karta — project manager ko apne project ke tabs hi nahi dikhte (sirf Overview); non-members ko viewer default milta hai isliye shell khul jata hai kisi bhi authenticated user ke liye.
- 6 superadmin pages par **client-side gating zero** — direct URL page render karta hai, data backend rokta hai lekin UX/spinner/toast aata hai; students bhi LMS admin pages direct URL se mount karke fetch-alls chala sakte hain.
- Socket double delivery: provider toast + NotificationCenter dono `notification` handle karte hain; center cleanup `socket.off('notification')` provider handler bhi hata deta hai (remount ke baad toasts band); 30s polling hamesha chalti hai (~120 req/hr/tab), har notification par naya AudioContext.
- A11y: Dialog me focus trap/initial-focus/return nahi, Drawer me Escape hi nahi, poore app me sirf 14 `aria-label`, icon-only controls unnamed, kanban boards sirf drag-and-drop (keyboard alternative nahi).
- Validation asymmetry: FE zod sirf 3 files me, BE `validate` middleware 0 routes par — FE strictness direct API se bypass, dono client schemas drift karenge.
- Dates: moment sirf 1 page ke liye (5.2M dep), baaki date-fns browser-timezone me format hote hain, `lib/locale.ts` dead+broken hai (0 importers, relative fetch 404), tenant timezone display me apply hi nahi hota.
- Money formatting: do `useCurrency` (3 pages dusri wali use karte hain), inline ₹ clones, hardcoded ₹ literals (exit page FnF, offer salary) — non-INR tenants ko ₹ dikhega.
- 11 dead components mile (Layout/KanbanBoard ke alawa CRM modals, InvoiceFilterBar/EmptyState, DropdownMenu, Tabs), `@react-pdf/renderer` declared par 0 imports, do DnD libs, raw `<img>` 23 jagah (next/image 0 uses).

## Multi-Country Matrix (consolidated)

Verdict per country: **IN = aadha chal raha hai · US = coincidence se partial · GB = broken · AE = galat population par · SG = broken by default.**

| Dimension | IN | US | GB | AE | SG |
|-----------|----|----|----|----|-----|
| Social/PF | PF/ESI arithmetic sahi par **default-off** + name-matching double-count risk | Social Security galat wage-base (basic), ceiling monthly apply (inert), 2024 constants 2025 rule par | NIC flat-rate galat shape (threshold/UEL band nahi) ~35% zyada kat-ta hai | Social 5% arithmetic sahi par **har employee** par (nationality filter nahi — expats bhi) | CPF galat base (basic vs gross) + `cpf` substring se PF toggle CPF uda deta hai |
| Income tax | New slabs sahi, par std-deduction stale (₹50k vs ₹75k), marginal relief/surcharge nahi; old slabs discontinuous; declaration approval chain dead | Federal annual brackets monthly gross par flat — galat numbers | PAYE annual slabs monthly par flat: £5k/mo par £0 (sahi ~£953/mo) | Income tax nahi ✓ par Indian TDS machinery phir bhi chalti hai (aksar inert) | No SG tax seeded; Indian TDS chalta hai (SGD magnitudes par aksar inert) |
| PT/Local | PT ₹0 (object-vs-array) — Critical C-19 | State tax/FUTA/SUTA kuch nahi; `ptState` default Maharashtra sab countries par pass hota hai | Local tax n/a; Indian TDS judta hai | — | CPF hi local charge (galat base) |
| Tax posting (GL) | DEFAULT COA par works; IN-template par input tax codes (2203-2205) GST summary miss karta hai; TDS payable 2203 vs 2300 split | "Sales Tax" 2200 coincidence se sahi account par, lekin input/return flow nahi | VAT 2200 par jata hai jo template me **PAYE Payable** hai — galat | VAT 2200 = **Social Security Payable** — galat | GST 2200 = **CPF Payable** — galat |
| Debtors/Bank | 1200/1001 sahi | 1200 = Prepaid Expenses (AR 1010 hai) — saari postings prepaid me | 1200 = Prepayments — galat | 1200 = Prepaid — galat | 1200 = Prepaid — galat |
| Reports | GST summary DEFAULT par works (B2B GSTIN heuristic), template par toota; aging gross buckets | GST-labelled reports nonsense; AR aging khaali (name-matching 1010 zero-postings) | Same nonsense; VAT return nahi | Same; 5% VAT return/TRN nahi | Same; GST F5 nahi, B2B GSTIN-length par hi |
| Currency | INR native ✓ | GL invoice-currency amounts unconverted post karta hai; report PDF INR hardcoded; Cashfree hardcoded INR (USD invoice ₹ charge) | USD force hota hai template apply par (GBP hona chahiye) | USD force (AED hona chahiye) | USD force (SGD hona chahiye) |
| Compliance export | EPFO ECR + ESIC CSV hain par recomputed (config se, actuals se nahi), NCP=0 | Kuch nahi (controller sirf epfo/esic) | Kuch nahi (no FPS/P45) | Kuch nahi (no WPS file) | Kuch nahi (no IR8A/board file) |
| Defaults/engine | Company defaults USD currency + India country + Kolkata TZ ka mishmash; register INR force karta hai; `initializeCompanyDefaults` har country par Indian statutory likhta hai; non-IN rules sirf **manual unwired** `seed-rules.ts` chalane par aate hain (kabhi na chale to zero rules) | | | | |

**Multi-country ka asal matlab aaj:** schema aur templates country-aware hain (StatutoryRule effective-dated + company override, COA templates per country, Currency/ExchangeRate tables), lekin **calculation aur posting engines India-locked hain** — tax names CGST/SGST/IGST par map hote hain, account codes 1200/2200 hardcode hain, TDS sirf Indian slabs, compliance sirf IN. Country badalne par system "India system with different labels" behave karta hai, sahi country system nahi.

## Performance — Ranked Bottlenecks (impact × effort)

| # | Bottleneck | Evidence gist | Effort |
|---|-----------|---------------|--------|
| 1 | Cron lock tx ke bahar kaam karta hai + 60s cap (C-21) | jobs orphan/concurrent at scale; accrual 60s me fit nahi | M |
| 2 | Email triple-processor race (C-20) | duplicate sends, attempts burn | S–M |
| 3 | Production me har query log + per-mutation audit write | 2× write load, log IO ∝ query rate | S |
| 4 | Payroll run ~10 queries/employee ek tx me | 500 employees ≈ 5,000 sequential queries | S (hoist) |
| 5 | PDF sync Gotenberg 30s × N sequential (batch send, scheduler) | 20-invoice batch minutes tak request hold | M |
| 6 | Har request par auth: 2 DB round-trips + JWT 2 baar verify, zero caching | fixed tax har request par | S–M |
| 7 | Composite indexes missing (companyId+status/date/deadline patterns) + trigram nahi (`contains` search 76 sites) | tenant slice seq-scans, scheduler queries unindexed | S / M |
| 8 | Per-file-op naya S3Client + company query; letterhead/logo har PDF par refetch | per-PDF overhead + memory | S |
| 9 | Currency miss = sync external fetch + ~160 upserts request ke andar | seconds + 160 writes pehli miss par | S |
| 10 | Bulk import request ke andar sequential rows | 10k rows = minutes, no cancel/job | M |
| 11 | Frontend: no data cache (profile storm C-23), zero lazy loading, fetch-all caps | har mount refetch, bundle weight | M–L |
| 12 | 12 extra Prisma pools (rogue clients) | connection exhaustion risk | S |
| 13 | Dead deps (backend: bcrypt, sharp, libreoffice-convert, express-validator, zod-only-dead; frontend: moment 1-file, react-pdf 0-use, dusri DnD lib) | install/image weight | XS–S |

**Pehle measure karo** (audit ka hissa, numbers abhi nahi hain): pg_stat_statements + slow log >100ms, `EXPLAIN ANALYZE` top queries par (invoice list, task board, search, audit list, 3 scheduler queries), per-route query counts (payroll batch + invoice batch sabse upar honge), email processor collision counts, cron duration/error table, Gotenberg latency by caller. Bina measurement ke index/cache decisions mat lo — roadmap Phase C me instrumentation hoga.

## Systemic Themes (best-practice gaps jo har jagah repeat hote hain)

1. **"By-id bina company check" pattern** — C-05/06/07/11/15/16/17 + documents/project sub-resources/timers/interviews: sabse bada single theme. Ek shared `assertCompanyScope` helper + har handler me company-where fix isey khatm karta hai. Extension sirf `companyId` wale models ko bachata hai — bina-companyId models (Task, ProjectNote, Sprint, Payroll, Payment) aur apne-`PrismaClient` wale 12 controllers bilkul exposed hain.
2. **Naam se pehchan (stringly-typed systems)**: statutory deduction component *name* se, role *name* se Super Admin, student role *name* se gating, tax account *name* match se (CGST/SGST/IGST/Sales Tax) — rename/relabel par chupke se toot jata hai. Code/flag-based identity chahiye har jagah.
3. **Dual systems**: do audit systems, do payroll posting paths, do lead-convert, do quotation-convert, do exit flows, do subscription concepts, do `useCurrency`, do DnD libs. Har dual me ek "sahi" aur ek "bina guard wala" hai — purane ko delete karna roadmap ka kaam hai.
4. **Non-atomic money/leave writes**: status + balance/posting alag steps, crash/race par drift — leave transitions, accrual, invoice re-posting, platform revenue, certificate numbering, employee hire — sab ek hi pattern: pehle transaction/atomic claim, phir logic.
5. **Fail-open defaults**: plan module gate (null par allow), expense auto-approve (config na ho to approve), PII encryption (key na ho to plaintext), currency rate (fail ho to 1.0), PF/ESI toggles (default off par deduction gayab), webhook secret empty ho to HMAC('') forgeable. Secure-by-default ulta hai aaj.
6. **Silent failures**: `.catch(console.error)` har jagah (automation, audit, scheduler, email async postings) — failures dikhte nahi, reports green rehte hain jab asal posting fail ho chuki hoti hai. Observability (run-records, metrics, alerts) kahin nahi hai.
7. **Apne PrismaClient islands**: 12 jagah alag client = tenant scoping + auto-audit bypass + pool fragmentation. Ek client rule enforce karna chahiye (lint/grep gate preflight me jud sakta hai).
8. **Validation asymmetry**: FE zod 3 files me, BE validate middleware 0 routes par — dono taraf alag strictness, direct API sab bypass karta hai. Aur mass-assignment (`req.body` seedha update) 5+ jagah.
9. **Config secrets plaintext JSON me + payloads me** (C-03): Company.emailConfig/paymentConfig/storageConfig/ssoConfig DB me bhi plain, API responses me bhi plain, audit log me bhi plain. Encryption-at-rest + masked responses dono chahiye (masked GETs already hain settings me — baaki jagah bhi wahi pattern).

## Improvement Roadmap

### Phase A — Quick wins aur garambh fixes (roz ke risk band, mostly S effort)
| # | Item | Findings | Effort |
|---|------|----------|--------|
| A1 | `inviteUser` ko permission-gated karo, role allowlist (system roles kabhi invite se nahi), temp password response se hatao, seat-check fail-closed | C-01 | S |
| A2 | Employee/role assignment par ownership checks (`roleId` caller ki company ka + non-system), register Admin fallback fix (`isSystem` filter), role naam "Super Admin" banane par rok tenant roles me | C-02, C-15 | S |
| A3 | Secrets strip karo: login/profile/company/public/portal responses me `select` allowlists (quotation-public wala safe pattern copy karo), Client.password kabhi serialize na ho, audit redaction me `*Config` JSON keys bhi | C-03 | S–M |
| A4 | `GET /api/automation/*` triggers par auth + POST (ya cron secret), portal login par authLimiter | C-08 | S |
| A5 | Systemic company-scope sweep: listed by-id handlers me `{id, companyId}` (quotations/leads/employees FnF, project sub-resources + removeProjectMember, timers ownership, interviews/offers, documents template/employee lookups, salary-component mass-assign, contract service companyId pass) | C-05(part), C-06, C-11, C-15, C-16, C-17, Projects H | M |
| A6 | Portal sign ownership (`clientId` check service me), contract PDF auth, invoice by-id public routes hatao/gate karo, editor-asset proxy auth+scope | C-07, C-22 | S |
| A7 | Journal create guards: accounts ∈ company, system-ref reject, ≥2 lines/>0 validation — update wale guards create par bhi | C-05 | S |
| A8 | Contract service: companyId har jagah pass, editable fields whitelist (status/signatures PUT se kabhi nahi), sign ordering (company pehle ya dual-status) | C-06 | S |
| A9 | Payment verify: company-scoped lookup + amount/currency compare har gateway par; webhooks raw-body + fail-closed secret + timingSafeEqual; Cashfree INR-hardcode country-currency se | C-04 | M |
| A10 | Leave quick fixes: reject-from-approved restore, overlap detection, approval tx + conditional transition, admin-assign target checks | C-09*, C-10, C-11 | S–M |
| A11 | Payroll: approve journal ya delete karo ya bulk builder reuse karo (ESI account samet, other→credit); TDS component ko skip-set me daalo; PT rule-service unwrap (object→state array + Infinity normalize + ptState pass); PF/ESI seed defaults ON (IN) + toggle exact-code (`pf\|epf`, CPF safe) | C-18, C-19, Payroll H | S–M |
| A12 | settings/company/SAML writes par `checkPermission('Company','update')` jaisi guards; `updateUser` company guard; `testEmailConfig` arbitrary-to rok | Auth H | S |
| A13 | Frontend quick: LMS hooks violation fix, superadmin pages gating, project matrix manager/lead rows, socket single-handler + `off` ref, dead libs/components delete (`cms`, `tickets`, `sales`, 11 components), `@react-pdf/renderer` + moment deps hatao (date-fns localizer) | C-24, FE H | S |
| A14 | Query logging production me band (`log: ['warn','error']` prod), dead backend deps prune (bcrypt/sharp/libreoffice-convert/express-validator) | Perf #3, #13 | XS |
| A15 | Committed secrets/Dumps git se hatao: `archive/db_backup.sql` aur `backend/backup_*.sql` gitignore/history-plan, seed default password env-based, uploads git se bahar | Sec H6 | S (M agar history rewrite) |
| A16 | Email atomic claim quick version (single processor ya claim-update) | C-20 | S |

### Phase B — Structural fixes (system sahi banna, M effort)
| # | Item | Findings |
|---|------|----------|
| B1 | Leave engine sahi karo: har transition atomic tx me conditional update se, LOP approval-time recompute, cross-month/day split, roster+offDays precedence, accrual/probation tx per employee, carry-forward correct math + idempotency, single seeding function, balances display ek hi formula | HRMS C-09..14, H x6 |
| B2 | Payroll engine sahi karo: `SalaryComponent.statutoryCode` field (name-matching khatam), TDS FY-window + stored `Payroll.tdsAmount`, old slabs bases fix + std-deduction ₹75k new regime + marginal relief + surcharge (year-keyed table), declaration approve transition + FY filter, employer contributions persist + journal lines, unified posting (ek builder), statuses `processed→posted→paid`, `@@unique(employee,month,year)` + atomic upsert, process loop hoist (~10→~3 queries/employee) + chunked tx, compliance exports stored actuals se + dedupe, as-of-date rules | Payroll F1–F20 |
| B3 | Accounting posting-account mapping by **role** (Debtor/TaxPayable/Bank…) per country template — hardcode 1200/2200 khatm; template apply par country currency sahi (GBP/AED/SGD); GST/VAT report tax-role based (name-matching khatm); aging FIFO allocation; `markReconciled` scope+permission+unmark; expense GL posting on approval + fail-closed bands + self-approval rok; invoice numbering atomic (sequence increment tx ke andar); quotation→invoice ek hi convert service (idempotent); payment overpay/negative guards | Accounting H |
| B4 | Company-scope helper + lint-level enforcement: shared `assertCompanyScope`, apne-PrismaClient 12 jagah khatm (shared extended client), mass-assignment allowlists (invoice/contract/salary-component), FE↔BE contract tests kuch critical routes par (documents publish, tickets reply, profile update) | Theme 1/7/8 |
| B5 | Frontend data layer: `AuthProvider` context (profile storm khatm C-23), ek role-normaliser + ek bypass list (`can/getScope/Sidebar/project`), server-side stats/pagination (dashboard, invoices filters, client counts), `useCurrency` ek karo + ₹ literals saaf, validation ek jagah (BE `validate` wire karo ya shared zod) | FE C-23, H |
| B6 | Scheduler/email sahi karo: session-level lock sahi connection par, run-record table (job/duration/rows/error), email attachments S3 par persist (retry safe), first-company fallback khatm (companyId required, fail loud), dual audit band karo (extension hi rakho, `logAction` call sites hatao ya companyId fix) | C-20/C-21, SVC H |
| B7 | Multi-country engine design (implementation se pehle): rule shape extend (`wageBaseType`, `period monthly/annual-cumulative`, marginal slab evaluation tax rules ke liye, GB NIC two-rate shape, CPF age bands, AE nationality filter), country evaluator plugins, fiscal calendar config (Apr–Mar vs calendar), compliance exporters per country (FPS/WPS/IR8A — alag workstream), locale/timezone `Company.timezone` se drive karo (stub hatao), seeded constants current statutory tables se refresh | Payroll F10/F17/F18, MC matrix |
| B8 | Document engine hardening: har data value HTML-escape + function replacers, DOCX JS commands band + multer limits + conversion timeouts, sign/review transition table + company scoping, certificate sequence table (InvoiceSequence pattern) + lifecycle guards, public token default expiry + printed token hatao, portal document visibility rules (sirf final docs client ko) | Docs H/M |
| B9 | Public surfaces hardening: careers captcha/honeypot + company-from-job derivation + (company,email) dedupe, portal login throttling per-account, invoice/quotation public idempotent pay-link, analytics writes dedupe/rate-limit | Docs M, Recruitment H |
| B10 | Subscription/platform sahi karo: checkout dedicated table (company/plan/amount/currency/orderId indexed), expiry enforcement (`authenticate`/`checkLimit` date-aware + nightly expire job), webhook raw-body + PAID/amount checks, revenue unique `(companyId,reference)` + currency conversion, `initializeCompanyDefaults` country-gated + idempotent + tx ke andar | Auth H x5 |

### Phase C — Advanced / super-fast / lite (measure → optimize)
| # | Item | Findings |
|---|------|----------|
| C1 | Instrumentation pehle: pg_stat_statements + slow-query log, per-route query counts, email collision counters, cron run table metrics, Gotenberg latency by caller — phir EXPLAIN-driven index decisions | Perf measure-first |
| C2 | Indexes: composite `(companyId,status/date/deadline)` hot patterns par (invoice, task, employee probation, audit, notifications, EmailLog sweep), `pg_trgm` GIN `contains` search columns par | Perf #7 |
| C3 | Caching: permissions short-TTL ya token versioning, company config memo (invalidated on save), S3Client memoize, letterhead/logo base64 cache, rendered PDF cache by content hash, currency daily cron + memory cache + loud fail (silent 1.0 khatm) | Perf #5/#6/#8/#9 |
| C4 | Async everything: PDF+send queue (email outbox reuse), batch send bounded concurrency, bulk import job (streaming parse + createMany chunks + progress), payroll run queue/chunked tx | Perf #5/#10 |
| C5 | Frontend lite: `next/dynamic` editors/charts/modals, React Query (cache/dedupe/invalidate) AuthProvider ke baad, server pagination har jagah, `next/image` previews ke liye, socket slim payloads + auth (portal-team prerequisite bhi), 30s polling sirf disconnect par | FE H, Perf #11 |
| C6 | DB perf: query logging prod off (A14), audit writes batched/queued + large payload stringify band, getFileBuffer streaming/size-guard, `authenticate` ek query (company include) + duplicate JWT verify khatm | Perf #3/#6/#8 |
| C7 | Deployment lite: dead deps prune (A14) ke baad image-size check, `output:'standalone'` prod path verify, frontend build me lint/type errors gate ON (ignore flags hatao) jab codebase ready ho | FE M |
| C8 | Observability: cron run records + failures alert, audit completeness checks, slow-query alerts — "silent failure" theme khatm | Theme 6 |

## Portal Team Feature — Implementation Sequence (Phase 2, is report ke baad)

**P0 — Prerequisites (Phase A se, bina inke team feature unsafe hoga):** A1/A2 (invite/role hardening — team invite bhi wahi pattern), A3 (secrets strip — members portal payloads par inherit honge), A6 (sign ownership), token type-claim design, `authenticateClient` me company context set karna (storage prefixing bhi fix hoga). Socket auth (C-8/B) bhi isse pehle ya saath me.

**P1 — Identity layer:** `ClientTeamMember` model (company, client, name, email per-client-unique, password hash, status invited/active/disabled, invitedBy, lastLogin) + migration; portal login Client **ya** member resolve kare (company-aware); member invite by email (temp password mail — existing client-create pattern) ya set-password link — ek choose hoga plan me; member password-reset flow (aaj portal reset hai hi nahi). Duplicate-email ambiguity (`findFirst` bina order) pehle fix.

**P2 — Authorization resolver:** `accessibleProjectWhere(actor)` helper — main client ⇒ `clientId = X` (sab projects), member ⇒ `ProjectClientMember` rows; har portal handler ke ~15 hard-coded `project.clientId` checks is resolver par migrate. Roles per project: manager/member/viewer + flags (`canManageTasks`, `canReviewMilestones`, `canUploadDocuments`, billing default hidden).

**P3 — Collaboration joins:** `ProjectClientMember` (project membership) + `TaskClientAssignee` (task assignment), `TaskComment.clientMemberId`, `TaskHistory.clientMemberId` (actorType `client_member`); portal task create/update me `clientAssigneeIds`; staff task UI payloads me member assignees; milestone review role+state guard ke saath.

**P4 — Surfaces:** staff side project members page me "Client team" section (add/remove/role, backend endpoints company-checked); portal me main-client-admin ke liye Team settings page (invite/disable/remove members, members ke liye project assignment view); member login same portal pages par (project list member projects hi dikhayega); documents member-uploaded actor column + visibility (sirf final docs members ko bhi).

**P5 — Notifications:** pehle email (task assigned to member → member email; existing mail service works) + portal task board me "assigned to me" filter. In-app member notifications (polymorphic `Notification` recipient ya alag table) Phase 2.5.

**P6 — Tests/gate:** TC-POR-* update (team invite/login, manager/member/viewer permission matrix, cross-project isolation: member dusre project ka task dekh hi nahi sakta, main-client admin billing sirf), preflight green, is audit ke Phase A items regression tests ke saath.

**Bottom line:** portal team feature ek naya identity + authorization layer hai, chhota extension nahi — lekin existing portal ownership checks consistent hain, isliye ek resolver + actor-aware middleware (jo company context bhi fix karta hai) zyadatar blast radius cover karta hai. Sabse bada naya kaam: identity lifecycle (invite/reset/login disambiguation), member task assignment, aur member notifications.
