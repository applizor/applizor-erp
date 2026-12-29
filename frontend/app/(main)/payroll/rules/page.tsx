'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Plus, Edit2, Trash2, Scale, Info, ArrowUpRight, RotateCcw } from 'lucide-react';
import SlabBracketEditor from '@/components/ui/SlabBracketEditor';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import Link from 'next/link';
import { formatDate } from '@/lib/format';
import { useCurrency } from '@/context/CurrencyContext';

interface Country {
  id: string;
  name: string;
  code: string;
}

interface StatutoryRule {
  id: string;
  countryId: string;
  companyId: string | null;
  code: string;
  name: string;
  category: string;
  ruleType: string;
  employeeRate: number | null;
  employerRate: number | null;
  wageCeiling: number | null;
  slabData: any | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  isActive: boolean;
  country?: {
    name: string;
    code: string;
  };
}

export default function CompanyRulesPage() {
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

  const { formatCurrency } = useCurrency();

  const toast = useToast();

  const fetchCountries = async () => {
    try {
      const res = await api.get('/platform/countries');
      setCountries(res.data || []);
      // Auto-set countryId if country list matches selected country code
      const current = res.data?.find((c: Country) => c.code === selectedCountryCode);
      if (current) setCountryId(current.id);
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
    fetchCountries();
  }, []);

  useEffect(() => {
    fetchRules();
    const current = countries.find(c => c.code === selectedCountryCode);
    if (current) setCountryId(current.id);
  }, [selectedCountryCode, countries]);

  const resetForm = () => {
    const current = countries.find(c => c.code === selectedCountryCode);
    setCountryId(current ? current.id : '');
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

  const handleCreateNew = () => {
    resetForm();
    setEffectiveFrom(new Date().toISOString().split('T')[0]);
    setIsModalOpen(true);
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

  const handleOverride = (globalRule: StatutoryRule) => {
    resetForm();
    setCountryId(globalRule.countryId);
    setCode(globalRule.code);
    setName(`${globalRule.name} (Custom Override)`);
    setCategory(globalRule.category);
    setRuleType(globalRule.ruleType);
    setEmployeeRate(globalRule.employeeRate ? globalRule.employeeRate.toString() : '');
    setEmployerRate(globalRule.employerRate ? globalRule.employerRate.toString() : '');
    setWageCeiling(globalRule.wageCeiling ? globalRule.wageCeiling.toString() : '');
    
    const isRateSlab = globalRule.slabData && Array.isArray(globalRule.slabData) && globalRule.slabData.some((s: any) => s.rate !== undefined);
    setSlabValueType(isRateSlab ? 'rate' : 'amount');
    setSlabData(globalRule.slabData || []);
    
    setEffectiveFrom(new Date().toISOString().split('T')[0]);
    setIsModalOpen(true);
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to delete this custom compliance rule/override?')) return;
    try {
      await api.delete(`/platform/rules/company/${id}`);
      toast.success('Custom statutory rule removed successfully');
      fetchRules();
    } catch {
      toast.error('Failed to remove custom statutory rule');
    }
  };

  const handleResetDefaults = async () => {
    if (!confirm('Are you sure you want to delete all custom statutory rules & overrides and restore platform defaults? This action cannot be undone.')) {
      return;
    }
    try {
      await api.post('/platform/rules/company/reset');
      toast.success('Successfully restored platform defaults');
      fetchRules();
    } catch {
      toast.error('Failed to restore platform defaults');
    }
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

      if (editingRule && editingRule.companyId) {
        await api.put(`/platform/rules/company/${editingRule.id}`, payload);
        toast.success('Custom statutory rule updated');
      } else {
        await api.post('/platform/rules/company', payload);
        toast.success('Custom statutory rule/override applied');
      }
      setIsModalOpen(false);
      resetForm();
      fetchRules();
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'Failed to save compliance rule');
    }
  };

  // Custom overrides shadow the global default with the same code.
  const overriddenCodes = new Set(rules.filter(r => r.companyId !== null).map(r => r.code));
  const visibleRules = rules.filter(rule => !(rule.companyId === null && overriddenCodes.has(rule.code)));

  return (
    <div className="space-y-5 pb-12">
      <PageHeader
        title="Statutory rules"
        subtitle="Manage custom statutory rates, overrides, and salary deduction slabs"
        icon={Scale}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <CustomSelect
              options={countries.map(c => ({ label: `${c.name} (${c.code})`, value: c.code }))}
              value={selectedCountryCode}
              onChange={setSelectedCountryCode}
              className="w-full sm:w-48"
              ariaLabel="Filter by country"
            />
            <button
              type="button"
              onClick={handleResetDefaults}
              className="btn-secondary gap-1.5 whitespace-nowrap"
            >
              <RotateCcw size={13} aria-hidden="true" /> Reset to defaults
            </button>
            <button
              type="button"
              onClick={handleCreateNew}
              className="btn-primary gap-1.5 whitespace-nowrap"
            >
              <Plus size={14} aria-hidden="true" /> Add custom rule
            </button>
          </div>
        }
      />

      {/* Info Banner for Statutory Config */}
      <div className="ent-tip-card p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
          <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0" aria-hidden="true">
            <Info size={16} />
          </div>
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-[#0f172a]">Statutory deduction toggles</p>
            <p className="text-[12px] text-[#475569] mt-0.5 leading-relaxed">
              Enable or disable PF, ESI, Professional Tax, and TDS under{' '}
              <Link href="/payroll/config" className="text-[#1d4ed8] font-medium hover:underline">
                Statutory config
              </Link>
              . Disabled rules are skipped during payroll runs.
            </p>
          </div>
        </div>
        <Link
          href="/payroll/config"
          className="btn-secondary h-8 px-3.5 text-[12px] whitespace-nowrap"
        >
          Manage config
        </Link>
      </div>

      {/* Rules Table */}
      <div className="ent-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex flex-wrap justify-between items-center gap-3">
          <h3 className="text-[13.5px] font-semibold text-[#0f172a] flex items-center gap-2">
            <Scale size={15} className="text-[#64748b]" aria-hidden="true" />
            Active rules
          </h3>
          <div className="flex items-center gap-2 text-[11.5px] text-[#64748b]">
            <span className="ent-badge ent-badge-info">Company override</span>
            <span className="ent-badge ent-badge-neutral">Global default</span>
          </div>
        </div>

        <div className="ent-table-container hidden md:block">
          {loading ? (
            <div className="py-20 flex justify-center"><LoadingSpinner /></div>
          ) : rules.length === 0 ? (
            <div className="py-16 text-center text-[#64748b] text-[12.5px]">
              No statutory rules defined for this country.
            </div>
          ) : (
            <table className="ent-table w-full text-left">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Rule name</th>
                  <th>Category</th>
                  <th>Calculation</th>
                  <th>Employee / employer rates</th>
                  <th>Wage ceiling</th>
                  <th>Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visibleRules.map((rule) => {
                  const isCustom = !!rule.companyId;
                  return (
                    <tr key={rule.id} className={isCustom ? 'bg-[#e8f2ff]/25' : ''}>
                      <td className="whitespace-nowrap">
                        <span className={`ent-badge font-mono ${isCustom ? 'ent-badge-info' : 'ent-badge-neutral'}`}>
                          {rule.code}
                        </span>
                      </td>
                      <td>
                        <div className="text-[13px] font-medium text-[#0f172a] flex items-center gap-2">
                          {rule.name}
                          {isCustom && (
                            <span className="ent-badge ent-badge-info">
                              Override
                            </span>
                          )}
                        </div>
                        <div className="text-[11.5px] text-[#64748b] mt-0.5">
                          Effective {formatDate(rule.effectiveFrom)}
                        </div>
                      </td>
                      <td className="whitespace-nowrap">
                        <span className="text-[12.5px] text-[#475569] capitalize">
                          {rule.category}
                        </span>
                      </td>
                      <td className="whitespace-nowrap">
                        <span className="text-[12.5px] text-[#334155]">
                          {rule.ruleType === 'percentage' ? 'Percentage %' : rule.ruleType === 'slab' ? 'Slab ranges' : 'Fixed amount'}
                        </span>
                      </td>
                      <td>
                        {rule.ruleType === 'slab' ? (
                          <span className="text-[12px] text-[#64748b]">
                            Dynamic slabs ({(rule.slabData || []).length} ranges)
                          </span>
                        ) : (
                          <div className="text-[12.5px] text-[#0f172a] tabular-nums">
                            EE: <span className="font-semibold text-[#1d4ed8]">{rule.employeeRate !== null ? `${rule.employeeRate}%` : '—'}</span>
                            <span className="mx-2 text-[#cbd5e1]">·</span>
                            ER: <span className="font-semibold text-[#15803d]">{rule.employerRate !== null ? `${rule.employerRate}%` : '—'}</span>
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap font-mono text-[12.5px] font-medium text-[#334155] tabular-nums">
                        {rule.wageCeiling !== null ? formatCurrency(rule.wageCeiling) : 'No ceiling'}
                      </td>
                      <td className="whitespace-nowrap">
                        <span className={`ent-badge ${rule.isActive ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                          {rule.isActive ? 'Active' : 'Disabled'}
                        </span>
                      </td>
                      <td className="text-right whitespace-nowrap">
                        {isCustom ? (
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => handleEdit(rule)}
                              className="w-8 h-8 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] inline-flex items-center justify-center transition-colors"
                              title="Edit rule"
                              aria-label={`Edit ${rule.name}`}
                            >
                              <Edit2 size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(rule.id)}
                              className="w-8 h-8 rounded-lg hover:bg-[#fdecec] text-[#64748b] hover:text-[#be123c] inline-flex items-center justify-center transition-colors"
                              title="Remove custom rule"
                              aria-label={`Delete ${rule.name}`}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleOverride(rule)}
                            className="btn-secondary h-8 px-3 text-[12px] gap-1 whitespace-nowrap"
                          >
                            <ArrowUpRight size={12} aria-hidden="true" /> Override
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Mobile card layout (< md): same data and actions as the table */}
        <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="Statutory rules">
          {loading ? (
            <li className="py-16 flex justify-center"><LoadingSpinner /></li>
          ) : rules.length === 0 ? (
            <li className="py-16 text-center text-[#64748b] text-[12.5px]">
              No statutory rules defined for this country.
            </li>
          ) : visibleRules.map((rule) => {
            const isCustom = !!rule.companyId;
            return (
              <li key={rule.id} className={`p-4 space-y-2.5 ${isCustom ? 'bg-[#e8f2ff]/25' : ''}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`ent-badge font-mono ${isCustom ? 'ent-badge-info' : 'ent-badge-neutral'}`}>
                        {rule.code}
                      </span>
                      {isCustom && (
                        <span className="ent-badge ent-badge-info">Override</span>
                      )}
                    </div>
                    <p className="text-[13.5px] font-semibold text-[#0f172a] mt-1.5 truncate">{rule.name}</p>
                    <p className="text-[11.5px] text-[#64748b]">Effective {formatDate(rule.effectiveFrom)}</p>
                  </div>
                  <span className={`ent-badge shrink-0 ${rule.isActive ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                    {rule.isActive ? 'Active' : 'Disabled'}
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
                  <div>
                    <dt className="text-[11px] font-medium text-[#64748b]">Category</dt>
                    <dd className="text-[12.5px] text-[#334155] capitalize">{rule.category}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-medium text-[#64748b]">Calculation</dt>
                    <dd className="text-[12.5px] text-[#334155]">
                      {rule.ruleType === 'percentage' ? 'Percentage %' : rule.ruleType === 'slab' ? 'Slab ranges' : 'Fixed amount'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-medium text-[#64748b]">Rates</dt>
                    <dd className="text-[12.5px] font-medium text-[#0f172a] tabular-nums">
                      {rule.ruleType === 'slab' ? (
                        <span className="text-[#64748b]">Slabs ({(rule.slabData || []).length} ranges)</span>
                      ) : (
                        <>
                          EE: <span className="text-[#1d4ed8]">{rule.employeeRate !== null ? `${rule.employeeRate}%` : '—'}</span>
                          <span className="mx-1.5 text-[#cbd5e1]">·</span>
                          ER: <span className="text-[#15803d]">{rule.employerRate !== null ? `${rule.employerRate}%` : '—'}</span>
                        </>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-medium text-[#64748b]">Wage ceiling</dt>
                    <dd className="font-mono text-[12.5px] font-medium text-[#334155] tabular-nums">{rule.wageCeiling !== null ? formatCurrency(rule.wageCeiling) : 'No ceiling'}</dd>
                  </div>
                </dl>
                <div className="flex justify-end gap-2 pt-2.5 border-t border-slate-900/[0.06]">
                  {isCustom ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleEdit(rule)}
                        className="btn-secondary h-8 px-3 text-[12px] whitespace-nowrap"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(rule.id)}
                        className="ent-button-danger h-8 px-3 text-[12px] whitespace-nowrap"
                      >
                        Remove
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleOverride(rule)}
                      className="btn-secondary h-8 px-3 text-[12px] gap-1 whitespace-nowrap"
                    >
                      <ArrowUpRight size={12} aria-hidden="true" /> Override
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Create/Edit Modal */}
      <Dialog
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingRule ? 'Edit custom statutory rule' : 'Create custom statutory rule'}
        subtitle="Configure company-specific statutory tax and deduction rules"
        maxWidth="2xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="ent-form-group">
              <label className="ent-label">Rule code (unique per country) *</label>
              <input
                type="text"
                required
                className="ent-input font-mono"
                placeholder="e.g. PF, ESI, TDS"
                value={code}
                disabled={!!editingRule}
                onChange={e => setCode(e.target.value)}
              />
            </div>
            <div className="ent-form-group">
              <label className="ent-label">Rule name *</label>
              <input
                type="text"
                required
                className="ent-input"
                placeholder="e.g. Employee Provident Fund"
                value={name}
                onChange={e => setName(e.target.value)}
              />
            </div>

            <div className="ent-form-group">
              <CustomSelect
                label="Category *"
                options={[
                  { label: 'Retirement fund (PF, Superannuation)', value: 'retirement' },
                  { label: 'Health insurance (ESI, Medical)', value: 'health' },
                  { label: 'Tax deductions (TDS, Professional Tax)', value: 'tax' },
                  { label: 'Social & general compliance', value: 'social' }
                ]}
                value={category}
                onChange={setCategory}
                searchable={false}
              />
            </div>

            <div className="ent-form-group">
              <CustomSelect
                label="Calculation type *"
                options={[
                  { label: 'Percentage (%) of wages', value: 'percentage' },
                  { label: 'Dynamic slab ranges', value: 'slab' },
                  { label: 'Fixed flat amount', value: 'fixed' }
                ]}
                value={ruleType}
                onChange={setRuleType}
                searchable={false}
              />
            </div>

            {ruleType !== 'slab' && (
              <>
                <div className="ent-form-group">
                  <label className="ent-label">Employee rate (%) or flat amount</label>
                  <input
                    type="number"
                    step="0.01"
                    className="ent-input tabular-nums"
                    placeholder="e.g. 12"
                    value={employeeRate}
                    onChange={e => setEmployeeRate(e.target.value)}
                  />
                </div>
                <div className="ent-form-group">
                  <label className="ent-label">Employer rate (%) or flat amount</label>
                  <input
                    type="number"
                    step="0.01"
                    className="ent-input tabular-nums"
                    placeholder="e.g. 12"
                    value={employerRate}
                    onChange={e => setEmployerRate(e.target.value)}
                  />
                </div>
              </>
            )}

            <div className="ent-form-group">
              <label className="ent-label">Wage ceiling (optional)</label>
              <input
                type="number"
                className="ent-input tabular-nums"
                placeholder="e.g. 15000"
                value={wageCeiling}
                onChange={e => setWageCeiling(e.target.value)}
              />
            </div>

            <div className="ent-form-group">
              <label className="ent-label">Effective from *</label>
              <input
                type="date"
                required
                className="ent-input"
                value={effectiveFrom}
                onChange={e => setEffectiveFrom(e.target.value)}
              />
            </div>
            <div className="ent-form-group">
              <label className="ent-label">Effective to (optional)</label>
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
                  searchable={false}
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

          <div className="flex justify-end gap-2.5 pt-4 border-t border-slate-900/[0.06]">
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              className="btn-secondary whitespace-nowrap"
            >
              Cancel
            </button>
            <button type="submit" className="btn-primary whitespace-nowrap">
              {editingRule ? 'Save rule changes' : 'Create & apply override'}
            </button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
