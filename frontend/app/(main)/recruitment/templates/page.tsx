import { redirect } from 'next/navigation';

/**
 * Legacy location of the email template editor.
 * The editor now lives at Settings → Email Templates (D11 spec §6.4).
 */
export default function RecruitmentEmailTemplatesPage() {
    redirect('/settings/email-templates');
}
