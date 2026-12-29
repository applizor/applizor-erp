'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { EmptyState } from '@/components/ui/EmptyState';
import { Plus, Edit2, Trash2, Globe, ShieldCheck } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import SlabBracketEditor from '@/components/ui/SlabBracketEditor';
import AccessDenied from '@/components/AccessDenied';
import { useSuperAdminAccess } from '@/hooks/useSuperAdminAccess';
import { formatDate } from '@/lib/format';

interface Country {
  id: string;
  name: string;
  code: string;
}

interface StatutoryRule {
  id: string;
  countryId: string;
  code: string;
  name: string;
  category: string;
  ruleType: string;
  employeeRate: string | null;
  employerRate: string | null;
  wageCeiling: string | null;
  slabData: any | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  isActive: boolean;
  country?: {
    name: string;
    code: string;
  };
}

export default function RulesPage() {
  const hasAccess = useSuperAdminAccess();
  const [countries, setCountries] = useState<Country[]>([]);
  const [selectedCountryCode, setSelectedCountryCode] = useState('IN');
  const [rules, setRules] = useState<StatutoryRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<StatutoryRule | null>(null);

  // Form state
  const [countryId, setCountryId] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('social');
  const [ruleType, setRuleType] = useState('percentage');
  const [employeeRate, setEmployeeRate] = useState('');
  const [employerRate, setEmployerRate] = useState('');
  const [wageCeiling, setWageCeiling] = useState('');
  const [slabData, setSlabData] = useState<any[]>([]);
  const [slabValueType, setSlabValueType] = useState<'amount' | 'rate'>('amount');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [effectiveTo, setEffectiveTo] = useState('');

  const toast = useToast();

  const fetchCountries = async () => {
    try {
      const res = await api.get('/platform/countries');
      setCountries(res.data || []);
    } catch (error) {
      console.error('Failed to load countries:', error);
    }
  };

  const fetchRules = async () => {
    try {
      setLoading(true);
      const res = await api.get('/platform/rules', {
        params: {
          countryCode: selectedCountryCode,
          globalOnly: true,
        },
      });
      setRules(res.data || []);
    } catch (error) {
      toast.error('Failed to load statutory rules');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!hasAccess) return;
    fetchCountries();
  }, [hasAccess]);

  useEffect(() => {
    if (!hasAccess) return;
    fetchRules();
  }, [hasAccess, selectedCountryCode]);

  const resetForm = () => {
    setCountryId('');
    setCode('');
    setName('');
    setCategory('social');
    setRuleType('percentage');
    setEmployeeRate('');
    setEmployerRate('');
    setWageCeiling('');
    setSlabData([]);
    setSlabValueType('amount');
    setEffectiveFrom('');
    setEffectiveTo('');
    setEditingRule(null);
  };

  const handleEdit = (rule: StatutoryRule) => {
    setEditingRule(rule);
    setCountryId(rule.countryId);
    setCode(rule.code);
    setName(rule.name);
    setCategory(rule.category);
    setRuleType(rule.ruleType);
    setEmployeeRate(rule.employeeRate ? rule.employeeRate.toString() : '');
    setEmployerRate(rule.employerRate ? rule.employerRate.toString() : '');
    setWageCeiling(rule.wageCeiling ? rule.wageCeiling.toString() : '');
    const isRateSlab = rule.slabData && Array.isArray(rule.slabData) && rule.slabData.some((s: any) => s.rate !== undefined);
    setSlabValueType(isRateSlab ? 'rate' : 'amount');
    setSlabData(rule.slabData || []);
    setEffectiveFrom(new Date(rule.effectiveFrom).toISOString().split('T')[0]);
    setEffectiveTo(rule.effectiveTo ? new Date(rule.effectiveTo).toISOString().split('T')[0] : '');
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        countryId,
        code,
        name,
        category,
        ruleType,
        employeeRate: employeeRate ? parseFloat(employeeRate) : null,
        employerRate: employerRate ? parseFloat(employerRate) : null,
        wageCeiling: wageCeiling ? parseFloat(wageCeiling) : null,
        slabData: ruleType === 'slab' ? slabData : null,
        effectiveFrom: new Date(effectiveFrom).toISOString(),
        effectiveTo: effectiveTo ? new Date(effectiveTo).toISOString() : null,
      };

      if (editingRule) {
        await api.put(`/platform/rules/${editingRule.id}`, payload);
        toast.success('Statutory rule updated successfully');
      } else {
        await api.post('/platform/rules', payload);
        toast.success('Statutory rule created successfully');
      }
      setIsModalOpen(false);
      resetForm();
      fetchRules();
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to save statutory rule');
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to deactivate this statutory rule? It will no longer apply in payroll computations.')) return;
    try {
      await api.delete(`/platform/rules/${id}`);
      toast.success('Statutory rule deactivated successfully');
      fetchRules();
    } catch (error) {
      toast.error('Failed to deactivate statutory rule');
    }
  };

  if (!hasAccess) {
    return <AccessDenied />;
  }

  return (
    <div className="space-y-5 pb-12 animate-fade-in">
      <PageHeader
        title="Global statutory rules"
        subtitle="Manage tax configurations, retirement funds, and compliance rules per country"
        icon={ShieldCheck}
        actions={
          <button
            type="button"
            onClick={() => {
              resetForm();
              const matchedCountry = countries.find(c => c.code === selectedCountryCode);
              if (matchedCountry) setCountryId(matchedCountry.id);
              setIsModalOpen(true);
            }}
            className="btn-primary gap-1.5 whitespace-nowrap"
          >
            <Plus size={14} aria-hidden="true" /> Add compliance rule
          </button>
        }
      />

      {/* Country Filter bar */}
      <div className="ent-card p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
            <Globe size={15} aria-hidden="true" />
          </span>
          <span className="text-[13px] font-medium text-[#334155]">Selected country</span>
        </div>
        <div className="w-full sm:w-64">
          <CustomSelect
            ariaLabel="Filter statutory rules by country"
            value={selectedCountryCode}
            onChange={setSelectedCountryCode}
            options={countries.map(c => ({ label: `${c.name} (${c.code})`, value: c.code }))}
          />
        </div>
      </div>

      {/* Rules Grid */}
      {loading ? (
        <div className="ent-card flex justify-center p-12">
          <LoadingSpinner />
        </div>
      ) : rules.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="No compliance rules configured"
          description="No statutory compliance rules are set for this country yet."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {rules.map((rule) => (
            <div key={rule.id} className="ent-card ent-card-interactive p-5 flex flex-col justify-between">
              <div>
                <div className="flex justify-between items-start gap-2 mb-3">
                  <div className="min-w-0">
                    <h3 className="text-[14.5px] font-semibold text-[#0f172a] truncate">{rule.name}</h3>
                    <div className="flex flex-wrap gap-1.5 items-center mt-1.5">
                      <span className="text-[11px] font-mono text-[#64748b]">
                        Code: {rule.code}
                      </span>
                      <span className="ent-badge ent-badge-neutral capitalize">
                        {rule.category}
                      </span>
                      <span className="ent-badge ent-badge-info capitalize">
                        {rule.ruleType}
                      </span>
                    </div>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleEdit(rule)}
                      aria-label={`Edit ${rule.name}`}
                      className="w-8 h-8 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] inline-flex items-center justify-center transition-colors"
                    >
                      <Edit2 size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(rule.id)}
                      aria-label={`Deactivate ${rule.name}`}
                      className="w-8 h-8 rounded-lg hover:bg-[#fdecec] text-[#64748b] hover:text-[#be123c] inline-flex items-center justify-center transition-colors"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="space-y-3 mt-4 border-t border-slate-900/[0.06] pt-3.5">
                  {rule.ruleType === 'percentage' && (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="bg-white/75 p-3 rounded-xl border border-slate-900/[0.08]">
                        <span className="text-[11px] font-medium text-[#64748b] block">Employee contribution</span>
                        <span className="text-[16px] font-semibold text-[#0f172a] tabular-nums mt-0.5 block">{rule.employeeRate}%</span>
                      </div>
                      <div className="bg-white/75 p-3 rounded-xl border border-slate-900/[0.08]">
                        <span className="text-[11px] font-medium text-[#64748b] block">Employer contribution</span>
                        <span className="text-[16px] font-semibold text-[#0f172a] tabular-nums mt-0.5 block">{rule.employerRate}%</span>
                      </div>
                    </div>
                  )}

                  {rule.wageCeiling && (
                    <div className="flex justify-between items-center text-[12px] text-[#64748b] py-1 border-b border-slate-900/[0.05]">
                      <span>Maximum wage ceiling</span>
                      <span className="text-[#0f172a] font-semibold tabular-nums">{rule.wageCeiling}</span>
                    </div>
                  )}

                  <div className="flex justify-between items-center text-[12px] text-[#64748b] py-1 border-b border-slate-900/[0.05]">
                    <span>Effective period</span>
                    <span className="text-[#0f172a] font-medium tabular-nums">
                      {formatDate(rule.effectiveFrom)} {rule.effectiveTo ? `to ${formatDate(rule.effectiveTo)}` : 'onwards'}
                    </span>
                  </div>

                  {rule.slabData && (
                    <div className="mt-2">
                      <span className="text-[11px] font-medium text-[#64748b] block mb-1.5">Slab bracket configuration</span>
                      <pre className="text-[11px] bg-slate-50/90 border border-slate-900/[0.07] text-[#0f172a] p-3 rounded-lg font-mono overflow-x-auto max-h-[140px]">
                        {JSON.stringify(rule.slabData, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Rules Form Modal */}
      {isModalOpen && (
        <Dialog
          isOpen={true}
          onClose={() => setIsModalOpen(false)}
          title={editingRule ? 'Edit statutory compliance rule' : 'New country compliance rule'}
          subtitle="Define contribution rates, wage ceilings, or progressive slabs"
          icon={<ShieldCheck size={16} />}
          maxWidth="xl"
        >
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <CustomSelect
                  label="Associated country"
                  value={countryId}
                  onChange={setCountryId}
                  options={countries.map(c => ({ label: c.name, value: c.id }))}
                  disabled={!!editingRule}
                />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Rule system code (e.g. pf, nic, paye)</label>
                <input
                  type="text"
                  className="ent-input font-mono"
                  value={code}
                  onChange={e => setCode(e.target.value)}
                  required
                  placeholder="e.g. pf"
                  disabled={!!editingRule}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">Rule display name</label>
                <input
                  type="text"
                  className="ent-input"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  required
                  placeholder="e.g. Provident Fund"
                />
              </div>
              <div className="ent-form-group">
                <CustomSelect
                  label="Category"
                  searchable={false}
                  value={category}
                  onChange={setCategory}
                  options={[
                    { label: 'Retirement fund', value: 'retirement' },
                    { label: 'Health insurance', value: 'health' },
                    { label: 'Government tax / deductions', value: 'tax' },
                    { label: 'Social welfare program', value: 'social' },
                  ]}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="ent-form-group">
                <CustomSelect
                  label="Calculation type"
                  searchable={false}
                  value={ruleType}
                  onChange={setRuleType}
                  options={[
                    { label: 'Percentage contribution', value: 'percentage' },
                    { label: 'Progressive bracket slab', value: 'slab' },
                    { label: 'Fixed flat rate', value: 'fixed' },
                  ]}
                />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Employee rate (%)</label>
                <input
                  type="number"
                  step="0.01"
                  className="ent-input"
                  value={employeeRate}
                  onChange={e => setEmployeeRate(e.target.value)}
                  disabled={ruleType !== 'percentage'}
                  placeholder="0.00"
                />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Employer rate (%)</label>
                <input
                  type="number"
                  step="0.01"
                  className="ent-input"
                  value={employerRate}
                  onChange={e => setEmployerRate(e.target.value)}
                  disabled={ruleType !== 'percentage'}
                  placeholder="0.00"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="ent-form-group">
                <label className="ent-label">Max wage ceiling (cap)</label>
                <input
                  type="number"
                  className="ent-input"
                  value={wageCeiling}
                  onChange={e => setWageCeiling(e.target.value)}
                  placeholder="e.g. 15000"
                />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Effective from date</label>
                <input
                  type="date"
                  className="ent-input"
                  value={effectiveFrom}
                  onChange={e => setEffectiveFrom(e.target.value)}
                  required
                />
              </div>
              <div className="ent-form-group">
                <label className="ent-label">Effective to date (optional)</label>
                <input
                  type="date"
                  className="ent-input"
                  value={effectiveTo}
                  onChange={e => setEffectiveTo(e.target.value)}
                />
              </div>
            </div>

            {ruleType === 'slab' && (
              <div className="space-y-4">
                <div className="ent-form-group">
                  <CustomSelect
                    label="Slab value type"
                    searchable={false}
                    options={[
                      { label: 'Fixed deduction amount (flat)', value: 'amount' },
                      { label: 'Deduction percentage rate (%)', value: 'rate' }
                    ]}
                    value={slabValueType}
                    onChange={(val) => {
                      setSlabValueType(val as 'amount' | 'rate');
                      setSlabData(prev => prev.map(s => {
                        const { amount, rate, ...rest } = s;
                        return val === 'rate' ? { ...rest, rate: 0 } : { ...rest, amount: 0 };
                      }));
                    }}
                  />
                </div>
                <SlabBracketEditor
                  value={slabData}
                  onChange={setSlabData}
                  ruleType={ruleType}
                  valueType={slabValueType}
                />
              </div>
            )}

            <div className="pt-4 border-t border-slate-900/[0.06] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="btn-secondary whitespace-nowrap"
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary whitespace-nowrap">
                {editingRule ? 'Save rule configuration' : 'Create & apply rule'}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
