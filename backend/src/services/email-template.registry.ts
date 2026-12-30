/**
 * Email template registry (D11-B1).
 *
 * Single source of truth for every company email template type: type keys,
 * editor labels, categories, status (active vs reserved), the closed set of
 * allowed `{{variables}}` with preview samples, preview theme metadata and the
 * default template content.
 *
 * Consumers:
 * - backend renderer/resolver (`email.service.ts`, D11-B2)
 * - settings API `/api/settings/email-templates` (D11-B3)
 * - onboarding/bootstrap default seeding (D11-B5)
 * - frontend variable palette via `GET /types` (D11-F*)
 *
 * Contract frozen by `docs/superpowers/specs/2026-12-18-email-template-editor.md` §3.
 */

export type TemplateCategory = 'Finance' | 'Sales' | 'Legal' | 'Recruitment';
export type TemplateStatus = 'active' | 'reserved';

export interface TemplateVariable {
    /** Placeholder key, e.g. "clientName" (used as `{{clientName}}`). */
    key: string;
    /** Human label for the editor palette. */
    label: string;
    /** Sample value used by the preview when the admin supplies no value. */
    sample: string;
}

export interface TemplateTypeMeta {
    /** Stored in `EmailTemplate.type`. */
    key: string;
    /** Editor label. */
    label: string;
    category: TemplateCategory;
    /** reserved = no sender consumes it yet. */
    status: TemplateStatus;
    variables: TemplateVariable[];
    preview: { title: string; themeKey: string; heroLabel: string };
    defaultTemplate: { name: string; subject: string; body: string };
}

export interface TemplateDefault {
    type: string;
    name: string;
    subject: string;
    body: string;
}

const PUBLIC_URL_SAMPLE = 'https://app.example.com/public/abc123';

// One shared definition per variable so samples/labels never drift between types.
const VARIABLES: Record<string, TemplateVariable> = {
    companyName: { key: 'companyName', label: 'Company name', sample: 'Applizor Softech LLP' },
    clientName: { key: 'clientName', label: 'Client name', sample: 'Ravi Sharma' },
    invoiceNumber: { key: 'invoiceNumber', label: 'Invoice number', sample: 'INV-2026-0042' },
    typeLabel: { key: 'typeLabel', label: 'Document type', sample: 'Invoice' },
    amount: { key: 'amount', label: 'Amount', sample: 'INR 45,000' },
    dueDate: { key: 'dueDate', label: 'Due date', sample: '31 Dec 2026' },
    publicUrl: { key: 'publicUrl', label: 'Public URL', sample: PUBLIC_URL_SAMPLE },
    invoiceUrl: { key: 'invoiceUrl', label: 'Invoice URL', sample: PUBLIC_URL_SAMPLE },
    description: { key: 'description', label: 'Description', sample: 'Website maintenance retainer' },
    quotationNumber: { key: 'quotationNumber', label: 'Quotation number', sample: 'QT-2026-0017' },
    validUntil: { key: 'validUntil', label: 'Valid until', sample: '15 Jan 2027' },
    quotationDate: { key: 'quotationDate', label: 'Quotation date', sample: '18 Dec 2026' },
    quotationUrl: { key: 'quotationUrl', label: 'Quotation URL', sample: PUBLIC_URL_SAMPLE },
    contractTitle: { key: 'contractTitle', label: 'Contract title', sample: 'Annual Support Agreement' },
    contractUrl: { key: 'contractUrl', label: 'Contract URL', sample: PUBLIC_URL_SAMPLE },
    candidateName: { key: 'candidateName', label: 'Candidate name', sample: 'Priya Verma' },
    interviewRound: { key: 'interviewRound', label: 'Interview round', sample: '2' },
    interviewType: { key: 'interviewType', label: 'Interview type', sample: 'Technical' },
    scheduledAt: { key: 'scheduledAt', label: 'Scheduled at', sample: 'Monday, 22 Dec 2026, 03:00 pm' },
    interviewer: { key: 'interviewer', label: 'Interviewer', sample: 'Arun Sharma' },
    meetingLink: { key: 'meetingLink', label: 'Meeting link', sample: 'https://meet.example.com/abc-defg-hij' },
    jobTitle: { key: 'jobTitle', label: 'Job title', sample: 'Software Engineer' },
};

const vars = (...keys: string[]): TemplateVariable[] =>
    keys.map((key) => {
        const variable = VARIABLES[key];
        if (!variable) throw new Error(`Unknown email template variable: ${key}`);
        return variable;
    });

