'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import AccessDenied from '@/components/AccessDenied';
import { useSuperAdminAccess } from '@/hooks/useSuperAdminAccess';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { EmptyState } from '@/components/ui/EmptyState';
import { Plus, Edit2, Trash2, Check, CheckCircle2, Layers } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';

interface TenantPlan {
  id: string;
  name: string;
  code: string;
  description: string | null;
  price: string;
  currency: string;
  billingInterval: string;
  maxUsers: number;
  maxStorageGb: number;
  maxCompanies: number;
  enabledModules: Record<string, boolean> | null;
  features: Record<string, boolean> | null;
  isActive: boolean;
  sortOrder: number;
}

const AVAILABLE_MODULES = [
  { key: 'hrms', label: 'HRMS (Core People, Attendance & Leaves)' },
  { key: 'payroll', label: 'Payroll Engine' },
  { key: 'clients', label: 'Clients Directory' },
  { key: 'invoices', label: 'Invoices & Billing' },
  { key: 'projects', label: 'Projects & Tasks' },
  { key: 'crm', label: 'CRM & Lead Pipeline' },
  { key: 'accounting', label: 'Chart of Accounts & Ledger' },
  { key: 'recruitment', label: 'Recruitment (ATS)' },
  { key: 'lms', label: 'LMS (Academy)' },
];

const AVAILABLE_FEATURES = [
  { key: 'apiAccess', label: 'Developer API Access' },
  { key: 'customBranding', label: 'Custom Branding (Logo & Assets)' },
  { key: 'prioritySupport', label: 'Priority Support Callback' },
  { key: 'aiFeatures', label: 'AI Center & Automation' },
  { key: 'whiteLabel', label: 'White-label Client Portals' },
];

