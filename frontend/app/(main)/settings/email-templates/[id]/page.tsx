import { EmailTemplateForm } from '@/components/email-templates/EmailTemplateForm';

interface EditEmailTemplatePageProps {
    params: { id: string };
}

export default function EditEmailTemplatePage({ params }: EditEmailTemplatePageProps) {
    return <EmailTemplateForm mode="edit" templateId={params.id} />;
}