/**
 * Closed set of template types (spec §3.3), in contract order. The order is
 * part of the contract: validation messages list types in this order.
 */
export const EMAIL_TEMPLATE_TYPES: TemplateTypeMeta[] = [
    {
        key: 'invoice',
        label: 'Invoice Dispatch',
        category: 'Finance',
        status: 'active',
        variables: vars('companyName', 'clientName', 'invoiceNumber', 'typeLabel', 'amount', 'dueDate', 'publicUrl', 'invoiceUrl', 'description'),
        preview: { title: 'Invoice Received', themeKey: 'invoice', heroLabel: 'Finance' },
        defaultTemplate: {
            name: 'Standard Invoice Dispatch',
            subject: 'Invoice #{{invoiceNumber}} — {{companyName}}',
            body: `<p style="margin:0 0 12px 0;">Dear <strong>{{clientName}}</strong>,</p>
<p style="margin:0 0 16px 0;">We are sharing your {{typeLabel}} details below. A PDF copy is attached for your records.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:separate;border-spacing:0;border:1px solid #A7F3D0;border-radius:10px;background-color:#ECFDF5;margin:0 0 16px 0;">
  <tr><td style="padding:16px;text-align:center;">
    <div style="font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#065F46;">Amount Total</div>
    <div style="font-size:26px;font-weight:800;color:#064E3B;margin-top:4px;">{{amount}}</div>
  </td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid #E2E8F0;border-radius:10px;margin:0 0 16px 0;">
  <tr><td colspan="2" style="padding:10px 16px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;background-color:#ECFDF5;color:#065F46;border-bottom:1px solid #E2E8F0;">{{typeLabel}} Details</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;width:36%;border-bottom:1px solid #F1F5F9;">{{typeLabel}} No.</td><td style="padding:10px 16px;font-size:13px;font-weight:600;color:#0F172A;border-bottom:1px solid #F1F5F9;">#{{invoiceNumber}}</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;border-bottom:1px solid #F1F5F9;">Due Date</td><td style="padding:10px 16px;font-size:13px;font-weight:600;color:#0F172A;border-bottom:1px solid #F1F5F9;">{{dueDate}}</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;">Summary</td><td style="padding:10px 16px;font-size:13px;font-weight:500;color:#334155;">{{description}}</td></tr>
</table>
<p style="margin:0 0 12px 0;">View and pay online: <a href="{{publicUrl}}" style="color:#059669;font-weight:600;">{{invoiceUrl}}</a></p>
<p style="margin:0;color:#64748B;">Thank you for choosing <strong>{{companyName}}</strong>.</p>`,
        },
    },
    {
        key: 'invoice_followup',
        label: 'Invoice Follow-up',
        category: 'Finance',
        status: 'active',
        variables: vars('companyName', 'clientName', 'invoiceNumber', 'typeLabel', 'amount', 'dueDate', 'publicUrl', 'invoiceUrl', 'description'),
        preview: { title: 'Payment Reminder', themeKey: 'reminder', heroLabel: 'Payment Reminder' },
        defaultTemplate: {
            name: 'Standard Invoice Follow-up',
            subject: 'Reminder: Invoice #{{invoiceNumber}} is due — {{companyName}}',
            body: `<p style="margin:0 0 12px 0;">Dear <strong>{{clientName}}</strong>,</p>
<p style="margin:0 0 16px 0;">This is a friendly payment reminder for your {{typeLabel}} below. Please arrange payment at your earliest convenience.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid #FED7AA;border-radius:10px;background-color:#FFF7ED;margin:0 0 16px 0;">
  <tr><td style="padding:16px;text-align:center;">
    <div style="font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#9A3412;">Amount Due</div>
    <div style="font-size:26px;font-weight:800;color:#7C2D12;margin-top:4px;">{{amount}}</div>
  </td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid #E2E8F0;border-radius:10px;margin:0 0 16px 0;">
  <tr><td colspan="2" style="padding:10px 16px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;background-color:#FFF7ED;color:#9A3412;border-bottom:1px solid #E2E8F0;">{{typeLabel}} Reminder</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;width:36%;border-bottom:1px solid #F1F5F9;">{{typeLabel}} No.</td><td style="padding:10px 16px;font-size:13px;font-weight:600;color:#0F172A;border-bottom:1px solid #F1F5F9;">#{{invoiceNumber}}</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;border-bottom:1px solid #F1F5F9;">Due Date</td><td style="padding:10px 16px;font-size:13px;font-weight:700;color:#DC2626;border-bottom:1px solid #F1F5F9;">{{dueDate}}</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;">Notes</td><td style="padding:10px 16px;font-size:13px;font-weight:500;color:#334155;">{{description}}</td></tr>
</table>
<p style="margin:0 0 12px 0;">View and pay online: <a href="{{publicUrl}}" style="color:#EA580C;font-weight:600;">{{invoiceUrl}}</a></p>
<p style="margin:0;color:#64748B;">Thank you for choosing <strong>{{companyName}}</strong>.</p>`,
        },
    },
    {
        key: 'quotation',
        label: 'Quotation Dispatch',
        category: 'Sales',
        status: 'active',
        variables: vars('companyName', 'clientName', 'quotationNumber', 'amount', 'validUntil', 'publicUrl', 'quotationUrl'),
        preview: { title: 'Formal Quotation', themeKey: 'quotation', heroLabel: 'Proposal' },
        defaultTemplate: {
            name: 'Standard Quotation Dispatch',
            subject: 'Quotation #{{quotationNumber}} — {{companyName}}',
            body: `<p style="margin:0 0 12px 0;">Dear <strong>{{clientName}}</strong>,</p>
<p style="margin:0 0 16px 0;">We are pleased to share our formal quotation based on your requirements. Please review the summary below.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid #BFDBFE;border-radius:10px;background-color:#EFF6FF;margin:0 0 16px 0;">
  <tr><td style="padding:16px;text-align:center;">
    <div style="font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#1E40AF;">Total Estimate</div>
    <div style="font-size:26px;font-weight:800;color:#1E3A8A;margin-top:4px;">{{amount}}</div>
  </td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid #E2E8F0;border-radius:10px;margin:0 0 16px 0;">
  <tr><td colspan="2" style="padding:10px 16px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;background-color:#EFF6FF;color:#1E40AF;border-bottom:1px solid #E2E8F0;">Quotation Summary</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;width:36%;border-bottom:1px solid #F1F5F9;">Quotation No.</td><td style="padding:10px 16px;font-size:13px;font-weight:600;color:#0F172A;border-bottom:1px solid #F1F5F9;">#{{quotationNumber}}</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;border-bottom:1px solid #F1F5F9;">Valid Until</td><td style="padding:10px 16px;font-size:13px;font-weight:600;color:#0F172A;border-bottom:1px solid #F1F5F9;">{{validUntil}}</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;">Prepared By</td><td style="padding:10px 16px;font-size:13px;font-weight:600;color:#0F172A;">{{companyName}}</td></tr>
</table>
<p style="margin:0 0 12px 0;">Review and accept online: <a href="{{publicUrl}}" style="color:#2563EB;font-weight:600;">{{quotationUrl}}</a></p>
<p style="margin:0;color:#64748B;">We look forward to partnering with you.</p>`,
        },
    },
    {
        key: 'quotation_followup',
        label: 'Quotation Follow-up',
        category: 'Sales',
        status: 'active',
        variables: vars('companyName', 'clientName', 'quotationNumber', 'amount', 'validUntil', 'quotationDate', 'publicUrl', 'quotationUrl'),
        preview: { title: 'Proposal Reminder', themeKey: 'reminder', heroLabel: 'Proposal Reminder' },
        defaultTemplate: {
            name: 'Standard Quotation Follow-up',
            subject: 'Friendly Reminder: Quotation #{{quotationNumber}} — {{companyName}}',
            body: `<p style="margin:0 0 12px 0;">Dear <strong>{{clientName}}</strong>,</p>
<p style="margin:0 0 16px 0;">This is a gentle follow-up regarding our proposal sent on <strong>{{quotationDate}}</strong>. Please let us know if you have any questions.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid #E2E8F0;border-radius:10px;margin:0 0 16px 0;">
  <tr><td colspan="2" style="padding:10px 16px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;background-color:#FFF7ED;color:#9A3412;border-bottom:1px solid #E2E8F0;">Proposal Details</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;width:36%;border-bottom:1px solid #F1F5F9;">Quotation No.</td><td style="padding:10px 16px;font-size:13px;font-weight:600;color:#0F172A;border-bottom:1px solid #F1F5F9;">#{{quotationNumber}}</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;border-bottom:1px solid #F1F5F9;">Total Value</td><td style="padding:10px 16px;font-size:13px;font-weight:700;color:#0F172A;border-bottom:1px solid #F1F5F9;">{{amount}}</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;">Valid Until</td><td style="padding:10px 16px;font-size:13px;font-weight:700;color:#DC2626;">{{validUntil}}</td></tr>
</table>
<p style="margin:0 0 12px 0;">Review and accept online: <a href="{{publicUrl}}" style="color:#EA580C;font-weight:600;">{{quotationUrl}}</a></p>
<p style="margin:0;color:#64748B;">Warm regards,<br>{{companyName}}</p>`,
        },
    },
    {
        key: 'contract',
        label: 'Contract Dispatch',
        category: 'Legal',
        status: 'active',
        variables: vars('companyName', 'clientName', 'contractTitle', 'publicUrl', 'contractUrl'),
        preview: { title: 'Contract for Review & Signature', themeKey: 'contract', heroLabel: 'Legal' },
        defaultTemplate: {
            name: 'Standard Contract Dispatch',
            subject: 'Action Required: Contract for Review - {{companyName}}',
            body: `<p style="margin:0 0 12px 0;">Hello <strong>{{clientName}}</strong>,</p>
<p style="margin:0 0 16px 0;">A formal service agreement has been prepared for your review and digital signature.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid #E2E8F0;border-radius:10px;margin:0 0 16px 0;">
  <tr><td colspan="2" style="padding:10px 16px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;background-color:#F8FAFC;color:#1E293B;border-bottom:1px solid #E2E8F0;">Contract Details</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;width:36%;border-bottom:1px solid #F1F5F9;">Document</td><td style="padding:10px 16px;font-size:13px;font-weight:600;color:#0F172A;border-bottom:1px solid #F1F5F9;">{{contractTitle}}</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;">Prepared By</td><td style="padding:10px 16px;font-size:13px;font-weight:600;color:#0F172A;">{{companyName}}</td></tr>
</table>
<p style="margin:0;">Open contract: <a href="{{publicUrl}}" style="color:#2563EB;font-weight:600;">{{contractUrl}}</a></p>`,
        },
    },
    {
        key: 'contract_followup',
        label: 'Contract Follow-up',
        category: 'Legal',
        status: 'active',
        variables: vars('companyName', 'clientName', 'contractTitle', 'publicUrl', 'contractUrl'),
        preview: { title: 'Contract Signature Pending', themeKey: 'reminder', heroLabel: 'Contract Reminder' },
        defaultTemplate: {
            name: 'Standard Contract Follow-up',
            subject: 'Reminder: Action Required - Contract review is pending - {{companyName}}',
            body: `<p style="margin:0 0 12px 0;">Hello <strong>{{clientName}}</strong>,</p>
<p style="margin:0 0 16px 0;">This is a friendly reminder that the contract <strong>"{{contractTitle}}"</strong> is awaiting your review and signature.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid #E2E8F0;border-radius:10px;margin:0 0 16px 0;">
  <tr><td colspan="2" style="padding:10px 16px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;background-color:#FFF7ED;color:#9A3412;border-bottom:1px solid #E2E8F0;">Signature Pending</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;width:36%;border-bottom:1px solid #F1F5F9;">Document</td><td style="padding:10px 16px;font-size:13px;font-weight:600;color:#0F172A;border-bottom:1px solid #F1F5F9;">{{contractTitle}}</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;">Sender</td><td style="padding:10px 16px;font-size:13px;font-weight:600;color:#0F172A;">{{companyName}}</td></tr>
</table>
<p style="margin:0;">Complete digital signature: <a href="{{publicUrl}}" style="color:#EA580C;font-weight:600;">{{contractUrl}}</a></p>`,
        },
    },
    {
        key: 'interview_invite',
        label: 'Interview Invite',
        category: 'Recruitment',
        status: 'active',
        variables: vars('companyName', 'candidateName', 'interviewRound', 'interviewType', 'scheduledAt', 'interviewer', 'meetingLink'),
        preview: { title: 'Interview Invitation', themeKey: 'hr', heroLabel: 'Recruitment' },
        defaultTemplate: {
            name: 'Standard Interview Invite',
            subject: 'Interview Invitation - {{companyName}}',
            body: `<p style="margin:0 0 12px 0;">Dear <strong>{{candidateName}}</strong>,</p>
<p style="margin:0 0 16px 0;">Thank you for your interest in joining <strong>{{companyName}}</strong>. We are pleased to invite you for an interview.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid #E2E8F0;border-radius:10px;margin:0 0 16px 0;">
  <tr><td colspan="2" style="padding:10px 16px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;background-color:#EEF2FF;color:#3730A3;border-bottom:1px solid #E2E8F0;">Interview Details</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;width:36%;border-bottom:1px solid #F1F5F9;">Round</td><td style="padding:10px 16px;font-size:13px;font-weight:600;color:#0F172A;border-bottom:1px solid #F1F5F9;">Round {{interviewRound}} ({{interviewType}})</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;border-bottom:1px solid #F1F5F9;">Scheduled</td><td style="padding:10px 16px;font-size:13px;font-weight:700;color:#3730A3;border-bottom:1px solid #F1F5F9;">{{scheduledAt}}</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;border-bottom:1px solid #F1F5F9;">Interviewer</td><td style="padding:10px 16px;font-size:13px;font-weight:600;color:#0F172A;border-bottom:1px solid #F1F5F9;">{{interviewer}}</td></tr>
  <tr><td style="padding:10px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;">Meeting Link</td><td style="padding:10px 16px;font-size:13px;font-weight:600;"><a href="{{meetingLink}}" style="color:#4F46E5;">Join Meeting</a></td></tr>
</table>
<p style="margin:0;color:#64748B;">Please join 5 minutes early. Best regards,<br>HR Team · {{companyName}}</p>`,
        },
    },
    {
        key: 'offer',
        label: 'Job Offer',
        category: 'Recruitment',
        status: 'reserved',
        variables: vars('companyName', 'candidateName', 'jobTitle'),
        preview: { title: 'Job Offer', themeKey: 'hr', heroLabel: 'Recruitment' },
        defaultTemplate: {
            name: 'Standard Job Offer',
            subject: 'Job Offer: {{jobTitle}} - {{companyName}}',
            body: `<p style="margin:0 0 12px 0;">Dear <strong>{{candidateName}}</strong>,</p>
<p style="margin:0 0 14px 0;">We are delighted to offer you the position of <strong>{{jobTitle}}</strong> at <strong>{{companyName}}</strong>.</p>
<p style="margin:0 0 14px 0;">Please review the attached offer letter containing your role details, compensation structure, and joining terms. Reply with your signed acceptance to confirm.</p>
<p style="margin:0;color:#64748B;">Welcome to the team!<br>HR Team · {{companyName}}</p>`,
        },
    },
    {
        key: 'rejection',
        label: 'Application Rejection',
        category: 'Recruitment',
        status: 'reserved',
        variables: vars('companyName', 'candidateName', 'jobTitle'),
        preview: { title: 'Application Update', themeKey: 'hr', heroLabel: 'Recruitment' },
        defaultTemplate: {
            name: 'Standard Rejection Email',
            subject: 'Update on your application - {{companyName}}',
            body: `<p style="margin:0 0 12px 0;">Dear <strong>{{candidateName}}</strong>,</p>
<p style="margin:0 0 14px 0;">Thank you for taking the time to apply and interview for the <strong>{{jobTitle}}</strong> position at <strong>{{companyName}}</strong>.</p>
<p style="margin:0 0 14px 0;">While we were impressed with your background, we have chosen to move ahead with candidates whose current experience aligns more closely with this role. We appreciate your interest and wish you every success ahead.</p>
<p style="margin:0;color:#64748B;">Best regards,<br>HR Team · {{companyName}}</p>`,
        },
    },
];

const TEMPLATE_TYPE_MAP = new Map(EMAIL_TEMPLATE_TYPES.map((meta) => [meta.key, meta]));

/** Registry metadata for a type key, or null for legacy/unknown types (e.g. "other"). */
export const getTemplateTypeMeta = (key: string): TemplateTypeMeta | null => TEMPLATE_TYPE_MAP.get(key) ?? null;

/** All registry type keys in contract order. */
export const getTemplateTypeKeys = (): string[] => EMAIL_TEMPLATE_TYPES.map((meta) => meta.key);

/** Default templates for onboarding/bootstrap, one per registry type. */
export const EMAIL_TEMPLATE_DEFAULTS: TemplateDefault[] = EMAIL_TEMPLATE_TYPES.map((meta) => ({
    type: meta.key,
    name: meta.defaultTemplate.name,
    subject: meta.defaultTemplate.subject,
    body: meta.defaultTemplate.body,
}));
