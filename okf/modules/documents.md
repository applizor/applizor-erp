---
type: Module
title: Documents, PDFs, Certificates & Letters
description: Do live PDF generation paths (HTML→Gotenberg Chromium, DOCX→LibreOffice), letterhead tri-modal system, sign/review workflow, certificates registry, experience letters, 5 parallel template systems aur dead engine.
tags: [documents, pdf, gotenberg, letterhead, certificates, templates]
timestamp: 2026-12-11T00:00:00Z
---

# Documents

## Purpose

Kisi bhi template se PDF banana (invoice/quotation/contract/payslip/offer/SOW/experience letter/
certificate) company letterhead ke saath, store karna, sign-upload aur review workflow ke saath —
aur certificates ka alag registry (issue/revoke/email).

## Frontend

- `/documents` Document Hub: template CRUD inline (`/document-templates`), preview, generate-from-template (blob), generate-instant (blob) ⚠️ `handleSaveAndIssue` `POST /documents` call karta hai — **aisa route nahi hai** (asal create `/documents/publish` hai, save fail hoga).
- `/documents/templates`: template upload UI multipart `name/type/letterheadMode/file` bhejta hai — backend `createTemplate` sirf JSON content fields leta hai ⚠️ (file ignore hoti hai).
- `/documents/test`: dev harness page (`POST /documents/generate` docx→PDF) production tree me shipped hai.
- `/my-documents`: employee self-service alag API (`/employee-documents`, 5MB client limit) — generation engine se alag.
- `/hrms/certificates/**`: certificate list/new/[id]/edit — issue/revoke/generate-pdf/download/send-email actions.
- `/settings/certificate-templates`: editor page ⚠️ `{{recipientName}}` camelCase advertise karta hai jabki backend snake_case render karta hai.
- Libs: `lib/api/documents.ts` (multipart shape) aur `lib/api/document-templates.ts` (JSON shape) — **dono ek hi endpoint par alag-alag shapes** ke saath aaye hain; asal backend JSON wala hai.

## Backend — Do Live Paths + Ek Dead

| Path | File | Mechanism |
|------|------|-----------|
| **HTML → PDF (live main)** | `pdf.service.ts` `PDFService` | `[BRACKET]` token case-insensitive global replacement (DATE, COMPANY_NAME, EMPLOYEE_NAME, DESIGNATION, DEPARTMENT, dates, SALARY/CTC INR formatted, SIGNATURE…) → Gotenberg Chromium `POST {GOTENBERG_URL}/forms/chromium/convert/html` (30s) → optional letterhead overlay. Hosts: generateGenericPDF, Quotation/Invoice/SignedQuotation/Contract/Payslip generators |
| **DOCX → PDF (legacy live)** | `document.service.ts` `DocumentGenerationService` | `docx-templates` `{{data}}` fill → Gotenberg `/forms/libreoffice/convert` (default URL **:8000** yahan, everywhere :3000 ⚠️ inconsistency). `applyLetterhead` pdf-lib overlay method defined hai par **kabhi call nahi hota** |
| **Dead engine** | `document.engine.ts` + `backend/templates/*.docx` | docxtemplater+pizzip, zero imports — chhoona mat,sirf record ke liye yahan hai |

Certificate PDF generation certificate.controller ke andar **inline re-implemented** hai (PDFService bypass): snake_case vars → template ya default HTML → Gotenberg Chromium direct → storage upload `certificates/<CERTNO>_<ts>.pdf` (purana pdfPath delete), letterhead overlay nahi, margins Company se.

Letterhead system (`pdf.service.getBackgroundCSS` + `overlayBackdrop`):
- Image letterhead/continuation → CSS `@page` / `@page:first` backgrounds (margins Company.pdfMargin* fields: top 180, continuationTop 80, bottom 80, left/right 40).
- PDF letterhead/continuation → pdf-lib page-backdrop overlay: page1 = letterhead (fallback continuation), baaki pages = continuation (fallback letterhead). Error par plain content PDF return.
- Offer letters `useLetterhead:true` force karte hain. Experience letter tabhi jab `company.letterhead` set ho.
- ⚠️ Template-level margins (`DocumentTemplate.pdfMargin*`) controller `data.*` par copy karta hai par `getBackgroundCSS` **Company** fields padhta hai — template margins HTML path par ineffective lagte hain.

## Routes & Controllers

Mounts: `/api/documents`, `/api/document-templates` (route `checkPermission(DocumentTemplate)`), `/api/certificates`, `/api/employees/:employeeId/experience-letter` (employees mount par dusra router).

