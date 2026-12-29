'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { EmptyState } from '@/components/ui/EmptyState';
import { Plus, Edit2, Trash2, CheckCircle, CreditCard } from 'lucide-react';
import { currencyLabel } from '@/lib/format';
import { Dialog } from '@/components/ui/Dialog';

export default function SubscriptionPlansPage() {
    const [plans, setPlans] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingPlan, setEditingPlan] = useState<any>(null);
    const toast = useToast();

    // Form State
    const [name, setName] = useState('');
    const [code, setCode] = useState('');
    const [price, setPrice] = useState('');
    const [currency, setCurrency] = useState('INR');
    const [interval, setInterval] = useState('monthly');
    const [features, setFeatures] = useState('');
    const [services, setServices] = useState<any[]>([]);
    const [serviceId, setServiceId] = useState('');
    const [planType, setPlanType] = useState('SaaS');

    const fetchPlans = async () => {
        try {
            setLoading(true);
            const res = await api.get('/subscription-plans');
            setPlans(res.data || []);
        } catch (error) {
            toast.error('Failed to load plans');
        } finally {
            setLoading(false);
        }
    };

    const fetchServices = async () => {
        try {
            const res = await api.get('/services');
            setServices(res.data || []);
        } catch (error) {
            console.error('Failed to load services:', error);
        }
    };

    useEffect(() => {
        fetchPlans();
        fetchServices();
    }, []);

    const resetForm = () => {
        setName('');
        setCode('');
        setPrice('');
        setCurrency('INR');
        setInterval('monthly');
        setFeatures('');
        setServiceId('');
        setPlanType('SaaS');
        setEditingPlan(null);
    };

    const handleEdit = (plan: any) => {
        setEditingPlan(plan);
        setName(plan.name);
        setCode(plan.code);
        setPrice(plan.price.toString());
        setCurrency(plan.currency || 'INR');
        setInterval(plan.interval);
        setFeatures(plan.features?.join(', ') || '');
        setServiceId(plan.serviceId || '');
        setPlanType(plan.planType || 'SaaS');
        setIsModalOpen(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            const payload = {
                name,
                code,
                price: parseFloat(price),
                currency,
                interval,
                features: features.split(',').map(f => f.trim()).filter(f => f),
                serviceId: serviceId || null,
                planType
            };

            if (editingPlan) {
                await api.put(`/subscription-plans/${editingPlan.id}`, payload);
                toast.success('Plan updated successfully');
            } else {
                await api.post('/subscription-plans', payload);
                toast.success('Plan created successfully');
            }
            setIsModalOpen(false);
            resetForm();
            fetchPlans();
        } catch (error) {
            toast.error('Failed to save plan');
        }
    };

    const handleDelete = async (id: string) => {
        if (!confirm('Are you sure you want to delete this plan?')) return;
        try {
            await api.delete(`/subscription-plans/${id}`);
            toast.success('Plan deleted');
            fetchPlans();
        } catch (error) {
            toast.error('Failed to delete plan');
        }
    };

    return (
        <div className="space-y-5 pb-12 animate-fade-in">
            <PageHeader
                title="Subscription plans"
                subtitle="Manage company subscription packages and setup fees"
                icon={CreditCard}
                actions={
                    <button
                        type="button"
                        onClick={() => { resetForm(); setIsModalOpen(true); }}
                        className="btn-primary gap-1.5 whitespace-nowrap"
                    >
                        <Plus size={14} aria-hidden="true" /> Create plan
                    </button>
                }
            />

            {loading ? (
                <div className="ent-card flex justify-center p-12">
                    <LoadingSpinner />
                </div>
            ) : plans.length === 0 ? (
                <EmptyState
                    icon={CreditCard}
                    title="No subscription plans yet"
                    description="Create your first subscription or one-time setup package."
                    action={
                        <button
                            type="button"
                            onClick={() => { resetForm(); setIsModalOpen(true); }}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            <Plus size={14} aria-hidden="true" /> Create plan
                        </button>
                    }
                />
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                    {plans.map((plan) => (
                        <div key={plan.id} className="group ent-card ent-card-interactive p-5 flex flex-col h-full">
                            <div className="flex justify-between items-start gap-2 mb-4">
                                <div className="min-w-0">
                                    <h3 className="text-[15px] font-semibold text-[#0f172a] truncate">{plan.name}</h3>
                                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                                        <span className="text-[11px] font-mono text-[#64748b]">{plan.code}</span>
                                        {plan.service && (
                                            <span className="ent-badge ent-badge-neutral">
                                                {plan.service.name}
                                            </span>
                                        )}
                                        <span className={`ent-badge ${plan.planType === 'One-time' ? 'ent-badge-warning' : 'ent-badge-info'}`}>
                                            {plan.planType || 'SaaS'}
                                        </span>
                                    </div>
                                </div>
                                <div className="flex gap-1 shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => handleEdit(plan)}
                                        aria-label={`Edit ${plan.name}`}
                                        className="w-8 h-8 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] inline-flex items-center justify-center transition-colors"
                                    >
                                        <Edit2 size={14} aria-hidden="true" />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleDelete(plan.id)}
                                        aria-label={`Delete ${plan.name}`}
                                        className="w-8 h-8 rounded-lg hover:bg-[#fdecec] text-[#64748b] hover:text-[#be123c] inline-flex items-center justify-center transition-colors"
                                    >
                                        <Trash2 size={14} aria-hidden="true" />
                                    </button>
                                </div>
                            </div>

                            <div className="mb-5 rounded-xl bg-slate-50/85 border border-slate-900/[0.06] px-4 py-3">
                                <span className="text-[12px] text-[#64748b] font-medium mr-1">{plan.currency || 'INR'}</span>
                                <span className="text-[28px] font-semibold text-[#0f172a] tracking-[-0.03em] tabular-nums">{plan.price}</span>
                                <span className="text-[12px] text-[#64748b] font-medium ml-1">/ {plan.interval}</span>
                            </div>

                            <div className="space-y-2 mb-5 flex-grow">
                                {plan.features?.map((feature: string, i: number) => (
                                    <div key={i} className="flex items-center gap-2 text-[12.5px] text-[#334155] leading-snug">
                                        <CheckCircle size={13} className="text-[#16a34a] shrink-0" aria-hidden="true" />
                                        {feature}
                                    </div>
                                ))}
                            </div>

                            <div className="pt-3 border-t border-slate-900/[0.06]">
                                <span className={`ent-badge ${plan.isActive ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                                    <span className={`w-1.5 h-1.5 rounded-full ${plan.isActive ? 'bg-[#16a34a]' : 'bg-[#e11d48]'}`} aria-hidden="true" />
                                    {plan.isActive ? 'Active' : 'Inactive'}
                                </span>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            <Dialog
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                title={editingPlan ? 'Edit subscription plan' : 'New subscription plan'}
                subtitle="Configure pricing, billing interval, and included features"
                icon={<CreditCard size={16} />}
                maxWidth="md"
            >
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="ent-form-group">
                        <label className="ent-label">Plan name</label>
                        <input type="text" className="ent-input" value={name} onChange={e => setName(e.target.value)} required placeholder="e.g. Professional" />
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label">Internal code</label>
                        <input type="text" className="ent-input font-mono" value={code} onChange={e => setCode(e.target.value)} required placeholder="e.g. pro_monthly" />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="ent-form-group">
                            <label className="ent-label">Price</label>
                            <input type="number" className="ent-input" value={price} onChange={e => setPrice(e.target.value)} required placeholder="0.00" />
                        </div>
                        <div className="ent-form-group">
                            <CustomSelect
                                label="Currency"
                                searchable={false}
                                value={currency}
                                onChange={setCurrency}
                                options={[
                                    { label: currencyLabel('INR'), value: 'INR' },
                                    { label: 'USD ($)', value: 'USD' }
                                ]}
                            />
                        </div>
                    </div>
                    <div className="ent-form-group">
                        <CustomSelect
                            label="Interval"
                            searchable={false}
                            value={interval}
                            onChange={setInterval}
                            options={[
                                { label: 'Monthly', value: 'monthly' },
                                { label: 'Yearly', value: 'yearly' }
                            ]}
                        />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="ent-form-group">
                            <CustomSelect
                                label="Linked product / service"
                                value={serviceId}
                                onChange={setServiceId}
                                options={[
                                    { label: 'Select service', value: '' },
                                    ...services.map(s => ({ label: `${s.name} (${s.category})`, value: s.id }))
                                ]}
                            />
                        </div>
                        <div className="ent-form-group">
                            <CustomSelect
                                label="Plan type"
                                searchable={false}
                                value={planType}
                                onChange={setPlanType}
                                options={[
                                    { label: 'SaaS (Recurring)', value: 'SaaS' },
                                    { label: 'One-time (Setup / Other)', value: 'One-time' }
                                ]}
                            />
                        </div>
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label">Features (comma separated)</label>
                        <textarea className="ent-textarea min-h-[80px]" value={features} onChange={e => setFeatures(e.target.value)} placeholder="AI Writing, Unlimited Posts, etc." />
                    </div>
                    <div className="pt-4 border-t border-slate-900/[0.06] flex justify-end gap-2">
                        <button
                            type="button"
                            onClick={() => setIsModalOpen(false)}
                            className="btn-secondary whitespace-nowrap"
                        >
                            Cancel
                        </button>
                        <button type="submit" className="btn-primary whitespace-nowrap">
                            {editingPlan ? 'Save changes' : 'Create plan'}
                        </button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}
