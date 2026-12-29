'use client';

import { useEffect, useState } from 'react';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import api from '@/lib/api';
import { ShieldCheck, Save, Percent, Banknote, Info, AlertTriangle, Activity, CreditCard, Globe } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import PageHeader from '@/components/ui/PageHeader';
import PTSlabsConfig, { PTSlab } from './PTSlabsConfig';
import { useCurrency } from '@/context/CurrencyContext';
import { getCountryCode, getStatutoryFields, getStatutoryLabels } from '@/lib/country';
import { getCurrencySymbol } from '@/lib/format';

interface StatutoryConfigState {
    pfEnabled: boolean;
    pfEmployeeRate: number;
    pfEmployerRate: number;
    pfBasicLimit: number;
    esiEnabled: boolean;
    esiEmployeeRate: number;
    esiEmployerRate: number;
    esiGrossLimit: number;
    professionalTaxEnabled: boolean;
    ptSlabs: PTSlab[] | Record<string, PTSlab[]>;
    tdsEnabled: boolean;
    salaryPayableAccountId?: string;
    pfPayableAccountId?: string;
    ptPayableAccountId?: string;
    tdsPayableAccountId?: string;
}

interface Account {
    id: string;
    code: string;
    name: string;
}

export default function StatutoryConfigPage() {
    const toast = useToast();
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [config, setConfig] = useState<StatutoryConfigState>({
        pfEnabled: false,
        pfEmployeeRate: 12,
        pfEmployerRate: 12,
        pfBasicLimit: 15000,
        esiEnabled: false,
        esiEmployeeRate: 0.75,
        esiEmployerRate: 3.25,
        esiGrossLimit: 21000,
        professionalTaxEnabled: true,
        ptSlabs: [],
        tdsEnabled: true,
        salaryPayableAccountId: '',
        pfPayableAccountId: '',
        ptPayableAccountId: '',
        tdsPayableAccountId: ''
    });
    const [accounts, setAccounts] = useState<Account[]>([]);

    // MC-5: country-aware statutory labels/fields (company country from GET /company)
    const { currency } = useCurrency();
    const [countryCode, setCountryCode] = useState('IN');
    const labels = getStatutoryLabels(countryCode);
    const fields = getStatutoryFields(countryCode);
    // Backend only enforces pf/epf/esi/esic toggles; non-IN statutory rates come from rules.
    const canToggleStatutory = countryCode === 'IN';
    const statutoryManagedNote = !canToggleStatutory ? (
        <div className="p-3.5 bg-[#f8fafc] rounded-xl text-[12px] text-[#475569] flex items-center gap-2.5">
            <Info size={14} className="shrink-0 text-[#1d4ed8]" aria-hidden="true" />
            <span>Rates are managed via country Statutory Rules (Superadmin → Statutory rules).</span>
        </div>
    ) : null;

    useEffect(() => {
        loadConfig();
        loadAccounts();
        loadCompanyCountry();
    }, []);

    const loadCompanyCountry = async () => {
        try {
            // GET /company country is a name ("India") + countryId; resolve the
            // code through the countries list like settings/company does.
            const [companyRes, countriesRes] = await Promise.all([
                api.get('/company'),
                api.get('/platform/countries'),
            ]);
            const countries = (countriesRes.data || []) as Array<{ id: string; code: string }>;
            setCountryCode(getCountryCode(companyRes.data?.company, countries));
        } catch (error) {
            console.error('Failed to load company country:', error);
        }
    };

    const loadAccounts = async () => {
        try {
            const res = await api.get('/accounting/accounts');
            setAccounts(res.data || []);
        } catch (error) {
            console.error('Failed to load accounts:', error);
        }
    };

    const loadConfig = async () => {
        try {
            setLoading(true);
            const res = await api.get('/payroll/statutory-config');
            if (res.data) {
                // Determine if legacy array or new object
                let slabs = res.data.ptSlabs || [];
                // No forced array conversion here, we accept object too.

                setConfig({
                    ...res.data,
                    ptSlabs: slabs
                });
            }
        } catch (error) {
            console.error('Failed to load config:', error);
            // If 404, we use defaults
        } finally {
            setLoading(false);
        }
    };

    const handleSave = async () => {
        try {
            setSaving(true);

            // Sanitize Slabs (Array or Object)
            let sanitizedSlabs: any = [];
            if (Array.isArray(config.ptSlabs)) {
                sanitizedSlabs = config.ptSlabs.map(s => ({
                    min: Number(s.min) || 0,
                    max: Number(s.max) || 0,
                    amount: Number(s.amount) || 0,
                    exceptionMonth: s.exceptionMonth ? Number(s.exceptionMonth) : undefined,
                    exceptionAmount: s.exceptionAmount ? Number(s.exceptionAmount) : undefined
                }));
            } else {
                // Object map
                sanitizedSlabs = {};
                Object.keys(config.ptSlabs).forEach(key => {
                    sanitizedSlabs[key] = (config.ptSlabs as Record<string, PTSlab[]>)[key].map(s => ({
                        min: Number(s.min) || 0,
                        max: Number(s.max) || 0,
                        amount: Number(s.amount) || 0,
                        exceptionMonth: s.exceptionMonth ? Number(s.exceptionMonth) : undefined,
                        exceptionAmount: s.exceptionAmount ? Number(s.exceptionAmount) : undefined
                    }));
                });
            }

            // Sanitize: ensure all numeric fields are valid numbers
            const sanitized = {
                ...config,
                pfEmployeeRate: Number(config.pfEmployeeRate) || 0,
                pfEmployerRate: Number(config.pfEmployerRate) || 0,
                pfBasicLimit: Number(config.pfBasicLimit) || 0,
                esiEmployeeRate: Number(config.esiEmployeeRate) || 0,
                esiEmployerRate: Number(config.esiEmployerRate) || 0,
                esiGrossLimit: Number(config.esiGrossLimit) || 0,
                ptSlabs: sanitizedSlabs
            };

            // MC-5: never persist stale values for statutory groups this country doesn't use.
            const normalized = {
                ...sanitized,
                esiEnabled: fields.esi ? sanitized.esiEnabled : false,
                professionalTaxEnabled: fields.pt ? sanitized.professionalTaxEnabled : false,
                tdsEnabled: fields.tds ? sanitized.tdsEnabled : false,
                ptSlabs: fields.pt ? sanitized.ptSlabs : {},
                ptPayableAccountId: fields.pt ? sanitized.ptPayableAccountId : undefined,
                tdsPayableAccountId: fields.tds ? sanitized.tdsPayableAccountId : undefined,
            };

            await api.post('/payroll/statutory-config', normalized);
            toast.success('Statutory settings saved');
        } catch (error) {
            console.error(error);
            toast.error('Synchronization failed');
        } finally {
            setSaving(false);
        }
    };

    if (loading) return (
        <div className="ent-card py-16 flex flex-col items-center justify-center">
            <LoadingSpinner size="lg" className="mb-3" />
            <p className="text-[12.5px] font-medium text-[#64748b]">Loading statutory configuration…</p>
        </div>
    );

    return (
        <div className="max-w-5xl mx-auto space-y-5 pb-12">
            <PageHeader
                title="Statutory configuration"
                subtitle={`Configure compliance rates, eligibility thresholds, and ledger mappings · ${countryCode}`}
                icon={ShieldCheck}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="ent-badge ent-badge-info">
                            <Globe size={12} aria-hidden="true" />
                            {countryCode} profile
                        </span>
                        <button
                            type="button"
                            onClick={handleSave}
                            disabled={saving}
                            className="btn-primary gap-2 whitespace-nowrap"
                        >
                            {saving ? <LoadingSpinner size="sm" /> : <Save size={14} aria-hidden="true" />}
                            Save settings
                        </button>
                    </div>
                }
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Provident Fund (PF) */}
                <div className="ent-card p-6 space-y-5">
                    <div className="flex items-center justify-between gap-3 border-b border-slate-900/[0.06] pb-4">
                        <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                <Percent size={15} aria-hidden="true" />
                            </div>
                            <div>
                                <h3 className="text-[14px] font-semibold text-[#0f172a]">{labels.pf}</h3>
                                <p className="text-[12px] text-[#64748b] mt-0.5">{config.pfEnabled ? 'Active (calculated)' : 'Disabled (no deduction)'}</p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={() => setConfig({ ...config, pfEnabled: !config.pfEnabled })}
                            aria-pressed={config.pfEnabled}
                            aria-label={`${labels.pf} enabled`}
                            disabled={!canToggleStatutory}
                            className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${config.pfEnabled ? 'bg-[#111827]' : 'bg-slate-300'} ${!canToggleStatutory ? 'opacity-50 cursor-not-allowed' : ''}`}
                        >
                            <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all shadow-sm ${config.pfEnabled ? 'right-1' : 'left-1'}`} />
                        </button>
                    </div>

                    {statutoryManagedNote}

                    <div className={`grid grid-cols-1 sm:grid-cols-2 gap-4 transition-opacity ${!config.pfEnabled ? 'opacity-40 pointer-events-none' : ''}`}>
                        <div className="ent-form-group">
                            <label className="ent-label">Employee contribution (%)</label>
                            <input
                                type="number"
                                value={config.pfEmployeeRate}
                                onChange={(e) => setConfig({ ...config, pfEmployeeRate: parseFloat(e.target.value) })}
                                className="ent-input w-full tabular-nums"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Employer contribution (%)</label>
                            <input
                                type="number"
                                value={config.pfEmployerRate}
                                onChange={(e) => setConfig({ ...config, pfEmployerRate: parseFloat(e.target.value) })}
                                className="ent-input w-full tabular-nums"
                            />
                        </div>
                    </div>

                    <div className={`ent-form-group transition-opacity ${!config.pfEnabled ? 'opacity-40 pointer-events-none' : ''}`}>
                        <label className="ent-label">Statutory basic cap ({currency})</label>
                        <div className="relative">
                            <Banknote size={13} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" aria-hidden="true" />
                            <input
                                type="number"
                                value={config.pfBasicLimit}
                                onChange={(e) => setConfig({ ...config, pfBasicLimit: parseFloat(e.target.value) })}
                                className="ent-input w-full pl-9 tabular-nums"
                            />
                        </div>
                        <p className="text-[11.5px] text-[#64748b] mt-1.5">
                            {countryCode === 'IN'
                                ? `Typically ${getCurrencySymbol('INR')}15,000 as per Indian labor law standards.`
                                : `Wage ceiling for ${labels.pf}; set as per your country's statutory policy.`}
                        </p>
                    </div>
                </div>

                {/* ESI Configuration */}
                {fields.esi && (
                <div className="ent-card p-6 space-y-5">
                    <div className="flex items-center justify-between gap-3 border-b border-slate-900/[0.06] pb-4">
                        <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
                                <Activity size={15} aria-hidden="true" />
                            </div>
                            <div>
                                <h3 className="text-[14px] font-semibold text-[#0f172a]">{labels.esi} parameters</h3>
                                <p className="text-[12px] text-[#64748b] mt-0.5">{config.esiEnabled ? 'Active (calculated)' : 'Disabled (no deduction)'}</p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={() => setConfig({ ...config, esiEnabled: !config.esiEnabled })}
                            aria-pressed={config.esiEnabled}
                            aria-label={`${labels.esi} enabled`}
                            disabled={!canToggleStatutory}
                            className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${config.esiEnabled ? 'bg-[#111827]' : 'bg-slate-300'} ${!canToggleStatutory ? 'opacity-50 cursor-not-allowed' : ''}`}
                        >
                            <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all shadow-sm ${config.esiEnabled ? 'right-1' : 'left-1'}`} />
                        </button>
                    </div>

                    {statutoryManagedNote}

                    <div className={`grid grid-cols-1 sm:grid-cols-2 gap-4 transition-opacity ${!config.esiEnabled ? 'opacity-40 pointer-events-none' : ''}`}>
                        <div className="ent-form-group">
                            <label className="ent-label">Employee rate (%)</label>
                            <input
                                type="number"
                                value={config.esiEmployeeRate}
                                step="0.01"
                                onChange={(e) => setConfig({ ...config, esiEmployeeRate: parseFloat(e.target.value) })}
                                className="ent-input w-full tabular-nums"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Employer rate (%)</label>
                            <input
                                type="number"
                                value={config.esiEmployerRate}
                                step="0.01"
                                onChange={(e) => setConfig({ ...config, esiEmployerRate: parseFloat(e.target.value) })}
                                className="ent-input w-full tabular-nums"
                            />
                        </div>
                    </div>

                    <div className={`ent-form-group transition-opacity ${!config.esiEnabled ? 'opacity-40 pointer-events-none' : ''}`}>
                        <label className="ent-label">Gross salary threshold ({currency})</label>
                        <div className="relative">
                            <Banknote size={13} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" aria-hidden="true" />
                            <input
                                type="number"
                                value={config.esiGrossLimit}
                                onChange={(e) => setConfig({ ...config, esiGrossLimit: parseFloat(e.target.value) })}
                                className="ent-input w-full pl-9 tabular-nums"
                            />
                        </div>
                        <p className="text-[11.5px] text-[#64748b] mt-1.5">
                            {countryCode === 'IN'
                                ? `Standard threshold ${getCurrencySymbol('INR')}21,000 for ESIC eligibility.`
                                : `Gross wage threshold for ${labels.esi}; set as per your country's statutory policy.`}
                        </p>
                    </div>
                </div>
                )}

                {/* Tax & PT Controls */}
                <div className="ent-card p-6 md:col-span-2 space-y-5">
                    <div className="flex items-center gap-3 border-b border-slate-900/[0.06] pb-4">
                        <div className="w-9 h-9 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
                            <AlertTriangle size={15} aria-hidden="true" />
                        </div>
                        <h3 className="text-[14px] font-semibold text-[#0f172a]">Global statutory toggles</h3>
                    </div>

                    {statutoryManagedNote}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="flex items-center justify-between p-4 bg-[#f8fafc] rounded-xl gap-4">
                            <div>
                                <p className="text-[13px] font-semibold text-[#0f172a]">{labels.pf}</p>
                                <p className="text-[12px] text-[#64748b] mt-0.5">Enable {labels.pf} deductions for your company</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setConfig({ ...config, pfEnabled: !config.pfEnabled })}
                                aria-pressed={config.pfEnabled}
                                aria-label={`${labels.pf} enabled`}
                                disabled={!canToggleStatutory}
                                className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${config.pfEnabled ? 'bg-[#111827]' : 'bg-slate-300'} ${!canToggleStatutory ? 'opacity-50 cursor-not-allowed' : ''}`}
                            >
                                <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all shadow-sm ${config.pfEnabled ? 'right-1' : 'left-1'}`} />
                            </button>
                        </div>

                        {fields.esi && (
                        <div className="flex items-center justify-between p-4 bg-[#f8fafc] rounded-xl gap-4">
                            <div>
                                <p className="text-[13px] font-semibold text-[#0f172a]">{labels.esi}</p>
                                <p className="text-[12px] text-[#64748b] mt-0.5">Enable {labels.esi} deductions for your company</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setConfig({ ...config, esiEnabled: !config.esiEnabled })}
                                aria-pressed={config.esiEnabled}
                                aria-label={`${labels.esi} enabled`}
                                disabled={!canToggleStatutory}
                                className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${config.esiEnabled ? 'bg-[#111827]' : 'bg-slate-300'} ${!canToggleStatutory ? 'opacity-50 cursor-not-allowed' : ''}`}
                            >
                                <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all shadow-sm ${config.esiEnabled ? 'right-1' : 'left-1'}`} />
                            </button>
                        </div>
                        )}

                        {fields.pt && (
                        <div className="flex items-center justify-between p-4 bg-[#f8fafc] rounded-xl gap-4">
                            <div>
                                <p className="text-[13px] font-semibold text-[#0f172a]">{labels.pt}</p>
                                <p className="text-[12px] text-[#64748b] mt-0.5">Automate state-specific PT deductions</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setConfig({ ...config, professionalTaxEnabled: !config.professionalTaxEnabled })}
                                aria-pressed={config.professionalTaxEnabled}
                                aria-label={`${labels.pt} enabled`}
                                disabled={!canToggleStatutory}
                                className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${config.professionalTaxEnabled ? 'bg-[#111827]' : 'bg-slate-300'} ${!canToggleStatutory ? 'opacity-50 cursor-not-allowed' : ''}`}
                            >
                                <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all shadow-sm ${config.professionalTaxEnabled ? 'right-1' : 'left-1'}`} />
                            </button>
                        </div>
                        )}

                        {fields.tds && (
                        <div className="flex items-center justify-between p-4 bg-[#f8fafc] rounded-xl gap-4">
                            <div>
                                <p className="text-[13px] font-semibold text-[#0f172a]">{labels.tds}</p>
                                <p className="text-[12px] text-[#64748b] mt-0.5">Enable automated {labels.tds} slab calculations</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setConfig({ ...config, tdsEnabled: !config.tdsEnabled })}
                                aria-pressed={config.tdsEnabled}
                                aria-label={`${labels.tds} enabled`}
                                disabled={!canToggleStatutory}
                                className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${config.tdsEnabled ? 'bg-[#111827]' : 'bg-slate-300'} ${!canToggleStatutory ? 'opacity-50 cursor-not-allowed' : ''}`}
                            >
                                <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all shadow-sm ${config.tdsEnabled ? 'right-1' : 'left-1'}`} />
                            </button>
                        </div>
                        )}
                    </div>

                    <div className="p-3.5 bg-[#fff2e5] rounded-xl text-[12px] text-[#c2410c] flex items-start gap-2.5">
                        <Info size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <p className="leading-relaxed">
                            Updating these settings affects all unapproved payroll runs immediately. Approved and paid cycles remain locked.
                        </p>
                    </div>
                </div>

                {/* Accounting Mapping */}
                <div className="ent-card p-6 md:col-span-2 space-y-5">
                    <div className="flex items-center gap-3 border-b border-slate-900/[0.06] pb-4">
                        <div className="w-9 h-9 rounded-full bg-[#f1ebff] text-[#6d28d9] flex items-center justify-center shrink-0">
                            <CreditCard size={15} aria-hidden="true" />
                        </div>
                        <h3 className="text-[14px] font-semibold text-[#0f172a]">Accounting ledger mapping</h3>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className="ent-form-group">
                            <CustomSelect
                                label="Net salary payable account"
                                options={accounts.map(a => ({ value: a.id, label: `${a.code} - ${a.name}` }))}
                                value={config.salaryPayableAccountId || ''}
                                onChange={(val) => setConfig({ ...config, salaryPayableAccountId: val })}
                                placeholder="Select account"
                            />
                        </div>
                        <div className="ent-form-group">
                            <CustomSelect
                                label={`${labels.pf} liability account`}
                                options={accounts.map(a => ({ value: a.id, label: `${a.code} - ${a.name}` }))}
                                value={config.pfPayableAccountId || ''}
                                onChange={(val) => setConfig({ ...config, pfPayableAccountId: val })}
                                placeholder="Select account"
                            />
                        </div>
                        {fields.pt && (
                        <div className="ent-form-group">
                            <CustomSelect
                                label={`${labels.pt} liability account`}
                                options={accounts.map(a => ({ value: a.id, label: `${a.code} - ${a.name}` }))}
                                value={config.ptPayableAccountId || ''}
                                onChange={(val) => setConfig({ ...config, ptPayableAccountId: val })}
                                placeholder="Select account"
                            />
                        </div>
                        )}
                        {fields.tds && (
                        <div className="ent-form-group">
                            <CustomSelect
                                label={`${labels.tds} liability account`}
                                options={accounts.map(a => ({ value: a.id, label: `${a.code} - ${a.name}` }))}
                                value={config.tdsPayableAccountId || ''}
                                onChange={(val) => setConfig({ ...config, tdsPayableAccountId: val })}
                                placeholder="Select account"
                            />
                        </div>
                        )}
                    </div>
                </div>

                {/* PT Slabs Config (New) */}
                {fields.pt && (
                    <PTSlabsConfig
                        slabs={config.ptSlabs}
                        onChange={(slabs) => setConfig({ ...config, ptSlabs: slabs })}
                        enabled={config.professionalTaxEnabled}
                    />
                )}
            </div>
        </div>
    );
}
