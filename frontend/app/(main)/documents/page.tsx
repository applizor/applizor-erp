'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Plus, Edit, Trash2, FileText, Search, Settings, Copy, Info, X, LayoutTemplate, PenTool, Eye, Check, Download, Send, Scale, Layers } from 'lucide-react';
import api from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { Label } from '@/components/ui/Label';
import { Input } from '@/components/ui/Input';
import { Drawer } from '@/components/ui/Drawer';
import dynamic from 'next/dynamic';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { EmptyState } from '@/components/ui/EmptyState';
import { PermissionGuard } from '@/components/PermissionGuard';
import { BulkGenerateDialog } from '@/components/documents/BulkGenerateDialog';

// Heavy component — lazy-loaded client-side (bundle + first paint).
// (Lexical chunks only download when a template modal opens.)
// The `ref={...}` form can't cross a next/dynamic boundary, so this page uses
// the additive `apiRef` prop which delivers the same imperative API.
const RichTextEditor = dynamic(() => import('@/components/ui/RichTextEditor'), {
  ssr: false,
  loading: () => <div className="h-48 w-full animate-pulse rounded-md bg-slate-100" />,
});

// Variable Groups for Templates
const VARIABLE_GROUPS = {
    'Employee Details': [
        'EMPLOYEE_NAME', 
        'EMPLOYEE_CODE', 
        'EMPLOYEE_EMAIL', 
        'EMPLOYEE_PHONE', 
        'DESIGNATION', 
        'DEPARTMENT', 
        'JOINING_DATE', 
        'EXIT_DATE', 
        'DATE_OF_BIRTH', 
        'GENDER', 
        'BLOOD_GROUP', 
        'MARITAL_STATUS', 
        'CURRENT_ADDRESS', 
        'PERMANENT_ADDRESS', 
        'EMPLOYEE_STATUS', 
        'WORK_LOCATION', 
        'EMPLOYMENT_TYPE'
    ],
    'Financials': ['SALARY', 'BASIC_SALARY', 'HRA', 'ALLOWANCES', 'CTC_ANNUAL'],
    'Company Info': [
        'COMPANY_NAME', 
        'COMPANY_ADDRESS', 
        'COMPANY_PHONE', 
        'COMPANY_LOGO',
        'DATE', 
        'HR_MANAGER',
        'AUTHORIZED_SIGNATORY_SIGNATURE'
    ],
    'Client Details': [
        'CLIENT_NAME',
        'CLIENT_EMAIL',
        'CLIENT_PHONE',
        'CLIENT_ADDRESS',
        'CLIENT_CITY',
        'CLIENT_STATE',
        'CLIENT_GSTIN',
        'CLIENT_PAN',
        'CLIENT_WEBSITE'
    ]
};

import { useConfirm } from '@/context/ConfirmationContext';

