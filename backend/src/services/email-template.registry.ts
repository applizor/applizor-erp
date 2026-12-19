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
            body: `<p>Dear {{clientName}},</p>\n<p>We are sharing your invoice details below. A PDF copy is attached for your records.</p>\n<p>Invoice No: #{{invoiceNumber}}<br>Amount Due: {{amount}}<br>Due Date: {{dueDate}}</p>\n<p>You can view and pay your invoice online at: <a href="{{publicUrl}}">{{publicUrl}}</a></p>\n<p>Thank you for choosing {{companyName}}.</p>`,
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
            body: `<p>Dear {{clientName}},</p>\n<p>This is a friendly payment reminder. The following invoice is currently due. Please arrange payment at your earliest convenience.</p>\n<p>Invoice No: #{{invoiceNumber}}<br>Amount Due: {{amount}}<br>Due Date: {{dueDate}}</p>\n<p>You can view and pay your invoice online at: <a href="{{publicUrl}}">{{publicUrl}}</a></p>\n<p>Thank you for choosing {{companyName}}.</p>`,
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
            body: `<p>Dear {{clientName}},</p>\n<p>We are pleased to present our formal quotation. Our team has carefully mapped out your requirements to ensure the highest quality of service. Please review the details below.</p>\n<p>Quotation No: #{{quotationNumber}}<br>Total Estimate: {{amount}}<br>Valid Until: {{validUntil}}</p>\n<p>You can review and accept this proposal online at: <a href="{{publicUrl}}">{{publicUrl}}</a></p>\n<p>We look forward to working with you.</p>`,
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
            body: `<p>Dear {{clientName}},</p>\n<p>This is a gentle reminder about the proposal we sent on {{quotationDate}}. We would love to hear your thoughts and move forward together.</p>\n<p>Quotation No: #{{quotationNumber}}<br>Total Estimate: {{amount}}<br>Valid Until: {{validUntil}}</p>\n<p>You can review and accept this proposal online at: <a href="{{publicUrl}}">{{publicUrl}}</a></p>`,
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
            body: `<p>Hello {{clientName}},</p>\n<p>A formal service agreement has been prepared for you. Please review the terms carefully and provide your digital signature at your earliest convenience.</p>\n<p>Document Title: {{contractTitle}}</p>\n<p>You can review and sign the contract online at: <a href="{{publicUrl}}">{{publicUrl}}</a></p>`,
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
            body: `<p>Hello {{clientName}},</p>\n<p>This is a friendly reminder that the contract review and signature for "{{contractTitle}}" is still pending.</p>\n<p>Please review and sign the contract online at: <a href="{{publicUrl}}">{{publicUrl}}</a></p>`,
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
            body: `<p>Dear {{candidateName}},</p>\n<p>Thank you for your interest in joining {{companyName}}.</p>\n<p>We would like to invite you for an interview. The details are below.</p>\n<p>Round: {{interviewRound}} ({{interviewType}})<br>Scheduled: {{scheduledAt}}<br>Interviewer: {{interviewer}}</p>\n<p>Meeting link: <a href="{{meetingLink}}">{{meetingLink}}</a></p>\n<p>Please ensure you are available 5 minutes before the scheduled time. We look forward to speaking with you.</p>\n<p>Best regards,<br>HR Team</p>`,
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
            body: `<p>Dear {{candidateName}},</p>\n<p>We are thrilled to offer you the position of <strong>{{jobTitle}}</strong>.</p>\n<p>We believe your skills and experience will be a great asset to our team. Please find attached the formal offer letter containing details of your compensation and benefits.</p>\n<p>Please review and let us know your acceptance by signing and returning the document.</p>\n<p>Welcome to the team!</p>\n<p>Best regards,<br>HR Team</p>`,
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
            body: `<p>Dear {{candidateName}},</p>\n<p>Thank you for taking the time to apply and interview for the <strong>{{jobTitle}}</strong> position.</p>\n<p>We appreciated learning more about your skills and experience. Unfortunately, we have decided to move forward with other candidates whose qualifications closely align with our current needs.</p>\n<p>We will keep your resume on file for future opportunities. We wish you all the best in your career search.</p>\n<p>Best regards,<br>HR Team</p>`,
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
