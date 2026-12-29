'use client';

import { useEffect, useState } from 'react';
import { useRouter, useParams } from 'next/navigation';
import Link from 'next/link';
import { UserPlus, Globe, BarChart3, Activity, ArrowLeft, ChevronRight, Tag, Edit } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';
import PageHeader from '@/components/ui/PageHeader';
import { CurrencySelect } from '@/components/ui/CurrencySelect';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CustomSelect } from '@/components/ui/CustomSelect';

export default function EditLeadPage() {
    const router = useRouter();
    const params = useParams();
    const toast = useToast();
    const { can, user } = usePermission();
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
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
        tags: ''
    });

    useEffect(() => {
        if (params.id) {
            loadLead(params.id as string);
        }
    }, [params.id]);

    const loadLead = async (id: string) => {
        try {
            const response = await api.get(`/leads/${id}`);
            const leadData = response.data.lead || response.data;
            setFormData({
                name: leadData.name || '',
                email: leadData.email || '',
                phone: leadData.phone || '',
                company: leadData.company || '',
                jobTitle: leadData.jobTitle || '',
                website: leadData.website || '',
                industry: leadData.industry || '',
                value: leadData.value || '',
                currency: leadData.currency || 'INR',
                source: leadData.source || 'website',
                sourceDetails: leadData.sourceDetails || '',
                status: leadData.status || 'new',
                priority: leadData.priority || 'medium',
                notes: leadData.notes || '',
                tags: Array.isArray(leadData.tags) ? leadData.tags.join(', ') : ''
            });
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to load lead');
            router.push('/leads/list');
        } finally {
            setLoading(false);
        }
    };

    const handleChange = (field: string, value: string) => {
        setFormData({ ...formData, [field]: value });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!formData.name.trim()) {
            toast.error('Lead name is required');
            return;
        }

        setSaving(true);
        try {
            const payload = {
                ...formData,
                tags: formData.tags.split(',').map(tag => tag.trim()).filter(tag => tag !== ''),
                value: formData.value ? String(formData.value) : ''
            };

            await api.put(`/leads/${params.id}`, payload);
            toast.success('Lead updated successfully');
            router.push(`/leads/${params.id}`);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to update lead');
        } finally {
            setSaving(false);
        }
    };

    if (user && !can('Lead', 'update')) {
        return <AccessDenied />;
    }

    if (loading) {
        return (
            <div className="p-20 flex flex-col items-center justify-center">
                <LoadingSpinner size="lg" />
                <p className="mt-4 text-[12px] text-[#64748b]">Loading lead details...</p>
            </div>
        );
    }

    const tabs = [
        { id: 'identity', label: 'Contact info', icon: UserPlus },
        { id: 'corporate', label: 'Company', icon: Globe },
        { id: 'strategic', label: 'Pipeline & value', icon: BarChart3 },
        { id: 'intel', label: 'Notes & tags', icon: Activity }
    ];

    return (
        <div className="space-y-5 max-w-5xl mx-auto pb-16">
            <PageHeader
                title="Edit lead"
                subtitle="Update contact details, stage, and valuation"
                icon={Edit}
                actions={
                    <Link
                        href={`/leads/${params.id}`}
                        className="btn-secondary gap-1.5 whitespace-nowrap"
                    >
                        <ArrowLeft size={14} aria-hidden="true" />
                        Back to lead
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
                                        value={formData.name}
                                        onChange={(e) => handleChange('name', e.target.value)}
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Job title</label>
                                    <input
                                        type="text"
                                        className="ent-input"
                                        value={formData.jobTitle}
                                        onChange={(e) => handleChange('jobTitle', e.target.value)}
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Email</label>
                                    <input
                                        type="email"
                                        className="ent-input"
                                        value={formData.email}
                                        onChange={(e) => handleChange('email', e.target.value)}
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Phone</label>
                                    <input
                                        type="tel"
                                        className="ent-input"
                                        value={formData.phone}
                                        onChange={(e) => handleChange('phone', e.target.value)}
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
                                        value={formData.company}
                                        onChange={(e) => handleChange('company', e.target.value)}
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Website</label>
                                    <input
                                        type="url"
                                        className="ent-input"
                                        value={formData.website}
                                        onChange={(e) => handleChange('website', e.target.value)}
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Industry</label>
                                    <input
                                        type="text"
                                        className="ent-input"
                                        value={formData.industry}
                                        onChange={(e) => handleChange('industry', e.target.value)}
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
                                        onChange={(val) => handleChange('priority', val)}
                                        className="w-full"
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <CustomSelect
                                        label="Stage"
                                        searchable={false}
                                        options={[
                                            { label: 'New', value: 'new' },
                                            { label: 'Contacted', value: 'contacted' },
                                            { label: 'Qualified', value: 'qualified' },
                                            { label: 'Proposal', value: 'proposal' },
                                            { label: 'Negotiation', value: 'negotiation' },
                                            { label: 'Won', value: 'won' },
                                            { label: 'Lost', value: 'lost' }
                                        ]}
                                        value={formData.status}
                                        onChange={(val) => handleChange('status', val)}
                                        className="w-full"
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Estimated value</label>
                                    <div className="flex gap-2">
                                        <CurrencySelect
                                            value={formData.currency}
                                            onChange={(val) => handleChange('currency', val)}
                                            className="w-24"
                                        />
                                        <input
                                            type="number"
                                            className="ent-input flex-1 tabular-nums"
                                            value={formData.value}
                                            onChange={(e) => handleChange('value', e.target.value)}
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
                                        onChange={(val) => handleChange('source', val)}
                                        className="w-full"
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
                                    value={formData.notes}
                                    onChange={(e) => handleChange('notes', e.target.value)}
                                />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Tags</label>
                                <div className="relative">
                                    <Tag className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" size={14} aria-hidden="true" />
                                    <input
                                        type="text"
                                        className="ent-input pl-10"
                                        value={formData.tags}
                                        onChange={(e) => handleChange('tags', e.target.value)}
                                    />
                                </div>
                            </div>
                        </div>
                    )}

                    <div className="flex justify-between items-center pt-6 border-t border-slate-900/[0.06] mt-8">
                        <Link href={`/leads/${params.id}`} className="btn-secondary whitespace-nowrap">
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
                                    disabled={saving}
                                    className="btn-primary whitespace-nowrap"
                                >
                                    {saving ? 'Saving...' : 'Save changes'}
                                </button>
                            )}
                        </div>
                    </div>
                </form>
            </div>
        </div>
    );
}
