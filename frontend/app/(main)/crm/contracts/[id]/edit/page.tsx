'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import api from '@/lib/api';
import { resolveUrl } from '@/lib/utils/url';
import PageHeader from '@/components/ui/PageHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Save, ArrowLeft, FileText, LayoutTemplate, Check, Send } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import Link from 'next/link';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { CustomSelect } from '@/components/ui/CustomSelect';
import dynamic from 'next/dynamic';
import { currencyLabel, formatDate } from '@/lib/format';

const PagedRichTextEditor = dynamic(() => import('@/components/ui/PagedRichTextEditor'), {
  ssr: false,
  loading: () => <div className="h-64 w-full animate-pulse rounded-xl bg-slate-100/70" />,
});

export default function EditContractPage({ params }: { params: { id: string } }) {
    const router = useRouter();
    const toast = useToast();
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [clients, setClients] = useState<any[]>([]);
    const [projects, setProjects] = useState<any[]>([]);

    const [confirmDialog, setConfirmDialog] = useState<{
        isOpen: boolean;
        title: string;
        message: string;
        onConfirm: () => void;
    }>({ isOpen: false, title: '', message: '', onConfirm: () => { } });

    const [showTemplateModal, setShowTemplateModal] = useState(false);
    const [templates, setTemplates] = useState<any[]>([]);
    const [loadingTemplates, setLoadingTemplates] = useState(false);

    const [showLetterhead] = useState(false);
    const [baseContent, setBaseContent] = useState('');

    const [title, setTitle] = useState('');
    const [clientId, setClientId] = useState('');
    const [validFrom, setValidFrom] = useState('');
    const [validUntil, setValidUntil] = useState('');
    const [content, setContent] = useState('');

    const [contractValue, setContractValue] = useState('');
    const [currency, setCurrency] = useState('INR');
    const [contractType, setContractType] = useState('');
    const [projectId, setProjectId] = useState('');

    const [companyData, setCompanyData] = useState<any>(null);

    useEffect(() => {
        fetchInitialData();
    }, []);

    const fetchInitialData = async () => {
        try {
            const [companyRes, clientsRes, contractRes, projectsRes] = await Promise.all([
                api.get('/company'),
                api.get('/clients?limit=100'),
                api.get(`/contracts/${params.id}`),
                api.get('/projects')
            ]);

            setCompanyData(companyRes.data.company);
            setClients(clientsRes.data.clients || []);
            setProjects(projectsRes.data || []);

            const c = contractRes.data;
            setTitle(c.title);
            setContent(c.content);
            setClientId(c.clientId);
            if (c.validFrom) setValidFrom(new Date(c.validFrom).toISOString().split('T')[0]);
            if (c.validUntil) setValidUntil(new Date(c.validUntil).toISOString().split('T')[0]);
            setContractValue(c.contractValue?.toString() || '');
            setCurrency(c.currency || 'INR');
            setContractType(c.contractType || '');
            setProjectId(c.projectId || '');

            setBaseContent(c.content);
        } catch (error) {
            toast.error('Failed to load contract data');
            router.push('/crm/contracts');
        } finally {
            setLoading(false);
        }
    };

    const fetchTemplates = async () => {
        setLoadingTemplates(true);
        try {
            const res = await api.get('/contract-templates');
            setTemplates(res.data);
            setShowTemplateModal(true);
        } catch (error) {
            toast.error('Failed to load templates');
        } finally {
            setLoadingTemplates(false);
        }
    };

    const processVariables = (text: string, clientData?: any) => {
        let processed = text;
        const now = formatDate(new Date());

        processed = processed.replace(/\[CURRENT_DATE\]/g, now);
        processed = processed.replace(/\[MY_COMPANY_NAME\]/g, companyData?.name || 'Applizor Softech');

        if (companyData?.digitalSignature) {
            const signatureUrl = resolveUrl(companyData.digitalSignature);
            const signatureHtml = `<img src="${signatureUrl}" style="max-height: 60px; vertical-align: middle;" alt="Company Signature" />`;
            processed = processed.replace(/\[COMPANY_SIGNATURE\]/g, signatureHtml);
        } else {
            processed = processed.replace(/\[COMPANY_SIGNATURE\]/g, '<strong>[PENDING SIGNATURE]</strong>');
        }

        if (clientData) {
            const replacements: Record<string, string> = {
                '\\[CLIENT_NAME\\]': clientData.name || '',
                '\\[CLIENT_COMPANY\\]': clientData.companyName || clientData.name || '',
                '\\[CLIENT_EMAIL\\]': clientData.email || '',
                '\\[CLIENT_PHONE\\]': clientData.phone || '',
                '\\[CLIENT_MOBILE\\]': clientData.mobile || '',
                '\\[CLIENT_WEBSITE\\]': clientData.website || '',
                '\\[CLIENT_TAX_NAME\\]': clientData.taxName || '',
                '\\[CLIENT_ADDRESS\\]': clientData.address || '',
                '\\[CLIENT_CITY\\]': clientData.city || '',
                '\\[CLIENT_STATE\\]': clientData.state || '',
                '\\[CLIENT_GSTIN\\]': clientData.gstin || '',
                '\\[CLIENT_PAN\\]': clientData.pan || '',
            };

            Object.entries(replacements).forEach(([key, value]) => {
                const regex = new RegExp(key, 'g');
                processed = processed.replace(regex, value);
            });
        }

        if (companyData) {
            const replacements: Record<string, string> = {
                '\\[COMPANY_NAME\\]': companyData.name || '',
                '\\[COMPANY_LEGAL_NAME\\]': companyData.legalName || companyData.name || '',
                '\\[COMPANY_EMAIL\\]': companyData.email || '',
                '\\[COMPANY_PHONE\\]': companyData.phone || '',
                '\\[COMPANY_ADDRESS\\]': companyData.address || '',
                '\\[COMPANY_GSTIN\\]': companyData.gstin || '',
                '\\[COMPANY_PAN\\]': companyData.pan || '',
            };

            Object.entries(replacements).forEach(([key, value]) => {
                const regex = new RegExp(key, 'g');
                processed = processed.replace(regex, value);
            });
        }

        const contractReplacements: Record<string, string> = {
            '\\[CONTRACT_VALUE\\]': contractValue || '0',
            '\\[CURRENCY\\]': currency || 'INR',
            '\\[VALID_FROM\\]': validFrom || '',
            '\\[VALID_UNTIL\\]': validUntil || '',
            '\\[CURRENT_DATE\\]': formatDate(new Date()),
        };

        Object.entries(contractReplacements).forEach(([key, value]) => {
            const regex = new RegExp(key, 'g');
            processed = processed.replace(regex, value);
        });
        return processed;
    };

    const handleClientChange = (id: string) => {
        setClientId(id);
        const selectedClient = clients.find(c => c.id === id);

        const selectedProject = projects.find(p => p.id === projectId);
        if (selectedProject && selectedProject.clientId !== id) setProjectId('');

        if (selectedClient && baseContent.includes('[')) {
            const newContent = processVariables(baseContent, selectedClient);
            setContent(newContent);
            toast.success('Updated with ' + selectedClient.name + '\'s details');
        }
    };

    const confirmApplyTemplate = (template: any) => {
        if (content.length > 50) {
            setConfirmDialog({
                isOpen: true,
                title: 'Overwrite content?',
                message: 'Applying this template will overwrite your current contract content. This action cannot be undone.',
                onConfirm: () => {
                    applyTemplate(template);
                    setConfirmDialog(prev => ({ ...prev, isOpen: false }));
                }
            });
        } else {
            applyTemplate(template);
        }
    };

    const applyTemplate = (template: any) => {
        setBaseContent(template.content);
        let newContent = template.content;
        const selectedClient = clients.find(c => c.id === clientId);

        if (selectedClient) {
            newContent = processVariables(newContent, selectedClient);
            toast.success('Template applied and variables filled');
        } else {
            newContent = processVariables(newContent, undefined);
            toast.success('Template applied. Select a client to fill client details.');
        }

        setContent(newContent);
        if (!title) setTitle(template.name);
        setShowTemplateModal(false);
    };

    const manualVariableFill = () => {
        const selectedClient = clients.find(c => c.id === clientId);
        if (!selectedClient) {
            toast.error('Please select a client first');
            return;
        }
        const source = baseContent.includes('[CLIENT') ? baseContent : content;
        const filled = processVariables(source, selectedClient);
        setContent(filled);
        toast.success('Contract details refreshed');
    };

    const validateForm = () => {
        if (!title.trim()) {
            toast.error('Contract title is required');
            return false;
        }
        if (!clientId) {
            toast.error('Please select a client');
            return false;
        }
        return true;
    };

    const handleSaveAndSend = async () => {
        if (!validateForm()) return;
        setSaving(true);
        try {
            await api.put(`/contracts/${params.id}`, {
                title,
                clientId,
                content,
                validFrom: validFrom ? new Date(validFrom) : null,
                validUntil: validUntil ? new Date(validUntil) : null,
                contractValue: parseFloat(contractValue) || 0,
                currency,
                contractType,
                projectId
            });
            await api.post(`/contracts/${params.id}/send`);
            toast.success('Contract updated and sent to client');
            router.push(`/crm/contracts/${params.id}`);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to send contract');
        } finally {
            setSaving(false);
        }
    };

    const handleSubmit = async (e?: React.FormEvent) => {
        if (e) e.preventDefault();
        if (!validateForm()) return;
        setSaving(true);

        try {
            await api.put(`/contracts/${params.id}`, {
                title,
                clientId,
                content,
                validFrom: validFrom ? new Date(validFrom) : null,
                validUntil: validUntil ? new Date(validUntil) : null,
                contractValue: parseFloat(contractValue) || 0,
                currency,
                contractType,
                projectId
            });
            toast.success('Contract updated successfully');
            router.push(`/crm/contracts/${params.id}`);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to update contract');
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return (
            <div className="flex justify-center items-center h-96">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    const filteredProjects = projects.filter(p => !clientId || p.clientId === clientId);

    return (
        <div className="max-w-7xl mx-auto pb-16 space-y-5 animate-fade-in">
            <ConfirmDialog
                isOpen={confirmDialog.isOpen}
                onClose={() => setConfirmDialog(prev => ({ ...prev, isOpen: false }))}
                onConfirm={confirmDialog.onConfirm}
                title={confirmDialog.title}
                message={confirmDialog.message}
                confirmText="Overwrite"
                type="warning"
            />

            {/* Template Modal */}
            <Dialog
                isOpen={showTemplateModal}
                onClose={() => setShowTemplateModal(false)}
                title="Select template"
                subtitle="Choose a starting point for your contract"
                maxWidth="2xl"
            >
                <div className="max-h-[60vh] overflow-y-auto space-y-4">
                    {loadingTemplates ? (
                        <div className="flex justify-center py-12"><LoadingSpinner /></div>
                    ) : templates.length === 0 ? (
                        <div className="text-center py-14">
                            <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto mb-3 text-[#64748b]">
                                <LayoutTemplate size={22} aria-hidden="true" />
                            </div>
                            <p className="text-[#475569] font-medium text-[13px]">No templates found.</p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                            {templates.map(t => (
                                <button
                                    key={t.id}
                                    type="button"
                                    className="text-left bg-white/80 hover:bg-white rounded-xl border border-slate-900/[0.08] hover:border-slate-900/[0.16] p-4 transition-all cursor-pointer group flex flex-col justify-between min-h-[116px]"
                                    onClick={() => confirmApplyTemplate(t)}
                                >
                                    <div>
                                        <h4 className="font-semibold text-[#0f172a] text-[13.5px]">{t.name}</h4>
                                        <p className="text-[12px] text-[#64748b] mt-1.5 line-clamp-2 leading-relaxed">
                                            {t.description || 'No description provided.'}
                                        </p>
                                    </div>
                                    <div className="mt-3 flex justify-end">
                                        <span className="text-[12px] font-medium text-[#111827] opacity-0 group-hover:opacity-100 transition-opacity">
                                            Use template →
                                        </span>
                                    </div>
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            </Dialog>

            <PageHeader
                title="Edit contract"
                subtitle="Update agreement terms and details"
                icon={FileText}
                actions={
                    <>
                        <Link
                            href={`/crm/contracts/${params.id}`}
                            className="btn-secondary gap-1.5 whitespace-nowrap"
                        >
                            <ArrowLeft size={14} aria-hidden="true" />
                            Cancel
                        </Link>
                        <button
                            type="button"
                            onClick={() => handleSubmit()}
                            disabled={saving}
                            className="btn-secondary gap-1.5 whitespace-nowrap"
                        >
                            <Save size={14} aria-hidden="true" />
                            {saving ? 'Saving...' : 'Save changes'}
                        </button>
                        <button
                            type="button"
                            onClick={handleSaveAndSend}
                            disabled={saving}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            <Send size={14} aria-hidden="true" />
                            {saving ? 'Sending...' : 'Save & send'}
                        </button>
                    </>
                }
            />

            <form onSubmit={handleSubmit} className="space-y-5">
                <div className="ent-card p-5">
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                        <div className="md:col-span-12 lg:col-span-5 ent-form-group">
                            <label className="ent-label">Contract title</label>
                            <input
                                type="text"
                                required
                                value={title}
                                onChange={(e) => setTitle(e.target.value)}
                                className="ent-input"
                                placeholder="e.g. Software Development Agreement"
                            />
                        </div>

                        <div className="md:col-span-6 lg:col-span-3 ent-form-group">
                            <CustomSelect
                                label="Client"
                                value={clientId}
                                onChange={handleClientChange}
                                placeholder="Select client"
                                searchable
                                options={[
                                    { label: 'Select client', value: '' },
                                    ...clients.map(c => ({
                                        label: `${c.name} (${c.company?.name || 'Individual'})`,
                                        value: c.id
                                    }))
                                ]}
                            />
                        </div>

                        <div className="md:col-span-6 lg:col-span-4 flex gap-3">
                            <div className="flex-1 ent-form-group">
                                <label className="ent-label">Valid from</label>
                                <input
                                    type="date"
                                    value={validFrom}
                                    onChange={(e) => setValidFrom(e.target.value)}
                                    className="ent-input"
                                />
                            </div>
                            <div className="flex-1 ent-form-group">
                                <label className="ent-label">Valid until</label>
                                <input
                                    type="date"
                                    value={validUntil}
                                    onChange={(e) => setValidUntil(e.target.value)}
                                    className="ent-input"
                                />
                            </div>
                        </div>

                        <div className="md:col-span-6 lg:col-span-3 ent-form-group">
                            <label className="ent-label">Contract value</label>
                            <input
                                type="number"
                                value={contractValue}
                                onChange={(e) => setContractValue(e.target.value)}
                                className="ent-input"
                                placeholder="0.00"
                            />
                        </div>
                        <div className="md:col-span-6 lg:col-span-2 ent-form-group">
                            <CustomSelect
                                label="Currency"
                                value={currency}
                                onChange={setCurrency}
                                searchable={false}
                                options={[
                                    { label: currencyLabel('INR'), value: 'INR' },
                                    { label: 'USD ($)', value: 'USD' },
                                    { label: 'EUR (€)', value: 'EUR' },
                                    { label: 'GBP (£)', value: 'GBP' },
                                ]}
                            />
                        </div>
                        <div className="md:col-span-6 lg:col-span-3 ent-form-group">
                            <label className="ent-label">Contract type</label>
                            <input
                                type="text"
                                value={contractType}
                                onChange={(e) => setContractType(e.target.value)}
                                className="ent-input"
                                placeholder="e.g. Service Agreement"
                            />
                        </div>
                        <div className="md:col-span-6 lg:col-span-4 ent-form-group">
                            <CustomSelect
                                label="Linked project (optional)"
                                value={projectId}
                                onChange={setProjectId}
                                placeholder="No project"
                                searchable
                                options={[
                                    { label: 'No project', value: '' },
                                    ...filteredProjects.map(p => ({ label: p.name, value: p.id }))
                                ]}
                            />
                            <p className="text-[11px] text-[#64748b] mt-1">
                                Visible in the linked project overview.
                            </p>
                        </div>
                    </div>

                    <div className="mt-5 pt-4 border-t border-slate-900/[0.06] flex flex-wrap justify-between items-center gap-3">
                        <div className="flex items-center gap-2 text-[12px] font-medium text-[#64748b]">
                            <LayoutTemplate size={14} aria-hidden="true" />
                            Document editor
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <button
                                type="button"
                                onClick={manualVariableFill}
                                className="btn-secondary gap-1.5 text-[12px] h-8 px-3 whitespace-nowrap"
                                title="Fills variables if you changed the client after loading template"
                            >
                                <Check size={13} aria-hidden="true" />
                                Refresh details
                            </button>
                            <button
                                type="button"
                                onClick={fetchTemplates}
                                className="btn-secondary gap-1.5 text-[12px] h-8 px-3 whitespace-nowrap"
                            >
                                <LayoutTemplate size={13} aria-hidden="true" />
                                Choose template
                            </button>
                        </div>
                    </div>
                </div>

                <div className="ent-card overflow-hidden p-0">
                    <PagedRichTextEditor
                        value={content}
                        onChange={setContent}
                        className="min-h-[900px] border-0"
                        showLetterhead={showLetterhead}
                        pageOneBg="/images/letterhead-page1.png"
                        continuationBg="/images/letterhead-continuation.png"
                    />
                </div>
            </form>
        </div>
    );
}
