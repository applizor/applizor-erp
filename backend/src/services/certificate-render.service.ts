import axios from 'axios';
import FormData from 'form-data';
import prisma from '../prisma/client';
import { StorageService } from './storage.service';
import { escapeHtml } from '../utils/html';
import * as emailService from './email.service';

/**
 * D12-B1: certificate PDF rendering ka shared core.
 *
 * Single generate-pdf handler aur (aage chal kar) bulk generation dono yahi
 * service use karte hain, taaki variables, escaping, Gotenberg call, storage
 * key aur old-file cleanup har path par identical rahein.
 */

/** Replace {{variable}} placeholders in template content (values HTML-escaped). */
export function renderTemplate(content: string, vars: Record<string, string>): string {
    return content.replace(/\{\{(\w+)\}\}/g, (_, key) => {
        const value = vars[key];
        if (value === undefined || value === null) return `{{${key}}}`;
        return escapeHtml(value);
    });
}

/**
 * Certificate (+ employee/student/company relations) se template variables.
 * customFields sirf extra keys add kar sakte hain - base values (certificate_no
 * etc.) kabhi override nahi karte.
 */
export function buildCertificateVariables(cert: any): Record<string, string> {
    const emp = cert.employee;
    const stu = cert.student;
    const recipientName = stu ? `${stu.firstName} ${stu.lastName}` : (emp ? `${emp.firstName} ${emp.lastName}` : '');
    const doj = emp?.dateOfJoining
        ? new Date(emp.dateOfJoining).toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' })
        : '';
    const issuedDate = new Date(cert.issuedDate).toLocaleDateString('en-IN', {
        day: '2-digit', month: 'long', year: 'numeric',
    });

    const baseVariables: Record<string, string> = {
        employee_name: recipientName,
        student_name: stu ? `${stu.firstName} ${stu.lastName}` : '',
        recipient_name: recipientName,
        student_id: stu?.studentId ?? '',
        employee_id: stu?.studentId ?? (emp?.employeeId ?? ''),
        student_email: stu?.email ?? '',
        employee_email: stu?.email ?? (emp?.email ?? ''),
        issued_date: issuedDate,
        certificate_no: cert.certificateNo,
        company_name: cert.company.name,
        course_name: cert.courseName ?? '',
        duration: cert.duration ?? '',
        grade: cert.grade ?? '',
        score: cert.score ?? '',
        internship_role: cert.internshipRole ?? '',
        guide_name: cert.guideName ?? '',
        project_name: cert.projectName ?? '',
        department: cert.department ?? '',
        designation: cert.designation ?? '',
        date_of_joining: doj,
        title: cert.title,
    };
    const customVariables = (cert.customFields && typeof cert.customFields === 'object' && !Array.isArray(cert.customFields))
        ? cert.customFields as Record<string, string>
        : {};
    return { ...customVariables, ...baseVariables };
}

/**
 * Certificate ka PDF Gotenberg (Chromium) se render karta hai, storage par
 * upload karta hai, purana PDF best-effort delete karta hai aur `pdfPath`
 * update karta hai. Errors caller tak propagate hote hain (single handler 500
 * deta hai; bulk per-item catch karta hai).
 */
export async function renderCertificatePdf(cert: any): Promise<{ pdfPath: string }> {
    const variables = buildCertificateVariables(cert);

    // Use template content or a default HTML
    let htmlContent = cert.template?.content ?? getDefaultTemplate(cert.type);
    htmlContent = renderTemplate(htmlContent, variables);

    const GOTENBERG_URL = process.env.GOTENBERG_URL ?? 'http://gotenberg:3000';
    const company = cert.company;
    const css = `
                @page {
                    margin: ${company.pdfContinuationTop}px ${company.pdfMarginRight}px ${company.pdfMarginBottom}px ${company.pdfMarginLeft}px;
                }
                @page :first {
                    margin-top: ${company.pdfMarginTop}px;
                }
                body { font-family: Arial, sans-serif; font-size: 14px; }
            `;

    const fullHtml = `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><style>${css}</style></head>
<body>${htmlContent}</body>
</html>`;

    const form = new FormData();
    form.append('files', Buffer.from(fullHtml), { filename: 'index.html', contentType: 'text/html' });

    const pdfResponse = await axios.post(
        `${GOTENBERG_URL}/forms/chromium/convert/html`,
        form,
        { headers: form.getHeaders(), responseType: 'arraybuffer', timeout: 30000 },
    );

    // Save PDF to storage
    const fileName = `certificates/${cert.certificateNo.replace(/[^a-zA-Z0-9-]/g, '_')}_${Date.now()}.pdf`;
    const fileUrl = await StorageService.uploadFile(Buffer.from(pdfResponse.data), fileName, 'application/pdf', cert.companyId);

    // Old PDF cleanup (best-effort: naya PDF already saved hai)
    if (cert.pdfPath) {
        await StorageService.deleteFile(cert.pdfPath, cert.companyId);
    }

    await prisma.certificate.update({ where: { id: cert.id }, data: { pdfPath: fileUrl } });

    return { pdfPath: fileUrl };
}