- `document.routes`: GET `/health` (public), POST `/generate` (docx upload+plan-limit → stream PDF, koi DB record nahi), `/generate-from-template` (HTML template → stream), `/preview` (HTML JSON), `/publish` (PDF generate karke storage upload → Document `draft|pending_signature`, workflow signature_required), `/:id/publish`, `/:id/sign` (signed upload → submitted), `/:id/review` (approved/rejected + owner email), PATCH/DELETE `/:id`, POST `/upload` (raw upload → submitted/standard), `/generate-instant` (raw HTML body → stream).
- `document.controller` helpers: buildDocumentContext (employee/client/company + bracket map incl. signature/logo base64, client fields), getTemplateReplacements.
- `document-template.controller`: create JSON-only (name/type/content/variables + 5 margin ints; uploaded file/`filePath` ignore — isiliye DOCX filePath branch API se unreachable hai jab tak koi upload endpoint use set na kare), list active, by-type, update, soft delete.
- `certificate.controller` (855 lines): templates CRUD (delete deactivate hota hai agar certs reference karte hain), certificates CRUD paginated (student role apne par forced, non-all scope apne employee par), create draft, update (revoked blocked), delete (issued blocked, PDF delete), issue/revoke (remarks `[REVOKED]` prefix), generate-pdf (store), download (store se stream), send-email (PDF attachment, emailSentAt set). Number `CERT-<year>-NNNN`, default templates course/internship/experience/custom.
- `experience-letter.controller`: hardcoded Times HTML (DOJ/exitDate ya N/A), generic PDF stream — **FE caller zero**, certificate experience-type ka duplicate concept hai.

## Prisma Models

`DocumentTemplate` (company, type, **content HTML** ya legacy filePath docx, variables[], pdfMargin* optional, isActive) · `Document` (multi-FK client/invoice/employee/project/task, filePath required, status default `approved` ⚠️ schema default, workflowType standard/signature_required, signedFilePath, version, rejectionReason) · `CertificateTemplate` (content `{{snake_case}}`, type course/internship/experience/custom) · `Certificate` (certificateNo global unique, recipientType employee/candidate/student — candidateId indexed par **relation nahi** ⚠️, flattened polymorphic subtype fields, status draft/issued/revoked, pdfPath) · `Company` letterhead fields (`letterheadDoc` declared par unused hai) · `EmailTemplate` (platform-services)

## 5 Template Systems (confusion yahanhi se hai)

1. `DocumentTemplate` — HTML `[BRACKET]` + margins (+legacy docx filePath)
2. `CertificateTemplate` — HTML `{{snake_case}}`
3. `ContractTemplate` — plain content CRUD (crm-sales)
4. `QuotationTemplate` — JSON items blueprint (crm-sales)
5. `EmailTemplate` — email subject/body `{{key}}` (platform-services)

Har ek ka apna render path hai — naya template feature banate waqt pehle decide karo kaunsa system, mix mat karo.

## Key Flows

1. **HTML generate**: template banao (content) → preview ya generate-from-template (stream, no record) ya publish (record + storage + draft/pending_signature) → employee signed PDF upload (`submitted`) → HR review approve/reject (+email) → storage se serve.
2. **DOCX generate**: uploaded .docx + JSON data → fill → LibreOffice convert → stream `generated.pdf` (record nahi banta is path par).
3. **Certificate**: create draft → issue → generate-pdf (store) → download ya email (attachment). LMS exam pass par auto-issued bhi hota hai (lms dekho).
4. **Payroll/invoice/quotation PDFs**: sab PDFService.generate* paths se, letterhead Company settings se.

## Gotchas

- FE↔BE mismatches: Documents hub save (POST /documents nahi hai), templates page multipart→JSON endpoint, certificate settings page camelCase placeholders (backend snake_case — unknown keys literal reh jate hain).
- Gotenberg default URL inconsistency: pdf.service/engine/certificates `:3000`, document.service `:8000` — docker me theek chalega, host par ulta confusion hoga. `GOTENBERG_URL` hamesha set rakho (required hai waise bhi).
- `libreoffice-convert` dependency installed hai par scanned services me unused hai.
- `contract.service.ts` PDFService import karta hai par kabhi call nahi karta (PDF generation contract.controller me hai).
- Document schema default status `approved` hai — employee-documents upload isiliye approved-asli me jata hai jabki documents workflow submitted use karta hai (hrms dekho, teen upload paths ek hi model par).

## Related

- [payroll.md](./payroll.md) (payslip PDF) · [accounting.md](./accounting.md) (invoice/quotation PDF) · [crm-sales.md](./crm-sales.md) (contract/quotation templates) · [lms.md](./lms.md) (auto-certificate) · [platform-services.md](./platform-services.md) (email templates, storage)
- Test cases: TC-DOC-* in `../test-cases.md`
