'use client';

import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/context/ConfirmationContext';
import PageHeader from '@/components/ui/PageHeader';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';

import { useState, useEffect } from 'react';
import { Settings, Plus, Edit, Trash2, ArrowLeft, Info } from 'lucide-react';
import Link from 'next/link';
import { certificateTemplateApi, CertificateTemplate } from '@/lib/api/certificate';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import { Switch } from '@/components/ui/Switch';
import { EmptyState } from '@/components/ui/EmptyState';
import { TableRowSkeleton } from '@/components/ui/Skeleton';

export default function CertificateTemplatesPage() {
    const toast = useToast();
    const { confirm } = useConfirm();
    const { can, user } = usePermission();

    const [templates, setTemplates] = useState<CertificateTemplate[]>([]);
    const [loading, setLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [saving, setSaving] = useState(false);

    const [formData, setFormData] = useState<Partial<CertificateTemplate>>({
        name: '',
        type: 'course',
        content: '',
        variables: [],
        isActive: true
    });

    const [variablesString, setVariablesString] = useState('');

    useEffect(() => {
        if (user) {
            loadTemplates();
        }
    }, [user]);

    const loadTemplates = async () => {
        try {
            setLoading(true);
            const res = await certificateTemplateApi.list();
            setTemplates(res.data);
        } catch (error) {
            toast.error('Failed to load certificate templates');
        } finally {
            setLoading(false);
        }
    };

    const handleEdit = (tmpl: CertificateTemplate) => {
        setFormData(tmpl);
        setVariablesString(tmpl.variables ? tmpl.variables.join(', ') : '');
        setIsEditing(true);
        setIsModalOpen(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setSaving(true);
            const parsedVariables = variablesString
                .split(',')
                .map(v => v.trim())
                .filter(v => v.length > 0);

            const payload = {
                ...formData,
                variables: parsedVariables
            };

            if (isEditing && formData.id) {
                await certificateTemplateApi.update(formData.id, payload);
                toast.success('Template updated successfully');
            } else {
                await certificateTemplateApi.create(payload);
                toast.success('Template created successfully');
            }

            setIsModalOpen(false);
            resetForm();
            loadTemplates();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to save template');
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async (id: string) => {
        if (!await confirm({ message: 'Are you sure you want to delete this template? Any draft certificates linked to it may fall back to defaults.', type: 'danger' })) return;
        try {
            await certificateTemplateApi.delete(id);
            toast.success('Template deleted successfully');
            loadTemplates();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete template');
        }
    };

    const resetForm = () => {
        setFormData({
            name: '',
            type: 'course',
            content: `<!DOCTYPE html>
<html>
<head>
<style>
  body { font-family: 'Helvetica', sans-serif; margin: 0; padding: 40px; text-align: center; }
  .cert-container { border: 10px double #001C30; padding: 30px; position: relative; }
  .title { font-size: 32px; font-weight: bold; color: #001C30; text-transform: uppercase; margin-bottom: 20px; }
  .subtitle { font-size: 18px; margin-bottom: 30px; }
  .name { font-size: 24px; font-weight: bold; text-decoration: underline; margin-bottom: 20px; }
  .details { font-size: 14px; margin-bottom: 40px; }
</style>
</head>
<body>
  <div class="cert-container">
    <div class="title">{{title}}</div>
    <div class="subtitle">This is to certify that</div>
    <div class="name">{{recipientName}}</div>
    <div class="details">has successfully completed the course <strong>{{courseName}}</strong>.</div>
  </div>
</body>
</html>`,
            variables: [],
            isActive: true
        });
        setVariablesString('');
        setIsEditing(false);
    };

    if (user && !can('CertificateTemplate', 'read')) {
        return <AccessDenied />;
    }

    const getTypeBadge = (type: string) => {
        if (type === 'course') return { label: 'Course certificate', cls: 'ent-badge-info' };
        if (type === 'internship') return { label: 'Internship certificate', cls: 'ent-badge-lavender' };
        if (type === 'experience') return { label: 'Experience letter', cls: 'ent-badge-success' };
        return { label: 'Custom document', cls: 'ent-badge-neutral' };
    };

    return (
        <div className="space-y-5 pb-12 animate-fade-in">
            <PageHeader
                title="Certificate templates"
                subtitle="Design and structure branding templates for credentials"
                icon={Settings}
                actions={
                    <>
                        <Link href="/hrms/certificates" className="btn-secondary gap-1.5 whitespace-nowrap">
                            <ArrowLeft size={14} aria-hidden="true" /> Back to ledger
                        </Link>
                        {can('CertificateTemplate', 'create') && (
                            <button
                                type="button"
                                onClick={() => { resetForm(); setIsModalOpen(true); }}
                                className="btn-primary gap-1.5 whitespace-nowrap"
                            >
                                <Plus size={14} aria-hidden="true" /> Add template
                            </button>
                        )}
                    </>
                }
            />

            {!loading && templates.length === 0 ? (
                <EmptyState
                    icon={Settings}
                    title="No certificate templates yet"
                    description="Add a custom HTML layout to generate certificates and credential letters."
                    action={
                        can('CertificateTemplate', 'create') ? (
                            <button
                                type="button"
                                onClick={() => { resetForm(); setIsModalOpen(true); }}
                                className="btn-primary gap-1.5 whitespace-nowrap"
                            >
                                <Plus size={14} aria-hidden="true" /> Add template
                            </button>
                        ) : undefined
                    }
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex justify-between items-center gap-3">
                        <h2 className="text-[13.5px] font-semibold text-[#0f172a]">Active certificate layouts</h2>
                        {!loading && (
                            <span className="ent-badge ent-badge-neutral tabular-nums">{templates.length} templates</span>
                        )}
                    </div>
                    <div className="overflow-x-auto">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left">Template name</th>
                                    <th className="text-left">Category</th>
                                    <th className="text-left">Supported placeholders</th>
                                    <th className="text-center">Status</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <TableRowSkeleton rows={4} columns={5} />
                                ) : (
                                    templates.map((tmpl) => {
                                        const typeInfo = getTypeBadge(tmpl.type);
                                        return (
                                            <tr key={tmpl.id}>
                                                <td className="font-semibold text-[#0f172a]">{tmpl.name}</td>
                                                <td>
                                                    <span className={`ent-badge ${typeInfo.cls}`}>{typeInfo.label}</span>
                                                </td>
                                                <td>
                                                    <div className="flex flex-wrap gap-1.5">
                                                        {tmpl.variables && tmpl.variables.map(v => (
                                                            <span key={v} className="ent-badge ent-badge-neutral font-mono">
                                                                {v}
                                                            </span>
                                                        ))}
                                                        {(!tmpl.variables || tmpl.variables.length === 0) && (
                                                            <span className="text-[12px] text-[#94a3b8]">None</span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td className="text-center">
                                                    <span className={`ent-badge ${tmpl.isActive ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                                                        <span className={`w-1.5 h-1.5 rounded-full ${tmpl.isActive ? 'bg-[#16a34a]' : 'bg-[#e11d48]'}`} aria-hidden="true" />
                                                        {tmpl.isActive ? 'Active' : 'Inactive'}
                                                    </span>
                                                </td>
                                                <td className="text-right">
                                                    <div className="flex justify-end gap-1">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleEdit(tmpl)}
                                                            className="w-8 h-8 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] inline-flex items-center justify-center transition-colors"
                                                            title="Edit template"
                                                            aria-label={`Edit ${tmpl.name}`}
                                                        >
                                                            <Edit size={14} aria-hidden="true" />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDelete(tmpl.id)}
                                                            className="w-8 h-8 rounded-lg hover:bg-[#fdecec] text-[#64748b] hover:text-[#be123c] inline-flex items-center justify-center transition-colors"
                                                            title="Delete template"
                                                            aria-label={`Delete ${tmpl.name}`}
                                                        >
                                                            <Trash2 size={14} aria-hidden="true" />
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {isModalOpen && (
                <Dialog
                    isOpen={true}
                    onClose={() => setIsModalOpen(false)}
                    title={isEditing ? 'Edit certificate template' : 'Create template layout'}
                    subtitle="Configure HTML & CSS styles for certificate generation"
                    icon={<Settings size={16} />}
                    maxWidth="2xl"
                >
                    <form onSubmit={handleSubmit}>
                        <div className="space-y-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="ent-form-group">
                                    <label className="ent-label">Template name *</label>
                                    <input
                                        type="text"
                                        required
                                        value={formData.name}
                                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                        className="ent-input"
                                        placeholder="e.g. Standard React Certificate"
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <CustomSelect
                                        label="Template category *"
                                        searchable={false}
                                        value={formData.type}
                                        onChange={(val: any) => setFormData({ ...formData, type: val })}
                                        options={[
                                            { label: 'Course certificate', value: 'course' },
                                            { label: 'Internship certificate', value: 'internship' },
                                            { label: 'Experience letter', value: 'experience' },
                                            { label: 'Custom document', value: 'custom' }
                                        ]}
                                    />
                                </div>
                            </div>

                            <div className="ent-form-group">
                                <label className="ent-label">Extra placeholders / variables</label>
                                <p className="text-[11.5px] text-[#64748b]">
                                    Comma-separated list of values (e.g. mentor_name, grade, project_title)
                                </p>
                                <input
                                    type="text"
                                    value={variablesString}
                                    onChange={(e) => setVariablesString(e.target.value)}
                                    className="ent-input font-mono text-[12px]"
                                    placeholder="mentor_name, grade, project_title"
                                />
                            </div>

                            <div className="ent-form-group flex-1 flex flex-col">
                                <label className="ent-label">HTML template body *</label>
                                <div className="bg-[#fff2e5]/75 border border-[#fed7aa]/60 text-[#9a3412] rounded-lg px-3.5 py-2.5 flex items-start gap-2">
                                    <Info size={14} className="shrink-0 mt-0.5 text-[#c2410c]" aria-hidden="true" />
                                    <div className="text-[12px] leading-relaxed">
                                        <strong>Core placeholders available:</strong>{' '}
                                        <code className="font-mono text-[11px] bg-white/80 px-1 py-0.5 rounded">{'{{title}}'}</code>,{' '}
                                        <code className="font-mono text-[11px] bg-white/80 px-1 py-0.5 rounded">{'{{recipientName}}'}</code>,{' '}
                                        <code className="font-mono text-[11px] bg-white/80 px-1 py-0.5 rounded">{'{{certificateNo}}'}</code>,{' '}
                                        <code className="font-mono text-[11px] bg-white/80 px-1 py-0.5 rounded">{'{{issuedDate}}'}</code>,{' '}
                                        <code className="font-mono text-[11px] bg-white/80 px-1 py-0.5 rounded">{'{{expiryDate}}'}</code>.
                                        Custom variables declared above replace matching{' '}
                                        <code className="font-mono text-[11px] bg-white/80 px-1 py-0.5 rounded">{'{{variableName}}'}</code> tags.
                                    </div>
                                </div>
                                <textarea
                                    required
                                    rows={12}
                                    value={formData.content}
                                    onChange={(e) => setFormData({ ...formData, content: e.target.value })}
                                    className="ent-textarea font-mono text-[12px] min-h-[240px]"
                                    placeholder="<html><body>...</body></html>"
                                />
                            </div>

                            <div className="flex items-center justify-between p-3.5 bg-slate-50/90 rounded-xl border border-slate-900/[0.06]">
                                <div>
                                    <span className="text-[13px] font-medium text-[#0f172a] block">Active template</span>
                                    <span className="text-[11.5px] text-[#64748b]">Allow new certificates to be drafted with this layout</span>
                                </div>
                                <Switch
                                    checked={Boolean(formData.isActive)}
                                    onCheckedChange={(checked) => setFormData({ ...formData, isActive: checked })}
                                    ariaLabel="Active template"
                                />
                            </div>
                        </div>

                        <div className="pt-5 mt-5 border-t border-slate-900/[0.06] flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setIsModalOpen(false)}
                                className="btn-secondary whitespace-nowrap"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={saving}
                                className="btn-primary whitespace-nowrap"
                            >
                                {saving ? 'Saving…' : 'Save template'}
                            </button>
                        </div>
                    </form>
                </Dialog>
            )}
        </div>
    );
}