export default function PlansPage() {
  const hasAccess = useSuperAdminAccess();
  const [plans, setPlans] = useState<TenantPlan[]>([]);
  const [currencies, setCurrencies] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<TenantPlan | null>(null);

  // Form state
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [billingInterval, setBillingInterval] = useState('monthly');
  const [maxUsers, setMaxUsers] = useState(5);
  const [maxStorageGb, setMaxStorageGb] = useState(1);
  const [maxCompanies, setMaxCompanies] = useState(1);
  const [sortOrder, setSortOrder] = useState(0);
  const [selectedModules, setSelectedModules] = useState<Record<string, boolean>>({});
  const [selectedFeatures, setSelectedFeatures] = useState<Record<string, boolean>>({});

  const toast = useToast();

  const fetchPlans = async () => {
    try {
      setLoading(true);
      const res = await api.get('/platform/plans/all');
      setPlans(res.data || []);
    } catch (error) {
      try {
        const res = await api.get('/platform/plans');
        setPlans(res.data || []);
      } catch {
        toast.error('Failed to load subscription plans');
      }
    } finally {
      setLoading(false);
    }
  };

  const fetchCurrencies = async () => {
    try {
      const res = await api.get('/platform/currencies');
      setCurrencies(res.data || []);
    } catch (error) {
      console.error('Failed to load currencies:', error);
    }
  };

  useEffect(() => {
    if (!hasAccess) return;
    fetchPlans();
    fetchCurrencies();
  }, [hasAccess]);

  const resetForm = () => {
    setName('');
    setCode('');
    setDescription('');
    setPrice('');
    setCurrency('INR');
    setBillingInterval('monthly');
    setMaxUsers(5);
    setMaxStorageGb(1);
    setMaxCompanies(1);
    setSortOrder(0);
    setEditingPlan(null);

    const modulesInit: Record<string, boolean> = {};
    AVAILABLE_MODULES.forEach(m => modulesInit[m.key] = false);
    setSelectedModules(modulesInit);

    const featuresInit: Record<string, boolean> = {};
    AVAILABLE_FEATURES.forEach(f => featuresInit[f.key] = false);
    setSelectedFeatures(featuresInit);
  };

  const handleEdit = (plan: TenantPlan) => {
    setEditingPlan(plan);
    setName(plan.name);
    setCode(plan.code);
    setDescription(plan.description || '');
    setPrice(plan.price);
    setCurrency(plan.currency);
    setBillingInterval(plan.billingInterval);
    setMaxUsers(plan.maxUsers);
    setMaxStorageGb(plan.maxStorageGb);
    setMaxCompanies(plan.maxCompanies);
    setSortOrder(plan.sortOrder);

    const modulesMap: Record<string, boolean> = {};
    AVAILABLE_MODULES.forEach(m => {
      modulesMap[m.key] = plan.enabledModules?.[m.key] || false;
    });
    setSelectedModules(modulesMap);

    const featuresMap: Record<string, boolean> = {};
    AVAILABLE_FEATURES.forEach(f => {
      featuresMap[f.key] = plan.features?.[f.key] || false;
    });
    setSelectedFeatures(featuresMap);

    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        name,
        code,
        description,
        price: parseFloat(price),
        currency,
        billingInterval,
        maxUsers: parseInt(maxUsers.toString()),
        maxStorageGb: parseInt(maxStorageGb.toString()),
        maxCompanies: parseInt(maxCompanies.toString()),
        sortOrder: parseInt(sortOrder.toString()),
        enabledModules: selectedModules,
        features: selectedFeatures,
      };

      if (editingPlan) {
        await api.put(`/platform/plans/${editingPlan.id}`, payload);
        toast.success('Subscription plan updated successfully');
      } else {
        await api.post('/platform/plans', payload);
        toast.success('Subscription plan created successfully');
      }
      setIsModalOpen(false);
      resetForm();
      fetchPlans();
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to save subscription plan');
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to deactivate this plan? Users will not be able to subscribe to it.')) return;
    try {
      await api.delete(`/platform/plans/${id}`);
      toast.success('Plan deactivated successfully');
      fetchPlans();
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to deactivate plan');
    }
  };

  const handleReactivate = async (plan: TenantPlan) => {
    try {
      await api.put(`/platform/plans/${plan.id}`, { isActive: true });
      toast.success('Plan reactivated');
      fetchPlans();
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to reactivate plan');
    }
  };

  const toggleModule = (key: string) => {
    setSelectedModules(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleFeature = (key: string) => {
    setSelectedFeatures(prev => ({ ...prev, [key]: !prev[key] }));
  };

  if (!hasAccess) {
    return <AccessDenied />;
  }

  return (
    <div className="space-y-5 pb-12 animate-fade-in">
      <PageHeader
        title="SaaS subscription plans"
        subtitle="Configure starter, growth, and enterprise tiers for tenant companies"
        icon={Layers}
        actions={
          <button
            type="button"
            onClick={() => {
              resetForm();
              setIsModalOpen(true);
            }}
            className="btn-primary gap-1.5 whitespace-nowrap"
          >
            <Plus size={14} aria-hidden="true" /> Create service plan
          </button>
        }
      />

      {loading ? (
        <div className="ent-card flex justify-center p-12">
          <LoadingSpinner />
        </div>
      ) : plans.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No SaaS plans configured"
          description="Create your first global subscription tier for tenant onboarding."
          action={
            <button
              type="button"
              onClick={() => {
                resetForm();
                setIsModalOpen(true);
              }}
              className="btn-primary gap-1.5 whitespace-nowrap"
            >
              <Plus size={14} aria-hidden="true" /> Create service plan
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {plans.map((plan) => (
            <div key={plan.id} className="ent-card ent-card-interactive p-5 flex flex-col justify-between">
              <div>
                <div className="flex justify-between items-start gap-2 mb-3">
                  <div className="min-w-0">
                    <h3 className="text-[15px] font-semibold text-[#0f172a] truncate">{plan.name}</h3>
                    <span className="text-[11px] font-mono text-[#64748b] block mt-0.5">
                      {plan.code} · Order {plan.sortOrder}
                    </span>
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
                      aria-label={`Deactivate ${plan.name}`}
                      className="w-8 h-8 rounded-lg hover:bg-[#fdecec] text-[#64748b] hover:text-[#be123c] inline-flex items-center justify-center transition-colors"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {plan.description && (
                  <p className="text-[12px] text-[#64748b] mb-4 leading-relaxed">
                    {plan.description}
                  </p>
                )}

                <div className="mb-5 rounded-xl bg-slate-50/85 border border-slate-900/[0.06] px-4 py-3">
                  <span className="text-[12px] text-[#64748b] font-medium mr-1">{plan.currency}</span>
                  <span className="text-[26px] font-semibold text-[#0f172a] tracking-[-0.03em] tabular-nums">
                    {parseFloat(plan.price).toFixed(2)}
                  </span>
                  <span className="text-[12px] text-[#64748b] font-medium ml-1">/ {plan.billingInterval}</span>
                </div>

                {/* Plan Limits */}
                <div className="space-y-2 mb-5 border-b border-slate-900/[0.06] pb-4">
                  <div className="flex justify-between items-center text-[12px] text-[#64748b]">
                    <span>Max users / employees</span>
                    <span className="text-[#0f172a] font-semibold tabular-nums">{plan.maxUsers}</span>
                  </div>
                  <div className="flex justify-between items-center text-[12px] text-[#64748b]">
                    <span>Cloud storage limit</span>
                    <span className="text-[#0f172a] font-semibold tabular-nums">{plan.maxStorageGb} GB</span>
                  </div>
                  <div className="flex justify-between items-center text-[12px] text-[#64748b]">
                    <span>Max entities / companies</span>
                    <span className="text-[#0f172a] font-semibold tabular-nums">{plan.maxCompanies}</span>
                  </div>
                </div>

                {/* Enabled Modules */}
                <div className="mb-5">
                  <h4 className="text-[11.5px] font-medium text-[#64748b] mb-2">Enabled modules</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(plan.enabledModules || {}).map(([key, val]) => {
                      if (!val) return null;
                      const label = AVAILABLE_MODULES.find(m => m.key === key)?.label || key;
                      return (
                        <span key={key} className="ent-badge ent-badge-info">
                          {label}
                        </span>
                      );
                    })}
                  </div>
                </div>

                {/* Enabled Features */}
                <div className="mb-5">
                  <h4 className="text-[11.5px] font-medium text-[#64748b] mb-2">Premium features</h4>
                  <div className="space-y-1.5">
                    {Object.entries(plan.features || {}).map(([key, val]) => {
                      if (!val) return null;
                      const label = AVAILABLE_FEATURES.find(f => f.key === key)?.label || key;
                      return (
                        <div key={key} className="flex items-center gap-2 text-[12px] font-medium text-[#334155]">
                          <CheckCircle2 size={13} className="text-[#16a34a] shrink-0" aria-hidden="true" />
                          {label}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-900/[0.06] flex items-center justify-between gap-2">
                <span className={`ent-badge ${plan.isActive ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${plan.isActive ? 'bg-[#16a34a]' : 'bg-[#e11d48]'}`} aria-hidden="true" />
                  {plan.isActive ? 'Active plan' : 'Inactive'}
                </span>
                {!plan.isActive && (
                  <button
                    type="button"
                    onClick={() => handleReactivate(plan)}
                    className="btn-secondary h-7 px-2.5 text-[11.5px] whitespace-nowrap"
                  >
                    Reactivate
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Plan Form Modal */}
      {isModalOpen && (
        <Dialog
          isOpen={true}
          onClose={() => setIsModalOpen(false)}
          title={editingPlan ? 'Edit subscription plan' : 'Create global subscription plan'}
          subtitle="Define pricing, usage limits, modules, and premium entitlements"
          icon={<Layers size={16} />}
          maxWidth="2xl"
        >
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">Plan name</label>
                <input type="text" className="ent-input" value={name} onChange={e => setName(e.target.value)} required placeholder="e.g. Growth Pack" />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Internal code (unique)</label>
                <input type="text" className="ent-input font-mono" value={code} onChange={e => setCode(e.target.value)} required placeholder="e.g. growth_monthly" disabled={!!editingPlan} />
              </div>
            </div>

            <div className="ent-form-group">
              <label className="ent-label">Short description</label>
              <input type="text" className="ent-input" value={description} onChange={e => setDescription(e.target.value)} placeholder="For growing teams with full collaboration needs" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">Price</label>
                <input type="number" className="ent-input" value={price} onChange={e => setPrice(e.target.value)} required placeholder="0.00" />
              </div>
              <div className="ent-form-group">
                <CustomSelect
                  label="Currency"
                  value={currency}
                  onChange={setCurrency}
                  options={currencies.map(c => ({ label: `${c.code} (${c.symbol})`, value: c.code }))}
                />
              </div>
              <div className="ent-form-group">
                <CustomSelect
                  label="Billing interval"
                  searchable={false}
                  value={billingInterval}
                  onChange={setBillingInterval}
                  options={[
                    { label: 'Monthly', value: 'monthly' },
                    { label: 'Quarterly', value: 'quarterly' },
                    { label: 'Yearly', value: 'yearly' },
                  ]}
                />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Sort order</label>
                <input type="number" className="ent-input" value={sortOrder} onChange={e => setSortOrder(parseInt(e.target.value || '0'))} />
              </div>
            </div>

            {/* Usage Limits */}
            <div>
              <h4 className="text-[12.5px] font-semibold text-[#0f172a] mb-2.5">Usage threshold limits</h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-white/75 p-4 rounded-xl border border-slate-900/[0.08]">
                <div className="ent-form-group">
                  <label className="ent-label">Max users (staff / HR)</label>
                  <input type="number" className="ent-input" value={maxUsers} onChange={e => setMaxUsers(parseInt(e.target.value || '0'))} />
                </div>
                <div className="ent-form-group">
                  <label className="ent-label">Max storage capacity (GB)</label>
                  <input type="number" className="ent-input" value={maxStorageGb} onChange={e => setMaxStorageGb(parseInt(e.target.value || '0'))} />
                </div>
                <div className="ent-form-group">
                  <label className="ent-label">Max child companies</label>
                  <input type="number" className="ent-input" value={maxCompanies} onChange={e => setMaxCompanies(parseInt(e.target.value || '0'))} />
                </div>
              </div>
            </div>

            {/* Module Inclusion Selection */}
            <div>
              <h4 className="text-[12.5px] font-semibold text-[#0f172a] mb-2.5">Included modules</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {AVAILABLE_MODULES.map(m => (
                  <div
                    key={m.key}
                    onClick={() => toggleModule(m.key)}
                    className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-all select-none ${
                      selectedModules[m.key]
                        ? 'bg-[#eef2f6]/90 border-[#111827]/25 text-[#0f172a]'
                        : 'bg-white/75 border-slate-900/[0.08] text-[#475569] hover:bg-white'
                    }`}
                  >
                    <div className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-all ${
                      selectedModules[m.key] ? 'bg-[#111827] border-[#111827] text-white' : 'border-slate-300 bg-white'
                    }`}>
                      {selectedModules[m.key] && <Check size={10} strokeWidth={3} />}
                    </div>
                    <span className="text-[12.5px] font-medium">{m.label}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Feature Checklist */}
            <div>
              <h4 className="text-[12.5px] font-semibold text-[#0f172a] mb-2.5">Premium feature flags</h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {AVAILABLE_FEATURES.map(f => (
                  <div
                    key={f.key}
                    onClick={() => toggleFeature(f.key)}
                    className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer transition-all select-none ${
                      selectedFeatures[f.key]
                        ? 'bg-[#eef2f6]/90 border-[#111827]/25 text-[#0f172a]'
                        : 'bg-white/75 border-slate-900/[0.08] text-[#475569] hover:bg-white'
                    }`}
                  >
                    <div className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-all ${
                      selectedFeatures[f.key] ? 'bg-[#111827] border-[#111827] text-white' : 'border-slate-300 bg-white'
                    }`}>
                      {selectedFeatures[f.key] && <Check size={10} strokeWidth={3} />}
                    </div>
                    <span className="text-[12.5px] font-medium">{f.label}</span>
                  </div>
                ))}
              </div>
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
                {editingPlan ? 'Save service plan' : 'Create & publish plan'}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