export default function DocumentsPage() {
    const toast = useToast();
    const { confirm } = useConfirm();
    const [activeTab, setActiveTab] = useState<'instant' | 'templates'>('instant');

    // --- DIRECTORY & COMPANY STATE ---
    const [employees, setEmployees] = useState<any[]>([]);
    const [clients, setClients] = useState<any[]>([]);
    const [company, setCompany] = useState<any>(null);

    // --- TEMPLATE STATE ---
    const [templates, setTemplates] = useState<any[]>([]);
    const [loadingTemplates, setLoadingTemplates] = useState(false);
    const [isBulkGenerateOpen, setIsBulkGenerateOpen] = useState(false);
    const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);
    const [savingTemplate, setSavingTemplate] = useState(false);
    const [editorContent, setEditorContent] = useState('');
    const [editorRevision, setEditorRevision] = useState(0); // Key to reset editor only on open
    const [templateForm, setTemplateForm] = useState({ 
        id: '', 
        name: '', 
        type: 'General', 
        variables: [] as string[],
        pdfMarginTop: 180,
        pdfMarginBottom: 80,
        pdfMarginLeft: 40,
        pdfMarginRight: 40,
        pdfContinuationTop: 80
    });

    // --- INSTANT WRITE STATE ---
    const [generating, setGenerating] = useState(false);
    const [useLetterhead, setUseLetterhead] = useState(true);
    const [instantContent, setInstantContent] = useState('');
    const [documentTitle, setDocumentTitle] = useState('');

    // --- GENERATION WIZARD STATE ---
    const [isWizardOpen, setIsWizardOpen] = useState(false);
    const [wizardTemplate, setWizardTemplate] = useState<any>(null);
    const [selectedEmployeeId, setSelectedEmployeeId] = useState('');
    const [selectedClientId, setSelectedClientId] = useState('');
    const [wizardUseLetterhead, setWizardUseLetterhead] = useState(true);
    const [previewHtml, setPreviewHtml] = useState('');
    const [loadingPreview, setLoadingPreview] = useState(false);
    const [forging, setForging] = useState(false);

    const loadDirectory = async () => {
        try {
            const empRes = await api.get('/employees');
            if (Array.isArray(empRes.data)) {
                setEmployees(empRes.data);
            } else if (empRes.data?.data && Array.isArray(empRes.data.data)) {
                setEmployees(empRes.data.data);
            } else {
                console.warn('Unexpected employees response format:', empRes.data);
                setEmployees([]);
            }
        } catch (error: any) {
            console.error('Failed to load employees:', error);
            toast.error(error?.response?.data?.error || 'Failed to load employees');
        }

        try {
            const clientRes = await api.get('/clients');
            setClients(clientRes.data || []);
        } catch (error) {
            console.error('Failed to load clients:', error);
        }

        try {
            const companyRes = await api.get('/company');
            setCompany(companyRes.data?.company || companyRes.data || null);
        } catch (error) {
            console.error('Failed to load company details:', error);
        }
    };

    useEffect(() => {
        loadDirectory();
    }, []);

    useEffect(() => {
        if (activeTab === 'templates') {
            loadTemplates();
        }
    }, [activeTab]);

    // --- TEMPLATE ACTIONS ---
    const loadTemplates = async () => {
        try {
            setLoadingTemplates(true);
            const res = await api.get('/document-templates');
            setTemplates(res.data);
        } catch (error) {
            console.error(error);
        } finally {
            setLoadingTemplates(false);
        }
    };

    const handleSaveTemplate = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setSavingTemplate(true);
            const currentContent = editorRef.current?.getHTML() || editorContent;
            const payload = { ...templateForm, content: currentContent, variables: extractVariables(currentContent) };
            if (templateForm.id) {
                await api.put(`/document-templates/${templateForm.id}`, payload);
                toast.success('Template updated');
            } else {
                await api.post('/document-templates', payload);
                toast.success('Template created');
            }
            setIsTemplateModalOpen(false);
            loadTemplates();
        } catch (error) {
            toast.error('Failed to save template');
        } finally {
            setSavingTemplate(false);
        }
    };

    const handleDeleteTemplate = async (id: string) => {
        if (!await confirm({ message: 'Delete this template?', type: 'danger' })) return;
        try {
            await api.delete(`/document-templates/${id}`);
            toast.success('Template deleted');
            loadTemplates();
        } catch (error) {
            toast.error('Failed to delete');
        }
    };

    const openCreateTemplate = () => {
        setTemplateForm({ 
            id: '', 
            name: '', 
            type: 'General', 
            variables: [],
            pdfMarginTop: 180,
            pdfMarginBottom: 80,
            pdfMarginLeft: 40,
            pdfMarginRight: 40,
            pdfContinuationTop: 80
        });
        setEditorContent('<p>Start designing...</p>');
        setEditorRevision(prev => prev + 1);
        setIsTemplateModalOpen(true);
    };

    const openEditTemplate = (t: any) => {
        setTemplateForm({ 
            id: t.id, 
            name: t.name, 
            type: t.type, 
            variables: t.variables || [],
            pdfMarginTop: t.pdfMarginTop !== null && t.pdfMarginTop !== undefined ? t.pdfMarginTop : 180,
            pdfMarginBottom: t.pdfMarginBottom !== null && t.pdfMarginBottom !== undefined ? t.pdfMarginBottom : 80,
            pdfMarginLeft: t.pdfMarginLeft !== null && t.pdfMarginLeft !== undefined ? t.pdfMarginLeft : 40,
            pdfMarginRight: t.pdfMarginRight !== null && t.pdfMarginRight !== undefined ? t.pdfMarginRight : 40,
            pdfContinuationTop: t.pdfContinuationTop !== null && t.pdfContinuationTop !== undefined ? t.pdfContinuationTop : 80
        });
        setEditorContent(t.content || '');
        setEditorRevision(prev => prev + 1);
        setIsTemplateModalOpen(true);
    };

    // --- INSTANT WRITE ACTIONS ---
    const handleInstantGenerate = async (e: React.FormEvent) => {
        e.preventDefault();
        setGenerating(true);
        try {
            const payload = {
                recipientName: documentTitle || 'Document',
                designation: '',
                subject: documentTitle || 'Document',
                date: new Date().toISOString().split('T')[0],
                content: instantContent,
                useLetterhead
            };
            const response = await api.post('/documents/generate-instant', payload, { responseType: 'blob' });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `${(documentTitle || 'Document').replace(/\s+/g, '_')}_Letter.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove(); // Clean up
            window.URL.revokeObjectURL(url); // Free memory
            toast.success('Document forged successfully');
        } catch (error) {
            console.error(error);
            toast.error('Generation failed');
        } finally {
            setGenerating(false);
        }
    };

    // --- GENERATION WIZARD ACTIONS ---
    const extractVariables = (html: string) => {
        const matches = html.match(/\[([A-Z_]+)\]/g);
        return matches ? Array.from(new Set(matches.map(m => m.replace(/[\[\]]/g, '')))) : [];
    };

    const needsEmployee = useMemo(() => {
        if (!wizardTemplate) return false;
        const vars = extractVariables(wizardTemplate.content || '');
        return vars.some(v => 
            v.startsWith('EMPLOYEE_') || 
            ['DESIGNATION', 'DEPARTMENT', 'JOINING_DATE', 'EXIT_DATE', 'SALARY', 'CTC_ANNUAL', 'BASIC_SALARY', 'HRA', 'ALLOWANCES', 'DATE_OF_BIRTH', 'GENDER', 'BLOOD_GROUP', 'MARITAL_STATUS', 'CURRENT_ADDRESS', 'PERMANENT_ADDRESS', 'EMPLOYEE_STATUS', 'WORK_LOCATION', 'EMPLOYMENT_TYPE'].includes(v)
        );
    }, [wizardTemplate]);

    const needsClient = useMemo(() => {
        if (!wizardTemplate) return false;
        const vars = extractVariables(wizardTemplate.content || '');
        return vars.some(v => 
            v.startsWith('CLIENT_') || 
            ['CLIENT_NAME', 'CLIENT_EMAIL', 'CLIENT_PHONE', 'CLIENT_ADDRESS', 'CLIENT_COMPANY', 'CLIENT_GSTIN', 'CLIENT_PAN', 'CLIENT_WEBSITE'].includes(v)
        );
    }, [wizardTemplate]);

    const loadPreview = async () => {
        if (!wizardTemplate) return;
        
        // Wait until required values are selected
        if (needsEmployee && !selectedEmployeeId) {
            setPreviewHtml('<p class="text-slate-400 font-medium text-xs text-center py-20">Select an employee from the dropdown to load a preview.</p>');
            return;
        }
        if (needsClient && !selectedClientId) {
            setPreviewHtml('<p class="text-slate-400 font-medium text-xs text-center py-20">Select a client from the dropdown to load a preview.</p>');
            return;
        }

        try {
            setLoadingPreview(true);
            const res = await api.post('/documents/preview', {
                templateId: wizardTemplate.id,
                employeeId: selectedEmployeeId || undefined,
                clientId: selectedClientId || undefined,
                useLetterhead: wizardUseLetterhead
            });
            setPreviewHtml(res.data?.html || '<p class="text-slate-400 font-medium text-xs text-center py-20">Empty document preview.</p>');
        } catch (error) {
            console.error('Failed to load preview:', error);
            setPreviewHtml('<p class="text-rose-500 font-bold p-4 text-center">Failed to render template preview</p>');
        } finally {
            setLoadingPreview(false);
        }
    };

    useEffect(() => {
        if (isWizardOpen) {
            loadPreview();
        }
    }, [isWizardOpen, wizardTemplate, selectedEmployeeId, selectedClientId, wizardUseLetterhead]);

    const openGenerateWizard = (t: any) => {
        setWizardTemplate(t);
        setSelectedEmployeeId('');
        setSelectedClientId('');
        setWizardUseLetterhead(true);
        setPreviewHtml('');
        setIsWizardOpen(true);
    };

    const handleDownloadPdf = async () => {
        if (!wizardTemplate) return;
        try {
            setForging(true);
            const response = await api.post('/documents/generate-from-template', {
                templateId: wizardTemplate.id,
                employeeId: selectedEmployeeId || undefined,
                clientId: selectedClientId || undefined,
                useLetterhead: wizardUseLetterhead
            }, { responseType: 'blob' });
            
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `${wizardTemplate.name.replace(/\s+/g, '_')}_Forged.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
            toast.success('Document downloaded successfully');
        } catch (error) {
            console.error(error);
            toast.error('Failed to download PDF');
        } finally {
            setForging(false);
        }
    };

    const handleSaveAndIssue = async () => {
        if (!wizardTemplate) return;
        try {
            setForging(true);
            await api.post('/documents/publish', {
                templateId: wizardTemplate.id,
                employeeId: selectedEmployeeId || undefined,
                clientId: selectedClientId || undefined,
                useLetterhead: wizardUseLetterhead,
                saveAsDraft: false
            });
            toast.success('Document forged and saved to profile files');
            setIsWizardOpen(false);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to save document');
        } finally {
            setForging(false);
        }
    };

    // --- UTILS ---
    const editorRef = useRef<any>(null);

    const insertVariable = (variable: string) => {
        if (editorRef.current) {
            editorRef.current.insertContent(`[${variable}]`);
        } else {
            console.warn('Lexical instance not ready');
        }
    };

    // Computed letterhead variables for live preview
    const showLetterheadBackground = wizardUseLetterhead && company?.letterhead && !company.letterhead.split('?')[0].toLowerCase().endsWith('.pdf');

    const previewTopPadding = useMemo(() => {
        if (!wizardUseLetterhead) return 40;
        return wizardTemplate?.pdfMarginTop !== null && wizardTemplate?.pdfMarginTop !== undefined
            ? Number(wizardTemplate.pdfMarginTop)
            : (company?.pdfMarginTop || 180);
    }, [wizardUseLetterhead, wizardTemplate, company]);

    const previewBottomPadding = useMemo(() => {
        if (!wizardUseLetterhead) return 40;
        return wizardTemplate?.pdfMarginBottom !== null && wizardTemplate?.pdfMarginBottom !== undefined
            ? Number(wizardTemplate.pdfMarginBottom)
            : (company?.pdfMarginBottom || 80);
    }, [wizardUseLetterhead, wizardTemplate, company]);

    const previewLeftPadding = useMemo(() => {
        if (!wizardUseLetterhead) return 40;
        return wizardTemplate?.pdfMarginLeft !== null && wizardTemplate?.pdfMarginLeft !== undefined
            ? Number(wizardTemplate.pdfMarginLeft)
            : (company?.pdfMarginLeft || 40);
    }, [wizardUseLetterhead, wizardTemplate, company]);

    const previewRightPadding = useMemo(() => {
        if (!wizardUseLetterhead) return 40;
        return wizardTemplate?.pdfMarginRight !== null && wizardTemplate?.pdfMarginRight !== undefined
            ? Number(wizardTemplate.pdfMarginRight)
            : (company?.pdfMarginRight || 40);
    }, [wizardUseLetterhead, wizardTemplate, company]);

    return (
        <div className="max-w-7xl mx-auto pb-20 space-y-5">

            {/* Page Header & Tabs */}
            <div className="ent-page-header-container">
                <div className="flex items-center gap-3.5">
                    <div className="ent-icon-box">
                        <FileText size={18} aria-hidden="true" />
                    </div>
                    <div>
                        <h1 className="ent-page-title">Documents</h1>
                        <p className="ent-page-subtitle">Draft one-off letters or generate PDFs from templates.</p>
                    </div>
                </div>
                <div className="ent-seg-tabs">
                    <button
                        type="button"
                        onClick={() => setActiveTab('instant')}
                        data-active={activeTab === 'instant' ? 'true' : 'false'}
                        className="ent-seg-tab inline-flex items-center gap-1.5"
                    >
                        <PenTool size={13} /> Quick write
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('templates')}
                        data-active={activeTab === 'templates' ? 'true' : 'false'}
                        className="ent-seg-tab inline-flex items-center gap-1.5"
                    >
                        <LayoutTemplate size={13} /> Templates
                    </button>
                </div>
            </div>

            {/* --- INSTANT TAB --- */}
            {activeTab === 'instant' && (
                <div className="ent-card p-6 md:p-7">
                    <div className="ent-tip-card p-4 mb-6 flex flex-wrap items-center gap-4">
                        <div className="w-9 h-9 rounded-full bg-white text-slate-700 flex items-center justify-center shrink-0">
                            <FileText size={16} />
                        </div>
                        <div className="min-w-0 flex-1">
                            <h4 className="text-xs font-semibold text-slate-900">Quick letter mode</h4>
                            <p className="text-xs text-slate-600 mt-0.5">
                                Use this for one-off letters. Content can optionally be placed on your company letterhead.
                            </p>
                        </div>
                        <label htmlFor="lh-toggle" className="ml-auto flex items-center gap-2 bg-white px-3 py-1.5 rounded-lg border border-slate-200/70 text-xs font-medium text-slate-700 cursor-pointer">
                            <input
                                id="lh-toggle"
                                type="checkbox"
                                checked={useLetterhead}
                                onChange={(e) => setUseLetterhead(e.target.checked)}
                                className="rounded border-slate-300 text-[#111827] focus:ring-slate-900"
                            />
                            Use letterhead
                        </label>
                    </div>

                    <form onSubmit={handleInstantGenerate} className="space-y-5 max-w-5xl mx-auto">
                        <div className="ent-form-group">
                            <Label>Document title *</Label>
                            <Input
                                value={documentTitle}
                                onChange={e => setDocumentTitle(e.target.value)}
                                required
                                placeholder="e.g. Appointment Letter, Non-Disclosure Agreement, Company Policy"
                            />
                        </div>

                        <div className="ent-form-group">
                            <Label className="mb-1.5 block">Body content *</Label>
                            <div className="bg-white rounded-xl border border-slate-200/80 overflow-hidden min-h-[400px]">
                                <RichTextEditor
                                    value={instantContent}
                                    placeholder="Type your letter content here..."
                                    onChange={setInstantContent}
                                />
                            </div>
                        </div>

                        <div className="flex justify-end pt-4 border-t border-slate-100 mt-6">
                            <Button type="submit" disabled={generating} className="btn-primary min-w-[180px] whitespace-nowrap">
                                {generating ? <><LoadingSpinner size="sm" className="mr-2" /> Generating PDF...</> : 'Generate PDF'}
                            </Button>
                        </div>
                    </form>
                </div>
            )}

            {/* --- TEMPLATES TAB --- */}
            {activeTab === 'templates' && (
                <div className="space-y-5">
                    <div className="flex flex-wrap justify-end gap-2.5">
                        <PermissionGuard module="Document" action="create">
                            <Button variant="secondary" onClick={() => setIsBulkGenerateOpen(true)}>
                                <Layers size={15} className="mr-2" /> Bulk generate
                            </Button>
                        </PermissionGuard>
                        <Button onClick={openCreateTemplate} variant="primary">
                            <Plus size={15} className="mr-2" /> New template
                        </Button>
                    </div>

                    {loadingTemplates ? (
                        <div className="flex justify-center py-20"><LoadingSpinner size="lg" /></div>
                    ) : templates.length === 0 ? (
                        <EmptyState
                            icon={LayoutTemplate}
                            title="No templates yet"
                            description="Create your first template to automate documents."
                        />
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                            {templates.map(t => (
                                <div key={t.id} className="ent-card ent-card-interactive group">
                                    <div className="p-5 h-full flex flex-col">
                                        <div className="flex justify-between items-start mb-4">
                                            <div className="w-9 h-9 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                                                <FileText size={17} />
                                            </div>
                                            <span className={`ent-badge ${t.isActive ? 'ent-badge-success' : 'ent-badge-neutral'}`}>{t.type}</span>
                                        </div>
                                        <h3 className="text-sm font-semibold text-slate-900 mb-1 truncate pr-2">{t.name}</h3>
                                        <p className="text-xs text-slate-500 mb-5 tabular-nums">{extractVariables(t.content || '').length} variables</p>
                                        <div className="mt-auto pt-3.5 border-t border-slate-100 flex items-center justify-between gap-2">
                                            <button
                                                type="button"
                                                onClick={() => openGenerateWizard(t)}
                                                className="btn-primary !py-1.5 !px-3 text-xs flex items-center gap-1.5 whitespace-nowrap"
                                            >
                                                <PenTool size={12} /> Generate
                                            </button>
                                            <div className="flex gap-1">
                                                <button type="button" onClick={() => openEditTemplate(t)} className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-slate-900 hover:bg-slate-100 transition-colors" title="Edit template" aria-label={`Edit ${t.name}`}><Edit size={13} /></button>
                                                <button type="button" onClick={() => handleDeleteTemplate(t.id)} className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors" title="Delete template" aria-label={`Delete ${t.name}`}><Trash2 size={13} /></button>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}


            {/* TEMPLATE EDITOR DRAWER (Replaces Dialog) */}
            <Drawer isOpen={isTemplateModalOpen} onClose={() => setIsTemplateModalOpen(false)} title="Template studio">
                <form onSubmit={handleSaveTemplate} className="h-full flex flex-col bg-slate-50">
                    <div className="flex-1 flex overflow-hidden">

                        {/* Sidebar */}
                        <div className="w-80 flex-shrink-0 border-r border-slate-200 bg-white overflow-y-auto p-6 space-y-6">
                            {/* Configuration Config */}
                            <div className="space-y-4">
                                <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-2">
                                    <Settings size={14} className="text-slate-600" /> Configuration
                                </h4>
                                <div className="space-y-3">
                                    <div>
                                        <Label className="ent-label mb-1">Template name</Label>
                                        <Input
                                            value={templateForm.name}
                                            onChange={e => setTemplateForm({ ...templateForm, name: e.target.value })}
                                            required
                                            placeholder="Offer letter template..."
                                        />
                                    </div>
                                    <div>
                                        <Label className="ent-label mb-1">Category</Label>
                                        <CustomSelect
                                            searchable={false}
                                            ariaLabel="Template category"
                                            value={templateForm.type}
                                            onChange={val => setTemplateForm({ ...templateForm, type: val })}
                                            options={['General', 'Offer Letter', 'Contract', 'Notice', 'Certificate'].map(t => ({
                                                label: t,
                                                value: t,
                                            }))}
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* Layout Settings (A4) */}
                            <div className="space-y-3 pt-4 border-t border-slate-100">
                                <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-2">
                                    <Scale size={14} className="text-slate-600" /> Layout &amp; margins
                                </h4>
                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <Label className="text-[11px] text-slate-500 font-medium mb-1 block">First page top (px)</Label>
                                        <Input
                                            type="number"
                                            value={templateForm.pdfMarginTop}
                                            onChange={e => setTemplateForm({ ...templateForm, pdfMarginTop: parseInt(e.target.value) || 0 })}
                                            required
                                        />
                                    </div>
                                    <div>
                                        <Label className="text-[11px] text-slate-500 font-medium mb-1 block">Next page top (px)</Label>
                                        <Input
                                            type="number"
                                            value={templateForm.pdfContinuationTop}
                                            onChange={e => setTemplateForm({ ...templateForm, pdfContinuationTop: parseInt(e.target.value) || 0 })}
                                            required
                                        />
                                    </div>
                                    <div>
                                        <Label className="text-[11px] text-slate-500 font-medium mb-1 block">Bottom margin (px)</Label>
                                        <Input
                                            type="number"
                                            value={templateForm.pdfMarginBottom}
                                            onChange={e => setTemplateForm({ ...templateForm, pdfMarginBottom: parseInt(e.target.value) || 0 })}
                                            required
                                        />
                                    </div>
                                    <div>
                                        <Label className="text-[11px] text-slate-500 font-medium mb-1 block">Left margin (px)</Label>
                                        <Input
                                            type="number"
                                            value={templateForm.pdfMarginLeft}
                                            onChange={e => setTemplateForm({ ...templateForm, pdfMarginLeft: parseInt(e.target.value) || 0 })}
                                            required
                                        />
                                    </div>
                                    <div className="col-span-2">
                                        <Label className="text-[11px] text-slate-500 font-medium mb-1 block">Right margin (px)</Label>
                                        <Input
                                            type="number"
                                            value={templateForm.pdfMarginRight}
                                            onChange={e => setTemplateForm({ ...templateForm, pdfMarginRight: parseInt(e.target.value) || 0 })}
                                            required
                                        />
                                    </div>
                                </div>
                            </div>

                            <hr className="border-slate-100" />

                            {/* Variables Panel */}
                            <div className="space-y-5">
                                <div className="flex items-center justify-between">
                                    <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-2">
                                        <Copy size={14} className="text-slate-600" /> Variables
                                    </h4>
                                </div>
                                {Object.entries(VARIABLE_GROUPS).map(([group, vars]) => (
                                    <div key={group} className="space-y-2">
                                        <h5 className="text-[11.5px] font-medium text-slate-500">{group}</h5>
                                        <div className="flex flex-wrap gap-1.5">
                                            {vars.map(v => (
                                                <button
                                                    key={v}
                                                    type="button"
                                                    onMouseDown={(e) => e.preventDefault()}
                                                    onClick={() => insertVariable(v)}
                                                    className="text-[11px] font-medium text-slate-700 bg-slate-100 border border-slate-200/70 px-2.5 py-1 rounded-md hover:bg-slate-200/70 transition-colors"
                                                    title={`Insert [${v}]`}
                                                >
                                                    {v}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>

                        {/* Editor Area */}
                        <div className="flex-1 flex flex-col h-full overflow-hidden bg-slate-100 p-6">
                            <div className="flex-1 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex flex-col">
                                <RichTextEditor
                                    apiRef={editorRef}
                                    value={editorContent}
                                    placeholder="Start designing your template..."
                                    onChange={setEditorContent}
                                />
                            </div>
                        </div>
                    </div>

                    {/* Footer Actions */}
                    <div className="flex-shrink-0 px-8 py-4 bg-white border-t border-slate-200 flex justify-end gap-2.5 z-10">
                        <Button type="button" variant="secondary" onClick={() => setIsTemplateModalOpen(false)}>Cancel</Button>
                        <Button type="submit" disabled={savingTemplate} variant="primary" className="min-w-[140px]">
                            {savingTemplate ? <LoadingSpinner size="sm" /> : 'Save template'}
                        </Button>
                    </div>
                </form>
            </Drawer>


            {/* DOCUMENT GENERATOR DRAWER */}
            <Drawer isOpen={isWizardOpen} onClose={() => setIsWizardOpen(false)} title="Generate document">
                <div className="h-full flex flex-col bg-slate-50">
                    <div className="flex-1 flex overflow-hidden">
                        
                        {/* Control Panel Sidebar */}
                        <div className="w-80 flex-shrink-0 border-r border-slate-200 bg-white overflow-y-auto p-6 space-y-6">
                            <div>
                                <h3 className="text-xs font-medium text-slate-400">Selected template</h3>
                                <p className="text-sm font-semibold text-slate-900 mt-1 truncate">{wizardTemplate?.name}</p>
                                <span className="ent-badge ent-badge-info mt-1.5">{wizardTemplate?.type}</span>
                            </div>

                            <hr className="border-slate-100" />

                            <div className="space-y-4">
                                <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                                    <PenTool size={12} className="text-slate-600" /> Recipient
                                </h4>

                                {needsEmployee && (
                                    <div className="ent-form-group">
                                        <Label className="ent-label mb-1">Employee *</Label>
                                        <CustomSelect
                                            options={[
                                                { label: 'Select employee', value: '' },
                                                ...employees.map(e => ({ label: `${e.firstName} ${e.lastName || ''} (${e.email || 'No email'})`, value: e.id }))
                                            ]}
                                            value={selectedEmployeeId}
                                            onChange={setSelectedEmployeeId}
                                            className="w-full"
                                        />
                                    </div>
                                )}

                                {needsClient && (
                                    <div className="ent-form-group">
                                        <Label className="ent-label mb-1">Client *</Label>
                                        <CustomSelect
                                            options={[
                                                { label: 'Select client', value: '' },
                                                ...clients.map(c => ({ label: `${c.name} (${c.email || 'No email'})`, value: c.id }))
                                            ]}
                                            value={selectedClientId}
                                            onChange={setSelectedClientId}
                                            className="w-full"
                                        />
                                    </div>
                                )}

                                {!needsEmployee && !needsClient && (
                                    <div className="p-3 bg-white/75 rounded-xl border border-slate-900/[0.08]">
                                        <p className="text-xs text-slate-500 leading-relaxed">
                                            This template requires no employee or client variables and can be generated directly.
                                        </p>
                                    </div>
                                )}

                                <label htmlFor="wiz-lh" className="flex items-center justify-between p-3 bg-white/75 border border-slate-900/[0.08] rounded-xl cursor-pointer select-none">
                                    <span className="text-xs font-medium text-slate-700">Overlay letterhead</span>
                                    <input
                                        id="wiz-lh"
                                        type="checkbox"
                                        checked={wizardUseLetterhead}
                                        onChange={e => setWizardUseLetterhead(e.target.checked)}
                                        className="rounded border-slate-300 text-[#111827] focus:ring-slate-900"
                                    />
                                </label>
                            </div>

                            <hr className="border-slate-100" />

                            <div className="space-y-2">
                                <h4 className="text-xs font-medium text-slate-500">Template variables</h4>
                                <div className="flex flex-wrap gap-1.5">
                                    {wizardTemplate && extractVariables(wizardTemplate.content || '').map(v => (
                                        <span key={v} className="ent-badge ent-badge-neutral">
                                            {v}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        </div>

                        {/* Live Sandbox Preview Area */}
                        <div className="flex-1 flex flex-col bg-slate-200 p-6 overflow-y-auto">
                            <span className="text-xs font-medium text-slate-600 block mb-3">Live document preview (A4)</span>
                            
                            <div className="flex-1 flex items-start justify-center min-h-[900px] w-full">
                                {loadingPreview ? (
                                    <div className="w-full h-96 flex items-center justify-center bg-white rounded-xl shadow border border-slate-200">
                                        <div className="text-center">
                                            <LoadingSpinner size="lg" className="mx-auto mb-2 text-[#111827]" />
                                            <p className="text-xs font-medium text-slate-500">Rendering preview...</p>
                                        </div>
                                    </div>
                                ) : !previewHtml ? (
                                    <div className="w-full h-96 flex items-center justify-center bg-white rounded-xl shadow border border-slate-200">
                                        <p className="text-xs font-medium text-slate-500">Select a recipient to load the preview</p>
                                    </div>
                                ) : (
                                    <div 
                                        className="a4-preview-sheet select-none bg-white shadow-lg border border-slate-300 rounded max-w-[800px] w-full min-h-[1100px] relative"
                                        style={{
                                            backgroundImage: showLetterheadBackground ? `url('${company.letterhead}')` : 'none',
                                            backgroundSize: '100% 100%',
                                            backgroundRepeat: 'no-repeat',
                                            paddingTop: `${previewTopPadding}px`,
                                            paddingBottom: `${previewBottomPadding}px`,
                                            paddingLeft: `${previewLeftPadding}px`,
                                            paddingRight: `${previewRightPadding}px`
                                        }}
                                    >
                                        <div className="prose prose-sm max-w-none text-slate-900" dangerouslySetInnerHTML={{ __html: previewHtml }} />
                                    </div>
                                )}
                            </div>
                        </div>

                    </div>

                    {/* Footer Actions */}
                    <div className="flex-shrink-0 px-8 py-4 bg-white border-t border-slate-200 flex justify-end gap-2.5 z-10 shadow-sm">
                        <Button type="button" variant="secondary" onClick={() => setIsWizardOpen(false)}>
                            Cancel
                        </Button>
                        <Button
                            type="button"
                            variant="secondary"
                            onClick={handleDownloadPdf}
                            disabled={forging || (needsEmployee && !selectedEmployeeId) || (needsClient && !selectedClientId)}
                        >
                            {forging ? <LoadingSpinner size="sm" /> : <><Download size={14} className="mr-1.5" /> Download PDF</>}
                        </Button>
                        <Button
                            type="button"
                            variant="primary"
                            onClick={handleSaveAndIssue}
                            disabled={forging || (needsEmployee && !selectedEmployeeId) || (needsClient && !selectedClientId)}
                        >
                            {forging ? <LoadingSpinner size="sm" /> : <><Check size={14} className="mr-1.5" /> Save &amp; Issue</>}
                        </Button>
                    </div>
                </div>
            </Drawer>

            {/* BULK GENERATE DIALOG (one template → many employees) */}
            <BulkGenerateDialog
                isOpen={isBulkGenerateOpen}
                onClose={() => setIsBulkGenerateOpen(false)}
                templates={templates}
                employees={employees}
            />

        </div>
    );
}