/**
 * Certificate email ka recipient, subject aur HTML body.
 * Har user value escapeHoti hai (recipient name, title, certificate no, company
 * name) - single aur bulk dono paths yahi helper use karte hain.
 */
export function buildCertificateEmailContent(cert: any): { recipientEmail: string; subject: string; body: string } {
    const recipientEmail = cert.student?.email || cert.employee?.email || '';
    const recipientName = cert.student
        ? `${cert.student.firstName} ${cert.student.lastName}`.trim()
        : (cert.employee ? `${cert.employee.firstName} ${cert.employee.lastName}`.trim() : 'Recipient');
    const companyName = cert.company?.name || 'Workspace';
    const issuedDateStr = cert.issuedDate
        ? new Date(cert.issuedDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
        : '—';

    const subject = `Your ${cert.title} — ${companyName}`;
    const cardFn = (emailService as any).renderEmailDataCard;
    const baseFn = (emailService as any).getBaseTemplate;

    const innerContent = `
        <p style="margin:0 0 12px 0;">Dear <strong>${escapeHtml(recipientName)}</strong>,</p>
        <p style="margin:0 0 16px 0;">Congratulations! Please find attached your <strong>${escapeHtml(cert.title)}</strong> issued by <strong>${escapeHtml(companyName)}</strong>.</p>
        ${typeof cardFn === 'function'
            ? cardFn('Certificate Details', [
                  { label: 'Recipient', valueHtml: escapeHtml(recipientName) },
                  { label: 'Certificate', valueHtml: escapeHtml(cert.title) },
                  { label: 'Certificate No.', valueHtml: `<span style="font-family:monospace;">${escapeHtml(cert.certificateNo)}</span>` },
                  { label: 'Issued By', valueHtml: escapeHtml(companyName) },
                  { label: 'Issue Date', valueHtml: escapeHtml(issuedDateStr) },
              ], '#ECFEFF', '#155E75')
            : `<p>Certificate No: <strong>${escapeHtml(cert.certificateNo)}</strong></p><p>Issued by: <strong>${escapeHtml(companyName)}</strong></p><p>Issue Date: <strong>${escapeHtml(issuedDateStr)}</strong></p>`}
        <p style="font-size:13px;color:#64748B;margin:0;">A printable PDF copy is attached to this email for your records.</p>
    `;

    const body =
        typeof baseFn === 'function'
            ? baseFn(cert.title || 'Certificate Issued', innerContent, companyName, undefined, undefined, {
                  themeKey: 'document',
                  heroLabel: 'Certificate',
                  heroSub: `No. ${cert.certificateNo}`,
              })
            : innerContent;

    return { recipientEmail, subject, body };
}

// ─── Default Templates ────────────────────────────────────────────────────────
export function getDefaultTemplate(type: string): string {
    const styles = `
        <style>
            body { font-family: Georgia, serif; color: #1a1a2e; margin: 0; padding: 40px; }
            .cert-border { border: 8px double #c8a951; padding: 40px; min-height: 500px; text-align: center; }
            .cert-title { font-size: 36px; font-weight: bold; color: #1a1a2e; margin: 20px 0 10px; letter-spacing: 2px; }
            .cert-subtitle { font-size: 14px; color: #666; text-transform: uppercase; letter-spacing: 4px; }
            .cert-name { font-size: 28px; color: #c8a951; font-style: italic; margin: 30px 0; border-bottom: 2px solid #c8a951; display: inline-block; padding-bottom: 8px; }
            .cert-body { font-size: 15px; line-height: 1.8; margin: 20px 40px; color: #333; }
            .cert-footer { margin-top: 60px; display: flex; justify-content: space-around; }
            .cert-sign { text-align: center; }
            .cert-sign-line { width: 160px; border-top: 1px solid #333; margin: 0 auto 6px; }
            .cert-sign-label { font-size: 11px; color: #666; text-transform: uppercase; letter-spacing: 1px; }
            .cert-no { font-size: 11px; color: #999; margin-top: 30px; }
            .cert-date { font-size: 13px; color: #555; margin: 10px 0; }
            .badge { display: inline-block; background: #1a1a2e; color: #c8a951; padding: 6px 20px; border-radius: 4px; font-size: 13px; margin: 10px 0; }
        </style>
    `;

    if (type === 'course') {
        return `${styles}
<div class="cert-border">
    <div class="cert-subtitle">Certificate of Completion</div>
    <div class="cert-title">{{company_name}}</div>
    <p class="cert-body">This is to certify that</p>
    <div class="cert-name">{{employee_name}}</div>
    <p class="cert-body">
        has successfully completed the course<br/>
        <strong>{{course_name}}</strong><br/>
        with a duration of <strong>{{duration}}</strong>
        <span id="grade-block">and was awarded a grade of <strong>{{grade}}</strong></span>.
    </p>
    <div class="badge">Score: {{score}}</div>
    <p class="cert-date">Issued on: {{issued_date}}</p>
    <div class="cert-footer">
        <div class="cert-sign">
            <div class="cert-sign-line"></div>
            <div class="cert-sign-label">Authorized Signatory</div>
        </div>
        <div class="cert-sign">
            <div class="cert-sign-line"></div>
            <div class="cert-sign-label">Date</div>
        </div>
    </div>
    <p class="cert-no">Certificate No: {{certificate_no}}</p>
</div>`;
    }

    if (type === 'internship') {
        return `${styles}
<div class="cert-border">
    <div class="cert-subtitle">Certificate of Internship</div>
    <div class="cert-title">{{company_name}}</div>
    <p class="cert-body">This is to certify that</p>
    <div class="cert-name">{{employee_name}}</div>
    <p class="cert-body">
        has successfully completed an internship as <strong>{{internship_role}}</strong><br/>
        working on the project <strong>{{project_name}}</strong><br/>
        for a duration of <strong>{{duration}}</strong>.<br/>
        Under the guidance of <strong>{{guide_name}}</strong>.
    </p>
    <p class="cert-body">We wish them the very best in their future endeavours.</p>
    <p class="cert-date">Issued on: {{issued_date}}</p>
    <div class="cert-footer">
        <div class="cert-sign">
            <div class="cert-sign-line"></div>
            <div class="cert-sign-label">Authorized Signatory</div>
        </div>
        <div class="cert-sign">
            <div class="cert-sign-line"></div>
            <div class="cert-sign-label">HR Manager</div>
        </div>
    </div>
    <p class="cert-no">Certificate No: {{certificate_no}}</p>
</div>`;
    }

    if (type === 'experience') {
        return `${styles}
<div style="padding: 40px; font-family: Arial, sans-serif;">
    <h2 style="text-align:center; text-transform:uppercase; letter-spacing:3px; color:#1a1a2e;">Experience Letter</h2>
    <p><strong>Date:</strong> {{issued_date}}</p>
    <p><strong>To Whomsoever It May Concern</strong></p>
    <br/>
    <p>
        This is to certify that <strong>{{employee_name}}</strong> (Employee ID: {{employee_id}}) 
        was employed with <strong>{{company_name}}</strong> in the capacity of 
        <strong>{{designation}}</strong> in the <strong>{{department}}</strong> Department.
    </p>
    <p>
        {{employee_name}} joined us on <strong>{{date_of_joining}}</strong> and 
        worked with us till <strong>{{issued_date}}</strong>.
    </p>
    <p>
        During their tenure, {{employee_name}} proved to be a dedicated and hardworking professional. 
        We wish them all the best in their future endeavours.
    </p>
    <br/>
    <p>Regards,</p>
    <br/><br/>
    <p><strong>Authorized Signatory</strong></p>
    <p>{{company_name}}</p>
    <p style="font-size:11px; color:#999; margin-top:40px;">Ref: {{certificate_no}}</p>
</div>`;
    }

    // custom / default
    return `${styles}
<div class="cert-border">
    <div class="cert-subtitle">{{company_name}}</div>
    <div class="cert-title">{{title}}</div>
    <p class="cert-body">This is to certify that</p>
    <div class="cert-name">{{employee_name}}</div>
    <p class="cert-body">has successfully fulfilled all requirements for this certificate.</p>
    <p class="cert-date">Issued on: {{issued_date}}</p>
    <div class="cert-footer">
        <div class="cert-sign">
            <div class="cert-sign-line"></div>
            <div class="cert-sign-label">Authorized Signatory</div>
        </div>
    </div>
    <p class="cert-no">Certificate No: {{certificate_no}}</p>
</div>`;
}
