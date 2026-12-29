
'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { usePermission } from '@/hooks/usePermission';
import Link from 'next/link';
import { ChevronLeft, Save, Globe } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { formatCurrency } from '@/lib/format';

export default function NewProjectPage() {
    const router = useRouter();
    const toast = useToast();
    const { can, user } = usePermission();

    // Form State
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [clientId, setClientId] = useState('');
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');
    const [priority, setPriority] = useState('medium');
    const [status, setStatus] = useState('planning');
    const [budget, setBudget] = useState('');

    // CMS Specific State
    const [projectType, setProjectType] = useState<string>('standard');
    const [portalName, setPortalName] = useState('');
    const [portalSubdomain, setPortalSubdomain] = useState('');
    const [portalPlan, setPortalPlan] = useState('basic');

    // Available Data
    const [clients, setClients] = useState<any[]>([]);
    const [plans, setPlans] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        const fetchData = async () => {
            try {
                const [clientsRes, plansRes] = await Promise.all([
                    api.get('/clients'),
                    api.get('/subscription-plans')
                ]);
                setClients(clientsRes.data.clients || []);
                setPlans(plansRes.data || []);

                // Set default plan if plans exist
                if (plansRes.data?.length > 0 && !portalPlan) {
                    setPortalPlan(plansRes.data[0].code);
                }
            } catch (error) {
                console.error("Failed to load initial data", error);
            }
        };
        fetchData();
    }, []);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!name) {
            toast.error('Project Title is required');
            return;
        }

        try {
            setLoading(true);
            const payload = {
                name,
                description,
                clientId: clientId || null,
                startDate: startDate || null,
                endDate: endDate || null,
                priority,
                status,
                budget: budget ? parseFloat(budget) : null,
                type: projectType,
                portalConfig: projectType === 'news_cms' ? {
                    name: portalName || name,
                    subdomain: portalSubdomain,
                    plan: portalPlan
                } : undefined
            };

            await api.post('/projects', payload);
            toast.success('Project Created Successfully');
            router.push('/projects');
        } catch (error: any) {
            console.error(error);
            toast.error(error.response?.data?.error || 'Failed to create project');
        } finally {
            setLoading(false);
        }
    };

    if (user && !can('Project', 'create')) {
        return (
            <div className="min-h-[60vh] flex items-center justify-center px-4">
                <div className="ent-card px-8 py-10 max-w-md w-full text-center">
                    <h3 className="text-base font-semibold text-slate-900">Access denied</h3>
                    <p className="text-xs text-slate-500 mt-1.5">You do not have permission to create projects.</p>
                </div>
            </div>
        );
    }

    return (
        <div className="max-w-4xl mx-auto pb-16 space-y-5">
            <div className="ent-page-header-container">
                <div className="flex items-center gap-3.5 min-w-0">
                    <Link
                        href="/projects"
                        aria-label="Back to projects"
                        className="w-9 h-9 rounded-lg bg-slate-100/80 hover:bg-slate-200/70 text-slate-600 hover:text-slate-900 flex items-center justify-center transition-colors shrink-0"
                    >
                        <ChevronLeft size={18} aria-hidden="true" />
                    </Link>
                    <div className="min-w-0">
                        <h1 className="ent-page-title">New project</h1>
                        <p className="ent-page-subtitle">Create a new project workspace and delivery timeline</p>
                    </div>
                </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
                <div className="ent-card p-5 sm:p-6 space-y-5">
                    <div className="pb-3 border-b border-slate-900/[0.06]">
                        <h3 className="text-sm font-semibold text-slate-900">Core details</h3>
                        <p className="text-xs text-slate-500 mt-0.5">Define the project name, client, and budget</p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div className="ent-form-group md:col-span-2">
                            <CustomSelect
                                label="Project type"
                                value={projectType}
                                onChange={setProjectType}
                                options={[
                                    { label: 'Standard project', value: 'standard' },
                                    { label: 'News CMS portal', value: 'news_cms', icon: <Globe size={14} className="text-sky-600" /> }
                                ]}
                                placeholder="Select type"
                            />
                        </div>

                        {projectType === 'news_cms' && (
                            <div className="md:col-span-2 bg-sky-50/60 border border-sky-200/60 rounded-xl p-5 space-y-4">
                                <h4 className="text-xs font-semibold text-sky-900 flex items-center gap-2">
                                    <span className="w-6 h-6 rounded-full bg-sky-100 text-sky-700 inline-flex items-center justify-center">
                                        <Globe size={12} aria-hidden="true" />
                                    </span>
                                    Portal configuration
                                </h4>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div className="ent-form-group">
                                        <label className="ent-label">Portal name</label>
                                        <input
                                            type="text"
                                            className="ent-input"
                                            value={portalName}
                                            onChange={e => setPortalName(e.target.value)}
                                            placeholder={name || 'My News Portal'}
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label className="ent-label">Subdomain</label>
                                        <div className="flex">
                                            <input
                                                type="text"
                                                className="ent-input rounded-r-none border-r-0"
                                                value={portalSubdomain}
                                                onChange={e => setPortalSubdomain(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                                                placeholder="news-portal"
                                            />
                                            <div className="bg-slate-100/80 border border-slate-900/[0.09] border-l-0 rounded-r-xl px-3 flex items-center text-xs text-slate-500 font-medium">
                                                .news-app.com
                                            </div>
                                        </div>
                                    </div>
                                    <div className="ent-form-group md:col-span-2">
                                        <CustomSelect
                                            label="Subscription plan"
                                            value={portalPlan}
                                            onChange={setPortalPlan}
                                            options={plans.map(p => ({
                                                label: `${p.name} (${formatCurrency(p.price, p.currency)}/${p.interval})`,
                                                value: p.code,
                                                description: p.features?.join(', ') || ''
                                            }))}
                                        />
                                    </div>
                                </div>
                            </div>
                        )}

                        <div className="ent-form-group md:col-span-2">
                            <label className="ent-label">Project title <span className="text-rose-500">*</span></label>
                            <input
                                type="text"
                                className="ent-input text-sm font-medium"
                                placeholder="e.g. Q4 Marketing Campaign"
                                value={name}
                                onChange={e => {
                                    setName(e.target.value);
                                    if (projectType === 'news_cms' && !portalName) {
                                        setPortalName(e.target.value);
                                    }
                                }}
                            />
                        </div>

                        <div className="ent-form-group md:col-span-2">
                            <label className="ent-label">Description</label>
                            <textarea
                                className="ent-textarea min-h-[100px] resize-y"
                                placeholder="Project goals and overview..."
                                value={description}
                                onChange={e => setDescription(e.target.value)}
                            />
                        </div>

                        <div className="ent-form-group">
                            <CustomSelect
                                label="Client"
                                value={clientId}
                                onChange={setClientId}
                                options={[
                                    { label: 'Internal project', value: '', icon: <Globe size={14} className="text-slate-400" /> },
                                    ...clients.map(c => ({
                                        label: c.name,
                                        value: c.id,
                                        description: c.companyName
                                    }))
                                ]}
                                placeholder="Select client"
                            />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Total budget</label>
                            <div className="relative">
                                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs font-medium">$</span>
                                <input
                                    type="number"
                                    className="ent-input pl-7 tabular-nums"
                                    placeholder="0.00"
                                    value={budget}
                                    onChange={e => setBudget(e.target.value)}
                                    disabled={projectType === 'news_cms'}
                                />
                            </div>
                        </div>
                    </div>
                </div>

                <div className="ent-card p-5 sm:p-6 space-y-5">
                    <div className="pb-3 border-b border-slate-900/[0.06]">
                        <h3 className="text-sm font-semibold text-slate-900">Timeline and status</h3>
                        <p className="text-xs text-slate-500 mt-0.5">Set target dates, priority, and initial state</p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div className="ent-form-group">
                            <label className="ent-label">Start date</label>
                            <input
                                type="date"
                                className="ent-input"
                                value={startDate}
                                onChange={e => setStartDate(e.target.value)}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">End date</label>
                            <input
                                type="date"
                                className="ent-input"
                                value={endDate}
                                onChange={e => setEndDate(e.target.value)}
                            />
                        </div>

                        <div className="ent-form-group">
                            <CustomSelect
                                label="Priority"
                                value={priority}
                                onChange={setPriority}
                                options={[
                                    { label: 'Low', value: 'low' },
                                    { label: 'Medium', value: 'medium' },
                                    { label: 'High', value: 'high' },
                                    { label: 'Urgent', value: 'urgent' }
                                ]}
                            />
                        </div>

                        <div className="ent-form-group">
                            <CustomSelect
                                label="Initial status"
                                value={status}
                                onChange={setStatus}
                                options={[
                                    { label: 'Planning', value: 'planning' },
                                    { label: 'Active', value: 'active' },
                                    { label: 'On hold', value: 'on-hold' }
                                ]}
                            />
                        </div>
                    </div>
                </div>

                <div className="flex justify-end gap-3 pt-2">
                    <Link href="/projects" className="btn-secondary whitespace-nowrap no-underline">
                        Cancel
                    </Link>
                    <button
                        type="submit"
                        disabled={loading}
                        className="btn-primary gap-2 whitespace-nowrap"
                    >
                        {loading ? <LoadingSpinner size="sm" /> : <Save size={15} aria-hidden="true" />}
                        Create project
                    </button>
                </div>
            </form>
        </div>
    );
}
