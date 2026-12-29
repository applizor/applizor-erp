'use client';

import { useToast } from '@/hooks/useToast';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { UserPlus, Globe, BarChart3, Activity, ArrowLeft, ChevronRight, Tag } from 'lucide-react';
import api from '@/lib/api';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';
import PageHeader from '@/components/ui/PageHeader';
import { CurrencySelect } from '@/components/ui/CurrencySelect';
import { CustomSelect } from '@/components/ui/CustomSelect';

export default function CreateLeadPage() {
    const { can, user } = usePermission();

    if (user && !can('Lead', 'create')) {
        return <AccessDenied />;
    }

    return <CreateLeadForm />;
}

function CreateLeadForm() {
    const toast = useToast();
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [activeTab, setActiveTab] = useState('identity');

    const [formData, setFormData] = useState({
        name: '',
        email: '',
        phone: '',
        company: '',
        jobTitle: '',
        website: '',
        industry: '',
        value: '',
        currency: 'INR',
        source: 'website',
        sourceDetails: '',
        status: 'new',
        priority: 'medium',
        notes: '',
        tags: '',
    });

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);

        const payload = {
            ...formData,
            tags: formData.tags.split(',').map(tag => tag.trim()).filter(tag => tag !== ''),
            value: formData.value ? String(formData.value) : '',
        };

        try {
            await api.post('/leads', payload);
            toast.success('Lead created successfully');
            router.push('/leads/list');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to create lead');
        } finally {
            setLoading(false);
        }
    };

    const tabs = [
        { id: 'identity', label: 'Contact info', icon: UserPlus },
        { id: 'corporate', label: 'Company', icon: Globe },
        { id: 'strategic', label: 'Pipeline & value', icon: BarChart3 },
        { id: 'intel', label: 'Notes & tags', icon: Activity }
    ];

    return (
        <div className="space-y-5 max-w-5xl mx-auto pb-16">
            <PageHeader
                title="Add lead"
                subtitle="Create a new prospect in your sales pipeline"
                icon={UserPlus}
                actions={
                    <Link
                        href="/leads/list"
                        className="btn-secondary gap-1.5 whitespace-nowrap"
                    >
                        <ArrowLeft size={14} aria-hidden="true" />
                        Back to leads
                    </Link>
                }
            />

            <div>
                <div className="ent-seg-tabs mb-4 overflow-x-auto no-scrollbar max-w-full" role="tablist" aria-label="Lead sections">
                    {tabs.map((tab) => {
                        const Icon = tab.icon;
                        return (
                            <button
                                key={tab.id}
                                type="button"
                                role="tab"
                                aria-selected={activeTab === tab.id}
                                data-active={activeTab === tab.id}
                                onClick={() => setActiveTab(tab.id)}
                                className="ent-seg-tab inline-flex items-center gap-1.5"
                            >
                                <Icon size={13} aria-hidden="true" />
                                {tab.label}
                            </button>
                        );
                    })}
                </div>

                <form onSubmit={handleSubmit} className="ent-card p-6 md:p-8">
                    {activeTab === 'identity' && (
                        <div className="space-y-5 animate-fade-in">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                <div className="ent-form-group">
                                    <label className="ent-label">Full name <span className="text-rose-500">*</span></label>
                                    <input
                                        type="text"
                                        required
                                        className="ent-input"
                                        placeholder="e.g. Nathan Drake"
                                        value={formData.name}
                                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Job title</label>
                                    <input
                                        type="text"
                                        className="ent-input"
                                        placeholder="e.g. VP of Operations"
                                        value={formData.jobTitle}
                                        onChange={(e) => setFormData({ ...formData, jobTitle: e.target.value })}
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Email</label>
                                    <input
                                        type="email"
                                        className="ent-input"
                                        placeholder="e.g. nathan@example.com"
                                        value={formData.email}
                                        onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Phone</label>
                                    <input
                                        type="tel"
                                        className="ent-input"
                                        placeholder="e.g. +1 (555) 000-0000"
                                        value={formData.phone}
                                        onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                                    />
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'corporate' && (
                        <div className="space-y-5 animate-fade-in">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                <div className="ent-form-group">
                                    <label className="ent-label">Company name</label>
                                    <input
                                        type="text"
                                        className="ent-input"
                                        placeholder="e.g. Acme Corp"
                                        value={formData.company}
                                        onChange={(e) => setFormData({ ...formData, company: e.target.value })}
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Website</label>
                                    <input
                                        type="url"
                                        className="ent-input"
                                        placeholder="https://www.example.com"
                                        value={formData.website}
                                        onChange={(e) => setFormData({ ...formData, website: e.target.value })}
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Industry</label>
                                    <input
                                        type="text"
                                        className="ent-input"
                                        placeholder="e.g. Technology & SaaS"
                                        value={formData.industry}
                                        onChange={(e) => setFormData({ ...formData, industry: e.target.value })}
                                    />
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'strategic' && (
                        <div className="space-y-5 animate-fade-in">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                <div className="ent-form-group">
                                    <CustomSelect
                                        label="Priority"
                                        searchable={false}
                                        options={[
                                            { label: 'Low', value: 'low' },
                                            { label: 'Medium', value: 'medium' },
                                            { label: 'High', value: 'high' },
                                            { label: 'Urgent', value: 'urgent' }
                                        ]}
                                        value={formData.priority}
                                        onChange={(val) => setFormData({ ...formData, priority: val })}
                                        className="w-full"
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Estimated value</label>
                                    <div className="flex gap-2">
                                        <CurrencySelect
                                            value={formData.currency}
                                            onChange={(val) => setFormData({ ...formData, currency: val })}
                                            className="w-24"
                                        />
                                        <input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            className="ent-input flex-1 tabular-nums"
                                            placeholder="0.00"
                                            value={formData.value}
                                            onChange={(e) => setFormData({ ...formData, value: e.target.value })}
                                        />
                                    </div>
                                </div>
                                <div className="ent-form-group">
                                    <CustomSelect
                                        label="Lead source"
                                        searchable={false}
                                        options={[
                                            { label: 'Website', value: 'website' },
                                            { label: 'Referral', value: 'referral' },
                                            { label: 'LinkedIn', value: 'linkedin' },
                                            { label: 'Cold call', value: 'cold_call' },
                                            { label: 'Social media', value: 'social_media' },
                                            { label: 'Other', value: 'other' }
                                        ]}
                                        value={formData.source}
                                        onChange={(val) => setFormData({ ...formData, source: val })}
                                        className="w-full"
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Campaign or source details</label>
                                    <input
                                        type="text"
                                        className="ent-input"
                                        placeholder="e.g. Q3 Webinar"
                                        value={formData.sourceDetails}
                                        onChange={(e) => setFormData({ ...formData, sourceDetails: e.target.value })}
                                    />
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'intel' && (
                        <div className="space-y-5 animate-fade-in">
                            <div className="ent-form-group">
                                <label className="ent-label">Notes</label>
                                <textarea
                                    className="ent-textarea min-h-[120px] resize-none"
                                    placeholder="Add background context, call notes, or requirements..."
                                    value={formData.notes}
                                    onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                                />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Tags</label>
                                <div className="relative">
                                    <Tag className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" size={14} aria-hidden="true" />
                                    <input
                                        type="text"
                                        className="ent-input pl-10"
                                        placeholder="e.g. enterprise, saas, q4 (comma-separated)"
                                        value={formData.tags}
                                        onChange={(e) => setFormData({ ...formData, tags: e.target.value })}
                                    />
                                </div>
                            </div>
                        </div>
                    )}

                    <div className="flex justify-between items-center pt-6 border-t border-slate-900/[0.06] mt-8">
                        <Link href="/leads/list" className="btn-secondary whitespace-nowrap">
                            Cancel
                        </Link>

                        <div className="flex items-center gap-3">
                            {activeTab !== 'intel' ? (
                                <button
                                    type="button"
                                    onClick={() => {
                                        const currIdx = tabs.findIndex(t => t.id === activeTab);
                                        if (currIdx < tabs.length - 1) setActiveTab(tabs[currIdx + 1].id);
                                    }}
                                    className="btn-primary gap-1.5 whitespace-nowrap"
                                >
                                    Next step <ChevronRight size={14} aria-hidden="true" />
                                </button>
                            ) : (
                                <button
                                    type="submit"
                                    disabled={loading}
                                    className="btn-primary whitespace-nowrap"
                                >
                                    {loading ? 'Saving...' : 'Save lead'}
                                </button>
                            )}
                        </div>
                    </div>
                </form>
            </div>
        </div>
    );
}
