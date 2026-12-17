'use client';

import { useEffect, useState } from 'react';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import api from '@/lib/api';
import { ShieldCheck, Save, Percent, Banknote, Info, AlertTriangle, Activity, CreditCard, Globe } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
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
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-[9px] font-bold text-slate-500 uppercase tracking-tight flex items-center gap-2">
            <Info size={12} className="shrink-0" />
            Rates are managed via country Statutory Rules (Superadmin → Statutory Rules).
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
            toast.success('Compliance Registry Updated');
        } catch (error) {
            console.error(error);
            toast.error('Synchronization failed');
        } finally {
            setSaving(false);
        }
    };

    if (loading) return (
        <div className="flex flex-col items-center justify-center min-h-[50vh]">
            <LoadingSpinner size="lg" className="text-primary-600 mb-4" />
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Compiling Compliance Matrix...</p>
        </div>
    );

    return (
        <div className="max-w-5xl mx-auto space-y-6 pb-20">
            {/* Header */}
            <div className="flex justify-between items-center bg-white p-5 rounded-md border border-slate-200 shadow-sm">
                <div className="flex items-center gap-4">
                    <div className="p-2.5 bg-primary-900 rounded-md shadow-lg">
                        <ShieldCheck className="w-5 h-5 text-white" />
                    </div>
                    <div>
                        <h2 className="text-lg font-black text-gray-900 tracking-tight uppercase leading-none">Statutory Configuration</h2>
                        <p className="text-[10px] text-gray-500 font-bold mt-1.5 uppercase tracking-widest flex items-center gap-2">
                            FinOps Registry <Percent size={10} className="text-primary-600" /> Compliance Parameters
                            <Globe size={10} className="text-primary-600" /> {countryCode} Statutory Profile
                        </p>
                    </div>
                </div>

                <button
                    onClick={handleSave}
                    disabled={saving}
                    className="btn-primary py-2.5 px-6 flex items-center gap-2 shadow-lg shadow-primary-900/10 disabled:opacity-50"
                >
                    {saving ? <LoadingSpinner size="sm" /> : <Save size={16} />}
                    Finalize Governance
                </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Provident Fund (PF) */}
                <div className="bg-white p-8 rounded-md border border-slate-200 shadow-sm space-y-6 relative overflow-hidden">
                    <div className="absolute top-0 right-0 p-4 opacity-5">
                        <Info size={100} className="text-primary-900" />
                    </div>

                    <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                        <div className="flex items-center gap-3">
                            <div className="h-8 w-8 rounded bg-primary-50 flex items-center justify-center">
                                <Percent size={14} className="text-primary-600" />
                            </div>
                            <div>
                                <h3 className="text-xs font-black text-slate-900 uppercase tracking-widest">{labels.pf}</h3>
                                <p className="text-[9px] text-slate-400 font-bold uppercase">{config.pfEnabled ? 'Status: Active (Calculated)' : 'Status: Disabled (No Deduction)'}</p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={() => setConfig({ ...config, pfEnabled: !config.pfEnabled })}
                            aria-pressed={config.pfEnabled}
                            aria-label={`${labels.pf} enabled`}
                            disabled={!canToggleStatutory}
                            className={`w-12 h-6 rounded-full transition-all relative ${config.pfEnabled ? 'bg-primary-900' : 'bg-slate-300'} ${!canToggleStatutory ? 'opacity-50 cursor-not-allowed' : ''}`}
                        >
                            <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all ${config.pfEnabled ? 'right-1' : 'left-1'}`} />
                        </button>
                    </div>

                    {statutoryManagedNote}

                    <div className={`grid grid-cols-2 gap-6 transition-all ${!config.pfEnabled ? 'opacity-40 pointer-events-none' : ''}`}>
                        <div className="ent-form-group">
                            <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-1.5 block">Employee Contribution %</label>
                            <input
                                type="number"
                                value={config.pfEmployeeRate}
                                onChange={(e) => setConfig({ ...config, pfEmployeeRate: parseFloat(e.target.value) })}
                                className="ent-input w-full"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-1.5 block">Employer Contribution %</label>
                            <input
                                type="number"
                                value={config.pfEmployerRate}
                                onChange={(e) => setConfig({ ...config, pfEmployerRate: parseFloat(e.target.value) })}
                                className="ent-input w-full"
                            />
                        </div>
                    </div>

                    <div className={`ent-form-group transition-all ${!config.pfEnabled ? 'opacity-40 pointer-events-none' : ''}`}>
                        <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-1.5 block">Statutory Basic Cap ({currency})</label>
                        <div className="relative">
                            <Banknote size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-300" />
                            <input
                                type="number"
                                value={config.pfBasicLimit}
                                onChange={(e) => setConfig({ ...config, pfBasicLimit: parseFloat(e.target.value) })}
                                className="ent-input w-full pl-8"
                            />
                        </div>
                        <p className="text-[9px] text-slate-400 mt-2 italic">
                            {countryCode === 'IN'
                                ? `Typically ${getCurrencySymbol('INR')}15,000 as per Indian labor law standards.`
                                : `Wage ceiling for ${labels.pf}; set as per your country's statutory policy.`}
                        </p>
                    </div>
                </div>

                {/* ESI Configuration */}
                {fields.esi && (
                <div className="bg-white p-8 rounded-md border border-slate-200 shadow-sm space-y-6">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                        <div className="flex items-center gap-3">
                            <div className="h-8 w-8 rounded bg-emerald-50 flex items-center justify-center">
                                <Activity size={14} className="text-emerald-600" />
                            </div>
                            <div>
                                <h3 className="text-xs font-black text-slate-900 uppercase tracking-widest">{labels.esi} Parameters</h3>
                                <p className="text-[9px] text-slate-400 font-bold uppercase">{config.esiEnabled ? 'Status: Active (Calculated)' : 'Status: Disabled (No Deduction)'}</p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={() => setConfig({ ...config, esiEnabled: !config.esiEnabled })}
                            aria-pressed={config.esiEnabled}
                            aria-label={`${labels.esi} enabled`}
                            disabled={!canToggleStatutory}
                            className={`w-12 h-6 rounded-full transition-all relative ${config.esiEnabled ? 'bg-emerald-600' : 'bg-slate-300'} ${!canToggleStatutory ? 'opacity-50 cursor-not-allowed' : ''}`}
                        >
                            <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all ${config.esiEnabled ? 'right-1' : 'left-1'}`} />
                        </button>
                    </div>

                    {statutoryManagedNote}

                    <div className={`grid grid-cols-2 gap-6 transition-all ${!config.esiEnabled ? 'opacity-40 pointer-events-none' : ''}`}>
                        <div className="ent-form-group">
                            <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-1.5 block">Employee Rate %</label>
                            <input
                                type="number"
                                value={config.esiEmployeeRate}
                                step="0.01"
                                onChange={(e) => setConfig({ ...config, esiEmployeeRate: parseFloat(e.target.value) })}
                                className="ent-input w-full"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-1.5 block">Employer Rate %</label>
                            <input
                                type="number"
                                value={config.esiEmployerRate}
                                step="0.01"
                                onChange={(e) => setConfig({ ...config, esiEmployerRate: parseFloat(e.target.value) })}
                                className="ent-input w-full"
                            />
                        </div>
                    </div>

                    <div className={`ent-form-group transition-all ${!config.esiEnabled ? 'opacity-40 pointer-events-none' : ''}`}>
                        <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-1.5 block">Gross Salary Threshold ({currency})</label>
                        <div className="relative">
                            <Banknote size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-300" />
                            <input
                                type="number"
                                value={config.esiGrossLimit}
                                onChange={(e) => setConfig({ ...config, esiGrossLimit: parseFloat(e.target.value) })}
                                className="ent-input w-full pl-8"
                            />
                        </div>
                        <p className="text-[9px] text-slate-400 mt-2 italic">
                            {countryCode === 'IN'
                                ? `Standard threshold ${getCurrencySymbol('INR')}21,000 for ESIC eligibility.`
                                : `Gross wage threshold for ${labels.esi}; set as per your country's statutory policy.`}
                        </p>
                    </div>
                </div>
                )}

                {/* Tax & PT Controls */}
                <div className="bg-white p-8 rounded-md border border-slate-200 shadow-sm md:col-span-2 space-y-6">
                    <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
                        <div className="h-8 w-8 rounded bg-amber-50 flex items-center justify-center">
                            <AlertTriangle size={14} className="text-amber-600" />
                        </div>
                        <h3 className="text-xs font-black text-slate-900 uppercase tracking-widest">Global Governance Toggles</h3>
                    </div>

                    {statutoryManagedNote}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="flex items-center justify-between p-4 bg-slate-50 rounded-md">
                            <div>
                                <p className="text-[11px] font-black text-slate-900 uppercase tracking-tight">{labels.pf}</p>
                                <p className="text-[9px] text-slate-500 uppercase tracking-widest mt-0.5">Toggle {labels.pf} deduction for company</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setConfig({ ...config, pfEnabled: !config.pfEnabled })}
                                aria-pressed={config.pfEnabled}
                                aria-label={`${labels.pf} enabled`}
                                disabled={!canToggleStatutory}
                                className={`w-12 h-6 rounded-full transition-all relative ${config.pfEnabled ? 'bg-primary-900' : 'bg-slate-300'} ${!canToggleStatutory ? 'opacity-50 cursor-not-allowed' : ''}`}
                            >
                                <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all ${config.pfEnabled ? 'right-1' : 'left-1'}`} />
                            </button>
                        </div>

                        {fields.esi && (
                        <div className="flex items-center justify-between p-4 bg-slate-50 rounded-md">
                            <div>
                                <p className="text-[11px] font-black text-slate-900 uppercase tracking-tight">{labels.esi} Parameters</p>
                                <p className="text-[9px] text-slate-500 uppercase tracking-widest mt-0.5">Toggle {labels.esi} deduction for company</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setConfig({ ...config, esiEnabled: !config.esiEnabled })}
                                aria-pressed={config.esiEnabled}
                                aria-label={`${labels.esi} enabled`}
                                disabled={!canToggleStatutory}
                                className={`w-12 h-6 rounded-full transition-all relative ${config.esiEnabled ? 'bg-emerald-600' : 'bg-slate-300'} ${!canToggleStatutory ? 'opacity-50 cursor-not-allowed' : ''}`}
                            >
                                <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all ${config.esiEnabled ? 'right-1' : 'left-1'}`} />
                            </button>
                        </div>
                        )}

                        {fields.pt && (
                        <div className="flex items-center justify-between p-4 bg-slate-50 rounded-md">
                            <div>
                                <p className="text-[11px] font-black text-slate-900 uppercase tracking-tight">{labels.pt} Logic</p>
                                <p className="text-[9px] text-slate-500 uppercase tracking-widest mt-0.5">Automate state-specific PT deductions</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setConfig({ ...config, professionalTaxEnabled: !config.professionalTaxEnabled })}
                                aria-pressed={config.professionalTaxEnabled}
                                aria-label={`${labels.pt} enabled`}
                                disabled={!canToggleStatutory}
                                className={`w-12 h-6 rounded-full transition-all relative ${config.professionalTaxEnabled ? 'bg-primary-900' : 'bg-slate-300'} ${!canToggleStatutory ? 'opacity-50 cursor-not-allowed' : ''}`}
                            >
                                <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all ${config.professionalTaxEnabled ? 'right-1' : 'left-1'}`} />
                            </button>
                        </div>
                        )}

                        {fields.tds && (
                        <div className="flex items-center justify-between p-4 bg-slate-50 rounded-md">
                            <div>
                                <p className="text-[11px] font-black text-slate-900 uppercase tracking-tight">{labels.tds} Estimates</p>
                                <p className="text-[9px] text-slate-500 uppercase tracking-widest mt-0.5">Enable automated {labels.tds} slab calculations</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setConfig({ ...config, tdsEnabled: !config.tdsEnabled })}
                                aria-pressed={config.tdsEnabled}
                                aria-label={`${labels.tds} enabled`}
                                disabled={!canToggleStatutory}
                                className={`w-12 h-6 rounded-full transition-all relative ${config.tdsEnabled ? 'bg-primary-900' : 'bg-slate-300'} ${!canToggleStatutory ? 'opacity-50 cursor-not-allowed' : ''}`}
                            >
                                <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all ${config.tdsEnabled ? 'right-1' : 'left-1'}`} />
                            </button>
                        </div>
                        )}
                    </div>

                    <div className="p-4 bg-amber-50 border border-amber-100 rounded-md">
                        <p className="text-[10px] text-amber-800 font-bold leading-relaxed flex items-center gap-2">
                            <Info size={14} />
                            NOTE: Updating these parameters will affect all UNAPPROVED payroll cycles immediately. Approved and Paid cycles remain locked against configuration drift.
                        </p>
                    </div>
                </div>

                {/* Accounting Mapping */}
                <div className="bg-white p-8 rounded-md border border-slate-200 shadow-sm md:col-span-2 space-y-6">
                    <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
                        <div className="h-8 w-8 rounded bg-primary-900 flex items-center justify-center">
                            <CreditCard size={14} className="text-white" />
                        </div>
                        <h3 className="text-xs font-black text-slate-900 uppercase tracking-widest">Accounting Integration Mapping</h3>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                        <div className="ent-form-group">
                            <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-1.5 block">Net Salary Payable Account</label>
                            <CustomSelect
                                options={accounts.map(a => ({ value: a.id, label: `${a.code} - ${a.name}` }))}
                                value={config.salaryPayableAccountId || ''}
                                onChange={(val) => setConfig({ ...config, salaryPayableAccountId: val })}
                                placeholder="Select Account"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-1.5 block">{labels.pf} Liability Account</label>
                            <CustomSelect
                                options={accounts.map(a => ({ value: a.id, label: `${a.code} - ${a.name}` }))}
                                value={config.pfPayableAccountId || ''}
                                onChange={(val) => setConfig({ ...config, pfPayableAccountId: val })}
                                placeholder="Select Account"
                            />
                        </div>
                        {fields.pt && (
                        <div className="ent-form-group">
                            <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-1.5 block">{labels.pt} Liability Account</label>
                            <CustomSelect
                                options={accounts.map(a => ({ value: a.id, label: `${a.code} - ${a.name}` }))}
                                value={config.ptPayableAccountId || ''}
                                onChange={(val) => setConfig({ ...config, ptPayableAccountId: val })}
                                placeholder="Select Account"
                            />
                        </div>
                        )}
                        {fields.tds && (
                        <div className="ent-form-group">
                            <label className="text-[9px] font-black uppercase tracking-widest text-slate-400 mb-1.5 block">{labels.tds} Liability Account</label>
                            <CustomSelect
                                options={accounts.map(a => ({ value: a.id, label: `${a.code} - ${a.name}` }))}
                                value={config.tdsPayableAccountId || ''}
                                onChange={(val) => setConfig({ ...config, tdsPayableAccountId: val })}
                                placeholder="Select Account"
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
