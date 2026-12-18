'use client';

import { useToast } from '@/hooks/useToast';
import { useState, useEffect, useMemo } from 'react';
import { Building, MapPin, Globe, CreditCard, Save, Upload, Loader2, Link as LinkIcon, Phone, Mail, FileText, Shield, Hash, Check, X, Crosshair, AlertTriangle, Lock } from 'lucide-react';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import TaxConfiguration from '@/components/settings/TaxConfiguration';
import FiscalTaxConfiguration from '@/components/settings/FiscalTaxConfiguration';
import UnitConfiguration from '@/components/settings/UnitConfiguration';
import InvoiceDisplaySettings from '@/components/settings/InvoiceDisplaySettings';
import { MicrosoftSsoCard } from '@/components/settings/MicrosoftSsoCard';
import { PermissionGuard } from '@/components/PermissionGuard';
import { MultiSelect } from '@/components/ui/MultiSelect';
import api from '@/lib/api';
import { resolveUrl } from '@/lib/utils/url';
import { getCountryCode, getCountryCurrencyHints, getFiscalYearHint, CountryCurrencyHints, FiscalYearHint } from '@/lib/country';
import { describeFiscalStart } from '@/lib/fiscal-year';
import { formatDate } from '@/lib/format';

interface CountryOption {
    id: string;
    code: string;
    name: string;
    currency?: { code?: string | null } | null;
}

export default function CompanySettingsPage() {
    const toast = useToast();
    const [company, setCompany] = useState<any>(null);
    const [activeTab, setActiveTab] = useState<'general' | 'invoiceSettings' | 'taxation' | 'units' | 'accounting'>('general');
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [logoFile, setLogoFile] = useState<File | null>(null);
    const [logoPreview, setLogoPreview] = useState<string | null>(null);
    const [uploadingLogo, setUploadingLogo] = useState(false);
    const [signatureFile, setSignatureFile] = useState<File | null>(null);
    const [signaturePreview, setSignaturePreview] = useState<string | null>(null);
    const [uploadingSignature, setUploadingSignature] = useState(false);

    const [letterheadFile, setLetterheadFile] = useState<File | null>(null);
    const [letterheadPreview, setLetterheadPreview] = useState<string | null>(null);
    const [uploadingLetterhead, setUploadingLetterhead] = useState(false);

    const [continuationFile, setContinuationFile] = useState<File | null>(null);
    const [continuationPreview, setContinuationPreview] = useState<string | null>(null);
    const [uploadingContinuation, setUploadingContinuation] = useState(false);

    const [saving, setSaving] = useState(false);

    // MC-5: country-aware settings
    const [countries, setCountries] = useState<CountryOption[]>([]);
    const [suggestedCountryCode, setSuggestedCountryCode] = useState<string | null>(null);
    const [suggestedDefaults, setSuggestedDefaults] = useState<CountryCurrencyHints | null>(null);


    // MC-HYBRID: fiscal year config + free-form tax registrations (GET/PUT /company)
    const [suggestedFiscal, setSuggestedFiscal] = useState<FiscalYearHint | null>(null);

    useEffect(() => {
        fetchCompany();
        fetchCountries();
    }, []);

    const fetchCountries = async () => {
        try {
            const res = await api.get('/platform/countries');
            setCountries(res.data || []);
        } catch (error) {
            console.error('Failed to load countries', error);
        }
    };

    const fetchCompany = async () => {
        setLoadError('');
        try {
            const res = await api.get('/company');
            const raw = res.data?.company || {};
            setCompany({
                ...raw,
                gstin: raw.gstin || '',
                pan: raw.pan || '',
                tan: raw.tan || '',
                fiscalYearStartMonth: raw.fiscalYearStartMonth ?? 4,
                fiscalYearStartDay: raw.fiscalYearStartDay ?? 1,
                taxRegistrations:
                    raw.taxRegistrations && typeof raw.taxRegistrations === 'object' && !Array.isArray(raw.taxRegistrations)
                        ? raw.taxRegistrations
                        : {},
                invoiceSettings: {
                    llpin: '',
                    website: '',
                    signatoryName: '',
                    signatoryDesignation: '',
                    ...(raw.invoiceSettings || {})
                }
            });
            if (raw.logo) {
                setLogoPreview(resolveUrl(raw.logo));
            }
            if (raw.digitalSignature) {
                setSignaturePreview(resolveUrl(raw.digitalSignature));
            }
            if (raw.letterhead) {
                setLetterheadPreview(resolveUrl(raw.letterhead));
            }
            if (raw.continuationSheet) {
                setContinuationPreview(resolveUrl(raw.continuationSheet));
            }
        } catch (error: any) {
            console.error('Failed to fetch company details', error);
            setLoadError(error?.response?.data?.error || 'Could not reach the company settings service.');
            toast.error('Failed to load company details');
        } finally {
            setLoading(false);
        }
    };

    // Geo-fence helper: fill latitude/longitude from the browser's location.
    const handleUseCurrentLocation = () => {
        if (!navigator.geolocation) {
            toast.error('Geolocation is not supported in this browser');
            return;
        }
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                setCompany((prev: any) =>
                    prev
                        ? { ...prev, latitude: pos.coords.latitude.toFixed(6), longitude: pos.coords.longitude.toFixed(6) }
                        : prev
                );
                toast.success('Coordinates filled from your current location');
            },
            () => toast.error('Could not read your location. Check browser permissions.')
        );
    };

    const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            setLogoFile(file);
            setLogoPreview(URL.createObjectURL(file));
        }
    };

    const handleLogoUpload = async () => {
        if (!logoFile) return;
        setUploadingLogo(true);
        try {
            const formData = new FormData();
            formData.append('logo', logoFile);

            await api.put('/company/logo', formData);
            toast.success('Logo updated successfully!');
            fetchCompany(); // Refresh
            setLogoFile(null); // Clear file selection
        } catch (error) {
            console.error('Logo upload error', error);
            toast.error('Error uploading logo');
        } finally {
            setUploadingLogo(false);
        }
    };

    const handleSignatureChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            setSignatureFile(file);
            setSignaturePreview(URL.createObjectURL(file));
        }
    };

    const handleSignatureUpload = async () => {
        if (!signatureFile) return;
        setUploadingSignature(true);
        try {
            const formData = new FormData();
            formData.append('signature', signatureFile);

            await api.put('/company/signature', formData);
            toast.success('Signature updated successfully!');
            fetchCompany(); // Refresh
            setSignatureFile(null); // Clear file selection
        } catch (error) {
            console.error('Signature upload error', error);
            toast.error('Error uploading signature');
        } finally {
            setUploadingSignature(false);
        }
    };

    const handleLetterheadChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            setLetterheadFile(file);
            setLetterheadPreview(URL.createObjectURL(file));
        }
    };

    const handleLetterheadUpload = async () => {
        if (!letterheadFile) return;
        setUploadingLetterhead(true);
        try {
            const formData = new FormData();
            formData.append('letterhead', letterheadFile);

            await api.put('/company/letterhead-asset', formData);
            toast.success('Letterhead updated successfully!');
            fetchCompany(); // Refresh
            setLetterheadFile(null); // Clear file selection
        } catch (error) {
            console.error('Letterhead upload error', error);
            toast.error('Error uploading letterhead');
        } finally {
            setUploadingLetterhead(false);
        }
    };

    const handleContinuationChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            setContinuationFile(file);
            setContinuationPreview(URL.createObjectURL(file));
        }
    };

    const handleContinuationUpload = async () => {
        if (!continuationFile) return;
        setUploadingContinuation(true);
        try {
            const formData = new FormData();
            formData.append('continuationSheet', continuationFile);

            await api.put('/company/continuation-sheet-asset', formData);
            toast.success('Continuation sheet updated successfully!');
            fetchCompany(); // Refresh
            setContinuationFile(null); // Clear file selection
        } catch (error) {
            console.error('Continuation upload error', error);
            toast.error('Error uploading continuation sheet');
        } finally {
            setUploadingContinuation(false);
        }
    };

    const handleUpdateProfile = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        try {
            // GET returns resolved URLs for these assets; they are changed only via
            // the dedicated upload endpoints, so never echo them back on save.
            const payload = { ...company };
            delete payload.letterhead;
            delete payload.continuationSheet;
            delete payload.digitalSignature;
            await api.put('/company', payload);
            toast.success('Company profile updated successfully!');
            // Re-fetch so server-side normalization (ids, numbers, config defaults) is reflected.
            await fetchCompany();
        } catch (error: any) {
            console.error(error);
            toast.error(error?.response?.data?.error || 'An error occurred while saving');
        } finally {
            setSaving(false);
        }
    };

    // MC-5: country selection + suggested currency/timezone/locale defaults.
    const selectedCountryCode = useMemo(() => {
        if (!company) return 'IN';
        const byId = countries.find(c => c.id === company.countryId);
        if (byId) return byId.code;
        const raw = String(company.country || '').trim().toUpperCase();
        const byCode = countries.find(c => c.code === raw);
        if (byCode) return byCode.code;
        return getCountryCode(company, countries);
    }, [company, countries]);

    const isIndia = selectedCountryCode === 'IN';

    const handleCountryChange = (code: string) => {
        const selected = countries.find(c => c.code === code);
        if (!selected || !company) return;
        setCompany({ ...company, country: selected.name, countryId: selected.id });
        setSuggestedCountryCode(code);
        setSuggestedDefaults(getCountryCurrencyHints(code));
        setSuggestedFiscal(getFiscalYearHint(code));
    };

    const applySuggestedDefaults = () => {
        if (!suggestedDefaults || !company) return;
        setCompany({
            ...company,
            currency: suggestedDefaults.currency,
            timezone: suggestedDefaults.timezone,
            locale: suggestedDefaults.locale,
            ...(suggestedFiscal
                ? { fiscalYearStartMonth: suggestedFiscal.month, fiscalYearStartDay: suggestedFiscal.day }
                : {}),
        });
        const fiscalNote = suggestedFiscal
            ? ` Fiscal year starts ${describeFiscalStart(suggestedFiscal.month, suggestedFiscal.day)}.`
            : '';
        toast.success(`Currency, timezone and locale set to ${suggestedDefaults.currency} / ${suggestedDefaults.timezone} / ${suggestedDefaults.locale}.${fiscalNote} Save Configuration to persist.`);
        setSuggestedDefaults(null);
        setSuggestedFiscal(null);
    };

    if (loading) return (
        <div className="max-w-7xl mx-auto pb-20 space-y-6">
            <div className="bg-white p-5 rounded-md border border-gray-200 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4 animate-pulse">
                <div className="h-10 w-64 bg-slate-100 rounded-md"></div>
                <div className="h-10 w-32 bg-slate-100 rounded-md"></div>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-1 space-y-6">
                    <div className="ent-card p-6 h-64 animate-pulse"></div>
                    <div className="ent-card p-6 h-32 animate-pulse"></div>
                </div>
                <div className="lg:col-span-2 space-y-6">
                    <div className="ent-card p-6 h-96 animate-pulse"></div>
                </div>
            </div>
        </div>
    );

    if (!company) return (
        <div className="max-w-7xl mx-auto pb-20">
            <div role="alert" className="ent-card p-10 flex flex-col items-center justify-center text-center gap-4">
                <AlertTriangle className="w-8 h-8 text-amber-500" aria-hidden="true" />
                <div>
                    <p className="text-sm font-black text-gray-900 uppercase tracking-tight">Company settings could not be loaded</p>
                    <p className="text-[11px] font-bold text-gray-500 mt-1">{loadError || 'No company record was returned for this account.'}</p>
                </div>
                <button
                    type="button"
                    onClick={fetchCompany}
                    className="ent-button-secondary px-4 py-2 text-[10px] flex items-center gap-2"
                >
                    <Loader2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Retry
                </button>
            </div>
        </div>
    );

    return (
        <div className="max-w-7xl mx-auto pb-20 space-y-6">
            <PageHeader
                title="Company Configuration"
                subtitle="System Configuration & Branding"
                icon={Building}
                actions={
                    (activeTab === 'general' || activeTab === 'invoiceSettings' || activeTab === 'accounting') ? (
                        <PermissionGuard module="Company" action="update">
                            <button
                                onClick={handleUpdateProfile}
                                disabled={saving}
                                className="px-5 py-2.5 bg-gray-900 text-white rounded-md text-[10px] font-black uppercase tracking-widest hover:bg-black transition-all flex items-center gap-2 shadow-xl shadow-gray-900/10 active:scale-95 disabled:opacity-50"
                            >
                                {saving ? <Loader2 className="animate-spin w-4 h-4" /> : <Save className="w-4 h-4" />}
                                {saving ? 'Synchronizing...' : 'Save Configuration'}
                            </button>
                        </PermissionGuard>
                    ) : null
                }
            />

            {/* Tabs */}
            <div className="flex border-b border-gray-200 mb-6 overflow-x-auto">
                <button
                    onClick={() => setActiveTab('general')}
                    className={`px-6 py-3 text-xs font-bold uppercase tracking-widest border-b-2 whitespace-nowrap transition-colors ${activeTab === 'general'
                        ? 'border-primary-600 text-primary-700'
                        : 'border-transparent text-gray-500 hover:text-gray-900 hover:border-gray-200'
                        }`}
                >
                    Organization & Branding
                </button>
                <button
                    onClick={() => setActiveTab('invoiceSettings')}
                    className={`px-6 py-3 text-xs font-bold uppercase tracking-widest border-b-2 whitespace-nowrap transition-colors ${activeTab === 'invoiceSettings'
                        ? 'border-primary-600 text-primary-700'
                        : 'border-transparent text-gray-500 hover:text-gray-900 hover:border-gray-200'
                        }`}
                >
                    Invoice Display Settings
                </button>
                <button
                    onClick={() => setActiveTab('taxation')}
                    className={`px-6 py-3 text-xs font-bold uppercase tracking-widest border-b-2 whitespace-nowrap transition-colors ${activeTab === 'taxation'
                        ? 'border-primary-600 text-primary-700'
                        : 'border-transparent text-gray-500 hover:text-gray-900 hover:border-gray-200'
                        }`}
                >
                    Taxation Rules
                </button>
                <button
                    onClick={() => setActiveTab('units')}
                    className={`px-6 py-3 text-xs font-bold uppercase tracking-widest border-b-2 whitespace-nowrap transition-colors ${activeTab === 'units'
                        ? 'border-primary-600 text-primary-700'
                        : 'border-transparent text-gray-500 hover:text-gray-900 hover:border-gray-200'
                        }`}
                >
                    Units of Measurement
                </button>
                <button
                    onClick={() => setActiveTab('accounting')}
                    className={`px-6 py-3 text-xs font-bold uppercase tracking-widest border-b-2 whitespace-nowrap transition-colors ${activeTab === 'accounting'
                        ? 'border-primary-600 text-primary-700'
                        : 'border-transparent text-gray-500 hover:text-gray-900 hover:border-gray-200'
                        }`}
                >
                    Accounting Controls
                </button>
            </div>

            {activeTab === 'general' && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 animate-fade-in">
                    {/* Left Column: Logo & Basic Info */}
                    <div className="lg:col-span-1 space-y-6">
                        {/* Logo Card */}
                        <div className="ent-card p-6">
                            <h2 className="text-sm font-black text-gray-900 uppercase tracking-tight mb-4 flex items-center gap-2">
                                <Upload className="w-4 h-4 text-gray-400" />
                                Brand Assets
                            </h2>

                            <div className="flex flex-col items-center">
                                <div className="h-40 w-40 border-2 border-dashed border-gray-200 rounded-md overflow-hidden flex items-center justify-center bg-gray-50 mb-6 relative group">
                                    {logoPreview ? (
                                        <img src={logoPreview} alt="Company Logo" className="h-full w-full object-contain p-4" />
                                    ) : (
                                        <span className="text-[10px] font-black text-gray-300 uppercase tracking-widest">No Asset</span>
                                    )}
                                    <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center pointer-events-none">
                                        <span className="text-[9px] font-black text-white uppercase tracking-widest">Change</span>
                                    </div>
                                </div>

                                <label className="block w-full mb-3">
                                    <span className="sr-only">Choose logo</span>
                                    <input
                                        type="file"
                                        accept="image/*"
                                        onChange={handleLogoChange}
                                        className="block w-full text-[10px] text-gray-500 font-bold uppercase
                                    file:mr-4 file:py-2 file:px-4
                                    file:rounded-md file:border-0
                                    file:text-[9px] file:font-black file:uppercase file:tracking-widest
                                    file:bg-primary-50 file:text-primary-700
                                    hover:file:bg-primary-100 cursor-pointer"
                                    />
                                </label>

                                {logoFile && (
                                    <button
                                        onClick={handleLogoUpload}
                                        disabled={uploadingLogo}
                                        className="w-full px-4 py-2 bg-primary-600 text-white text-[10px] font-black uppercase tracking-widest rounded-md hover:bg-primary-700 transition-all shadow-md active:scale-95 disabled:opacity-50 mb-3"
                                    >
                                        {uploadingLogo ? 'Uploading Logo...' : 'Confirm Logo Upload'}
                                    </button>
                                )}

                                <div className="w-full border-t border-gray-100 my-6"></div>

                                {/* Digital Signature */}
                                <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-4 w-full">Authorized Signature</h3>

                                <div className="h-24 w-full border border-gray-100 rounded-md overflow-hidden flex items-center justify-center bg-white mb-4 relative group">
                                    {signaturePreview ? (
                                        <img src={signaturePreview} alt="Company Signature" className="h-full w-full object-contain p-2" />
                                    ) : (
                                        <span className="text-[10px] font-black text-gray-300 uppercase tracking-widest">No Signature</span>
                                    )}
                                </div>

                                <label className="block w-full mb-3">
                                    <span className="sr-only">Choose signature</span>
                                    <input
                                        type="file"
                                        accept="image/*"
                                        onChange={handleSignatureChange}
                                        className="block w-full text-[10px] text-gray-500 font-bold uppercase
                                    file:mr-4 file:py-2 file:px-4
                                    file:rounded-md file:border-0
                                    file:text-[9px] file:font-black file:uppercase file:tracking-widest
                                    file:bg-slate-50 file:text-slate-700
                                    hover:file:bg-slate-100 cursor-pointer"
                                    />
                                </label>

                                {signatureFile && (
                                    <button
                                        onClick={handleSignatureUpload}
                                        disabled={uploadingSignature}
                                        className="w-full px-4 py-2 bg-emerald-600 text-white text-[10px] font-black uppercase tracking-widest rounded-md hover:bg-emerald-700 transition-all shadow-md active:scale-95 disabled:opacity-50"
                                    >
                                        {uploadingSignature ? 'Uploading Signature...' : 'Confirm Signature Upload'}
                                    </button>
                                )}

                                <div className="w-full border-t border-gray-100 my-6"></div>

                                {/* Letterhead Assets */}
                                <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-4 w-full text-center">Document Engine Assets</h3>

                                {/* First Page Letterhead */}
                                <div className="w-full mb-6">
                                    <label htmlFor="company-letterhead-file" className="text-[9px] font-black text-gray-900 uppercase tracking-widest mb-2 block">1st Page Letterhead</label>
                                    <div className="h-40 w-full border border-gray-100 rounded-md overflow-hidden flex items-center justify-center bg-white mb-2 relative group grayscale hover:grayscale-0 transition-all">
                                        {(letterheadFile?.type === 'application/pdf' || (company?.letterhead?.toLowerCase().endsWith('.pdf'))) ? (
                                            <div className="flex flex-col items-center gap-2">
                                                <div className="bg-red-50 p-3 rounded-full">
                                                    <Upload className="w-8 h-8 text-red-500" />
                                                </div>
                                                <span className="text-[10px] font-black text-red-600 uppercase tracking-widest">PDF Letterhead Set</span>
                                            </div>
                                        ) : letterheadPreview ? (
                                            <img src={letterheadPreview} alt="Letterhead" className="h-full w-full object-contain p-2" />
                                        ) : (
                                            <span className="text-[9px] font-black text-gray-300 uppercase tracking-widest">A4 Background Not Set</span>
                                        )}
                                    </div>
                                    <input
                                        id="company-letterhead-file"
                                        type="file"
                                        accept="image/*,application/pdf"
                                        onChange={handleLetterheadChange}
                                        className="block w-full text-[9px] text-gray-400 font-bold uppercase cursor-pointer"
                                    />
                                    {letterheadFile && (
                                        <button
                                            onClick={handleLetterheadUpload}
                                            disabled={uploadingLetterhead}
                                            className="w-full mt-2 px-3 py-1.5 bg-gray-900 text-white text-[9px] font-black uppercase tracking-widest rounded transition-all active:scale-95"
                                        >
                                            {uploadingLetterhead ? 'Uploading...' : 'Upload Letterhead'}
                                        </button>
                                    )}
                                </div>

                                {/* Continuation Sheet */}
                                <div className="w-full">
                                    <label htmlFor="company-continuation-file" className="text-[9px] font-black text-gray-900 uppercase tracking-widest mb-2 block">Continuation Sheet</label>
                                    <div className="h-40 w-full border border-gray-100 rounded-md overflow-hidden flex items-center justify-center bg-white mb-2 relative group grayscale hover:grayscale-0 transition-all">
                                        {(continuationFile?.type === 'application/pdf' || (company?.continuationSheet?.toLowerCase().endsWith('.pdf'))) ? (
                                            <div className="flex flex-col items-center gap-2">
                                                <div className="bg-red-50 p-3 rounded-full">
                                                    <Upload className="w-8 h-8 text-red-500" />
                                                </div>
                                                <span className="text-[10px] font-black text-red-600 uppercase tracking-widest">PDF Sheet Set</span>
                                            </div>
                                        ) : continuationPreview ? (
                                            <img src={continuationPreview} alt="Continuation Sheet" className="h-full w-full object-contain p-2" />
                                        ) : (
                                            <span className="text-[9px] font-black text-gray-300 uppercase tracking-widest">Next Pages Background</span>
                                        )}
                                    </div>
                                    <input
                                        id="company-continuation-file"
                                        type="file"
                                        accept="image/*,application/pdf"
                                        onChange={handleContinuationChange}
                                        className="block w-full text-[9px] text-gray-400 font-bold uppercase cursor-pointer"
                                    />
                                    {continuationFile && (
                                        <button
                                            onClick={handleContinuationUpload}
                                            disabled={uploadingContinuation}
                                            className="w-full mt-2 px-3 py-1.5 bg-gray-900 text-white text-[9px] font-black uppercase tracking-widest rounded transition-all active:scale-95"
                                        >
                                            {uploadingContinuation ? 'Uploading...' : 'Upload Continuation'}
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>

                        <div className="ent-card p-6 border-l-4 border-l-amber-400">
                            <h2 className="text-sm font-black text-gray-900 uppercase tracking-tight mb-2">System Note</h2>
                            <p className="text-[11px] text-gray-500 leading-relaxed">
                                Changes made to the company profile will reflect across all modules, invoices, and payslips immediately. Ensure legal details are accurate for compliance.
                            </p>
                        </div>
                    </div>

                    {/* Right Column: Details Form */}
                    <div className="lg:col-span-2">
                        <form onSubmit={handleUpdateProfile} className="space-y-6">

                            {/* Section 1: Basic Information */}
                            <div className="ent-card p-6">
                                <h2 className="text-sm font-black text-gray-900 mb-6 flex items-center gap-2 uppercase tracking-tight border-b border-gray-100 pb-2">
                                    <Building className="w-4 h-4 text-primary-600" />
                                    Organization Profile
                                </h2>
                                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                                    <div className="ent-form-group">
                                        <label htmlFor="company-name" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Display Name</label>
                                        <input
                                            id="company-name"
                                            type="text"
                                            required
                                            value={company.name || ''}
                                            onChange={e => setCompany({ ...company, name: e.target.value })}
                                            className="ent-input w-full font-bold"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-legal-name" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Legal Registered Name</label>
                                        <input
                                            id="company-legal-name"
                                            type="text"
                                            value={company.legalName || ''}
                                            onChange={e => setCompany({ ...company, legalName: e.target.value })}
                                            className="ent-input w-full"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-email" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block flex items-center gap-1">
                                            <Mail size={10} /> Contact Email
                                        </label>
                                        <input
                                            id="company-email"
                                            type="email"
                                            value={company.email || ''}
                                            onChange={e => setCompany({ ...company, email: e.target.value })}
                                            className="ent-input w-full"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-phone" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block flex items-center gap-1">
                                            <Phone size={10} /> Contact Phone
                                        </label>
                                        <input
                                            id="company-phone"
                                            type="text"
                                            value={company.phone || ''}
                                            onChange={e => setCompany({ ...company, phone: e.target.value })}
                                            className="ent-input w-full"
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* Section: Tax, Statutory & Legal Identifiers */}
                            <div className="ent-card p-6">
                                <h2 className="text-sm font-black text-gray-900 mb-2 flex items-center gap-2 uppercase tracking-tight border-b border-gray-100 pb-2">
                                    <FileText className="w-4 h-4 text-primary-600" />
                                    Tax & Statutory Identification
                                </h2>
                                <p className="text-[10px] text-gray-500 mb-6 uppercase font-bold tracking-tight">
                                    Official identification numbers displayed on proposals, quotations, invoices & compliance documents.
                                </p>
                                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                                    <div className="ent-form-group">
                                        <label htmlFor="company-gstin" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">
                                            {isIndia ? 'GSTIN / GST Number' : 'Tax ID'}
                                        </label>
                                        <input
                                            id="company-gstin"
                                            type="text"
                                            value={company.gstin || ''}
                                            onChange={e => setCompany({ ...company, gstin: e.target.value.toUpperCase() })}
                                            className="ent-input w-full font-mono font-bold uppercase"
                                            placeholder={isIndia ? 'e.g. 23ACMFA4913C1ZU' : 'e.g. Company tax identification number'}
                                            maxLength={isIndia ? 15 : undefined}
                                        />
                                        <span className="text-[9px] text-gray-400 mt-1 block">
                                            {isIndia ? '15-digit GST Identification Number' : 'Company tax identification number'}
                                        </span>
                                    </div>

                                    <div className="ent-form-group">
                                        <label htmlFor="company-pan" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">
                                            PAN (Income Tax)
                                        </label>
                                        <input
                                            id="company-pan"
                                            type="text"
                                            value={company.pan || ''}
                                            onChange={e => setCompany({ ...company, pan: e.target.value.toUpperCase() })}
                                            className="ent-input w-full font-mono font-bold uppercase"
                                            placeholder="e.g. ACMFA4913C"
                                            maxLength={10}
                                        />
                                        <span className="text-[9px] text-gray-400 mt-1 block">10-digit Income Tax PAN</span>
                                    </div>

                                    <div className="ent-form-group">
                                        <label htmlFor="company-tan" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">
                                            TAN (Tax Deduction No)
                                        </label>
                                        <input
                                            id="company-tan"
                                            type="text"
                                            value={company.tan || ''}
                                            onChange={e => setCompany({ ...company, tan: e.target.value.toUpperCase() })}
                                            className="ent-input w-full font-mono font-bold uppercase"
                                            placeholder="e.g. BPLA19893G"
                                            maxLength={10}
                                        />
                                        <span className="text-[9px] text-gray-400 mt-1 block">10-digit Tax Deduction Account Number</span>
                                    </div>

                                    <div className="ent-form-group">
                                        <label htmlFor="company-llpin" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">
                                            LLPIN / CIN / Reg. No
                                        </label>
                                        <input
                                            id="company-llpin"
                                            type="text"
                                            value={company.invoiceSettings?.llpin || ''}
                                            onChange={e => setCompany({
                                                ...company,
                                                invoiceSettings: {
                                                    ...(company.invoiceSettings || {}),
                                                    llpin: e.target.value.toUpperCase()
                                                }
                                            })}
                                            className="ent-input w-full font-mono font-bold uppercase"
                                            placeholder="e.g. ACT-4938"
                                        />
                                        <span className="text-[9px] text-gray-400 mt-1 block">LLP / Corporate Registration Number</span>
                                    </div>

                                    <div className="ent-form-group">
                                        <label htmlFor="company-website" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block flex items-center gap-1">
                                            <Globe size={10} /> Official Website
                                        </label>
                                        <input
                                            id="company-website"
                                            type="text"
                                            value={company.invoiceSettings?.website || ''}
                                            onChange={e => setCompany({
                                                ...company,
                                                invoiceSettings: {
                                                    ...(company.invoiceSettings || {}),
                                                    website: e.target.value
                                                }
                                            })}
                                            className="ent-input w-full"
                                            placeholder="e.g. https://www.applizor.com"
                                        />
                                        <span className="text-[9px] text-gray-400 mt-1 block">Company website URL</span>
                                    </div>

                                    <div className="ent-form-group">
                                        <label htmlFor="company-signatory-name" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">
                                            Authorized Signatory Name
                                        </label>
                                        <input
                                            id="company-signatory-name"
                                            type="text"
                                            value={company.invoiceSettings?.signatoryName || ''}
                                            onChange={e => setCompany({
                                                ...company,
                                                invoiceSettings: {
                                                    ...(company.invoiceSettings || {}),
                                                    signatoryName: e.target.value
                                                }
                                            })}
                                            className="ent-input w-full font-bold"
                                            placeholder="e.g. Arun Kumar Vishwakarma"
                                        />
                                        <span className="text-[9px] text-gray-400 mt-1 block">Name printed below digital signature</span>
                                    </div>

                                    <div className="ent-form-group sm:col-span-2 lg:col-span-3">
                                        <label htmlFor="company-signatory-designation" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">
                                            Signatory Designation / Role
                                        </label>
                                        <input
                                            id="company-signatory-designation"
                                            type="text"
                                            value={company.invoiceSettings?.signatoryDesignation || ''}
                                            onChange={e => setCompany({
                                                ...company,
                                                invoiceSettings: {
                                                    ...(company.invoiceSettings || {}),
                                                    signatoryDesignation: e.target.value
                                                }
                                            })}
                                            className="ent-input w-full"
                                            placeholder="e.g. Founder & Managing Partner"
                                        />
                                        <span className="text-[9px] text-gray-400 mt-1 block">Official title (e.g., Director, Partner, CEO)</span>
                                    </div>
                                </div>
                            </div>

                            {/* MC-HYBRID: Fiscal & Tax Configuration (fiscal year window + taxRegistrations) */}
                            <FiscalTaxConfiguration
                                startMonth={company.fiscalYearStartMonth ?? 4}
                                startDay={company.fiscalYearStartDay ?? 1}
                                onFiscalStartChange={(month, day) => setCompany({ ...company, fiscalYearStartMonth: month, fiscalYearStartDay: day })}
                                taxRegistrations={company.taxRegistrations || {}}
                                onTaxRegistrationsChange={(next) => setCompany({ ...company, taxRegistrations: next })}
                                countryCode={selectedCountryCode}
                            />

                            {/* Section 2: Location */}
                            <div className="ent-card p-6">
                                <h2 className="text-sm font-black text-gray-900 mb-6 flex items-center gap-2 uppercase tracking-tight border-b border-gray-100 pb-2">
                                    <MapPin className="w-4 h-4 text-primary-600" />
                                    Headquarters Location
                                </h2>
                                <div className="space-y-6">
                                    <div className="ent-form-group">
                                        <label htmlFor="company-address" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Street Address</label>
                                        <textarea
                                            id="company-address"
                                            rows={2}
                                            value={company.address || ''}
                                            onChange={e => setCompany({ ...company, address: e.target.value })}
                                            className="ent-input w-full resize-none"
                                        />
                                    </div>
                                    <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
                                        <div className="ent-form-group">
                                            <label htmlFor="company-city" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">City / Metro</label>
                                            <input
                                                id="company-city"
                                                type="text"
                                                value={company.city || ''}
                                                onChange={e => setCompany({ ...company, city: e.target.value })}
                                                className="ent-input w-full"
                                            />
                                        </div>
                                        <div className="ent-form-group">
                                            <label htmlFor="company-state" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">State / Prov</label>
                                            <input
                                                id="company-state"
                                                type="text"
                                                value={company.state || ''}
                                                onChange={e => setCompany({ ...company, state: e.target.value })}
                                                className="ent-input w-full"
                                            />
                                        </div>
                                        <div className="ent-form-group">
                                            <label htmlFor="company-pincode" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Postal Code</label>
                                            <input
                                                id="company-pincode"
                                                type="text"
                                                value={company.pincode || ''}
                                                onChange={e => setCompany({ ...company, pincode: e.target.value })}
                                                className="ent-input w-full"
                                            />
                                        </div>
                                        <div className="ent-form-group">
                                            <span className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Country</span>
                                            {countries.length > 0 ? (
                                                <CustomSelect
                                                    options={countries.map(c => ({ label: `${c.name} (${c.code})`, value: c.code }))}
                                                    value={selectedCountryCode}
                                                    onChange={handleCountryChange}
                                                    placeholder={company.country || 'Select country'}
                                                    ariaLabel="Country"
                                                    className="w-full"
                                                />
                                            ) : (
                                                <input
                                                    type="text"
                                                    value={company.country || ''}
                                                    onChange={e => setCompany({ ...company, country: e.target.value })}
                                                    className="ent-input w-full"
                                                    placeholder="e.g. India"
                                                />
                                            )}
                                        </div>
                                        <div className="ent-form-group">
                                            <span className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Base Currency</span>
                                            <CustomSelect
                                                options={[
                                                    { label: 'INR - Indian Rupee', value: 'INR' },
                                                    { label: 'USD - US Dollar', value: 'USD' },
                                                    { label: 'EUR - Euro', value: 'EUR' },
                                                    { label: 'GBP - British Pound', value: 'GBP' },
                                                    { label: 'AUD - Australian Dollar', value: 'AUD' },
                                                    { label: 'CAD - Canadian Dollar', value: 'CAD' },
                                                    { label: 'SGD - Singapore Dollar', value: 'SGD' },
                                                    { label: 'AED - UAE Dirham', value: 'AED' }
                                                ]}
                                                value={company.currency || 'INR'}
                                                onChange={val => setCompany({ ...company, currency: val })}
                                                ariaLabel="Base currency"
                                                className="w-full"
                                            />
                                        </div>
                                        <div className="ent-form-group">
                                            <label htmlFor="company-timezone" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Timezone</label>
                                            <input
                                                id="company-timezone"
                                                type="text"
                                                value={company.timezone || ''}
                                                onChange={e => setCompany({ ...company, timezone: e.target.value })}
                                                aria-describedby="company-timezone-help"
                                                className="ent-input w-full font-mono"
                                                placeholder="e.g. Asia/Kolkata"
                                            />
                                            <span id="company-timezone-help" className="text-[9px] text-gray-400 mt-1 block">IANA timezone (e.g. Asia/Kolkata). Used for dates across the app.</span>
                                        </div>
                                        <div className="ent-form-group">
                                            <label htmlFor="company-locale" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Locale</label>
                                            <input
                                                id="company-locale"
                                                type="text"
                                                value={company.locale || ''}
                                                onChange={e => setCompany({ ...company, locale: e.target.value })}
                                                aria-describedby="company-locale-help"
                                                className="ent-input w-full font-mono"
                                                placeholder="e.g. en-IN"
                                            />
                                            <span id="company-locale-help" className="text-[9px] text-gray-400 mt-1 block">Language-region code (e.g. en-IN, en-US). Leave empty to clear.</span>
                                        </div>
                                        <div className="ent-form-group">
                                            <span className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Weekly Off Days</span>
                                            <MultiSelect
                                                options={[
                                                    { label: 'Monday', value: 'Monday' },
                                                    { label: 'Tuesday', value: 'Tuesday' },
                                                    { label: 'Wednesday', value: 'Wednesday' },
                                                    { label: 'Thursday', value: 'Thursday' },
                                                    { label: 'Friday', value: 'Friday' },
                                                    { label: 'Saturday', value: 'Saturday' },
                                                    { label: 'Sunday', value: 'Sunday' }
                                                ]}
                                                value={company.offDays ? company.offDays.split(',').map((s: string) => s.trim()) : []}
                                                onChange={vals => setCompany({ ...company, offDays: vals.join(', ') })}
                                                placeholder="Select off days"
                                                ariaLabel="Weekly off days"
                                            />
                                        </div>
                                    </div>

                                    {suggestedDefaults && (
                                        <div className="rounded-md border border-primary-100 bg-primary-50/50 p-4 flex flex-col md:flex-row md:items-center gap-4">
                                            <div className="flex-1 min-w-0">
                                                <p className="text-[10px] font-black uppercase tracking-widest text-primary-700 mb-2">
                                                    Suggested defaults for {countries.find(c => c.code === suggestedCountryCode)?.name || suggestedCountryCode}
                                                </p>
                                                <div className="flex flex-wrap gap-x-6 gap-y-1 text-[11px] font-bold text-gray-700">
                                                    <span>Currency: <span className="font-mono text-primary-700">{suggestedDefaults.currency}</span></span>
                                                    <span>Timezone: <span className="font-mono text-primary-700">{suggestedDefaults.timezone}</span></span>
                                                    <span>Locale: <span className="font-mono text-primary-700">{suggestedDefaults.locale}</span></span>
                                                    {suggestedFiscal && (
                                                        <span>Fiscal year: <span className="font-mono text-primary-700">{describeFiscalStart(suggestedFiscal.month, suggestedFiscal.day)}</span></span>
                                                    )}
                                                </div>
                                                <p className="text-[9px] text-gray-400 mt-1.5">
                                                    Nothing is overwritten automatically. Apply fills currency, timezone and locale{suggestedFiscal ? ', plus the fiscal year start' : ''} on this form. Save Configuration to persist.
                                                </p>
                                            </div>
                                            <div className="flex items-center gap-2 shrink-0">
                                                <button
                                                    type="button"
                                                    onClick={applySuggestedDefaults}
                                                    className="px-3 py-2 bg-primary-700 text-white rounded-md text-[9px] font-black uppercase tracking-widest hover:bg-primary-800 transition-colors flex items-center gap-1.5"
                                                >
                                                    <Check size={12} /> Apply
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => { setSuggestedDefaults(null); setSuggestedFiscal(null); }}
                                                    className="px-3 py-2 border border-gray-200 text-gray-500 rounded-md text-[9px] font-black uppercase tracking-widest hover:bg-white transition-colors flex items-center gap-1.5"
                                                >
                                                    <X size={12} /> Dismiss
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Attendance Geo-fence: Company.latitude/longitude/radius (backend enforces on check-in/out) */}
                            <div className="ent-card p-6">
                                <h2 className="text-sm font-black text-gray-900 mb-6 flex items-center gap-2 uppercase tracking-tight border-b border-gray-100 pb-2">
                                    <MapPin className="w-4 h-4 text-primary-600" />
                                    Attendance Geo-fence
                                </h2>
                                <p className="text-[10px] text-gray-500 mb-6 uppercase font-bold tracking-tight">
                                    Restrict attendance check-in and check-out to a physical office radius. Leave the coordinates empty to allow punching from anywhere.
                                </p>
                                <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
                                    <div className="ent-form-group">
                                        <label htmlFor="company-latitude" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Office Latitude</label>
                                        <input
                                            id="company-latitude"
                                            type="number"
                                            min={-90}
                                            max={90}
                                            step="any"
                                            value={company.latitude ?? ''}
                                            onChange={e => setCompany({ ...company, latitude: e.target.value })}
                                            className="ent-input w-full font-mono"
                                            placeholder="e.g. 12.971599"
                                            aria-describedby="company-geofence-help"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-longitude" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Office Longitude</label>
                                        <input
                                            id="company-longitude"
                                            type="number"
                                            min={-180}
                                            max={180}
                                            step="any"
                                            value={company.longitude ?? ''}
                                            onChange={e => setCompany({ ...company, longitude: e.target.value })}
                                            className="ent-input w-full font-mono"
                                            placeholder="e.g. 77.594566"
                                            aria-describedby="company-geofence-help"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-radius" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Allowed Radius (metres)</label>
                                        <input
                                            id="company-radius"
                                            type="number"
                                            min={0}
                                            step={1}
                                            value={company.radius ?? ''}
                                            onChange={e => setCompany({ ...company, radius: e.target.value })}
                                            className="ent-input w-full font-mono"
                                            placeholder="100"
                                            aria-describedby="company-geofence-help"
                                        />
                                    </div>
                                </div>
                                <div className="mt-4 flex flex-wrap items-center gap-3">
                                    <button
                                        type="button"
                                        onClick={handleUseCurrentLocation}
                                        className="ent-button-secondary px-3 py-2 text-[9px] flex items-center gap-1.5"
                                    >
                                        <Crosshair size={12} aria-hidden="true" /> Use Current Location
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setCompany({ ...company, latitude: '', longitude: '', radius: '' })}
                                        className="ent-button-secondary px-3 py-2 text-[9px] flex items-center gap-1.5"
                                    >
                                        <X size={12} aria-hidden="true" /> Clear Geo-fence
                                    </button>
                                    <span id="company-geofence-help" className="text-[9px] text-gray-400 font-bold uppercase tracking-tight">
                                        Enforced on attendance check-in/out when coordinates are set. Clear + save disables it; an empty radius resets to the 100 m default.
                                    </span>
                                </div>
                            </div>

                            {/* Section 3: Bank Details */}
                            <div className="ent-card p-6">
                                <h2 className="text-sm font-black text-gray-900 mb-6 flex items-center gap-2 uppercase tracking-tight border-b border-gray-100 pb-2">
                                    <Building className="w-4 h-4 text-primary-600" />
                                    Bank Account Details
                                </h2>
                                <p className="text-[10px] text-gray-500 mb-6 uppercase font-bold tracking-tight">
                                    This information will be displayed on Invoices to facilitate client payments.
                                </p>
                                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                                    <div className="ent-form-group">
                                        <label htmlFor="company-bank-name" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Bank Name</label>
                                        <input
                                            id="company-bank-name"
                                            type="text"
                                            value={company.bankName || ''}
                                            onChange={e => setCompany({ ...company, bankName: e.target.value })}
                                            className="ent-input w-full"
                                            placeholder="e.g. HDFC Bank"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-bank-account-name" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Account Holder Name</label>
                                        <input
                                            id="company-bank-account-name"
                                            type="text"
                                            value={company.bankAccountName || ''}
                                            onChange={e => setCompany({ ...company, bankAccountName: e.target.value })}
                                            className="ent-input w-full"
                                            placeholder="e.g. Applizor Softech LLP"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-bank-account-number" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Account Number</label>
                                        <input
                                            id="company-bank-account-number"
                                            type="text"
                                            value={company.bankAccountNumber || ''}
                                            onChange={e => setCompany({ ...company, bankAccountNumber: e.target.value })}
                                            className="ent-input w-full font-mono"
                                            placeholder="e.g. 502000..."
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-bank-ifsc" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">IFSC / SWIFT Code</label>
                                        <input
                                            id="company-bank-ifsc"
                                            type="text"
                                            value={company.bankIfscCode || ''}
                                            onChange={e => setCompany({ ...company, bankIfscCode: e.target.value })}
                                            className="ent-input w-full font-mono uppercase"
                                            placeholder="e.g. HDFC0001234"
                                        />
                                    </div>
                                    <div className="ent-form-group sm:col-span-2">
                                        <label htmlFor="company-bank-branch" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Branch Name & Address</label>
                                        <input
                                            id="company-bank-branch"
                                            type="text"
                                            value={company.bankBranch || ''}
                                            onChange={e => setCompany({ ...company, bankBranch: e.target.value })}
                                            className="ent-input w-full"
                                            placeholder="e.g. Indiranagar, Bangalore"
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* Section 4: PDF Layout Settings */}
                            <div className="ent-card p-6 border-l-4 border-l-blue-500">
                                <h2 className="text-sm font-black text-gray-900 mb-6 flex items-center gap-2 uppercase tracking-tight border-b border-gray-100 pb-2">
                                    <CreditCard className="w-4 h-4 text-blue-600" />
                                    PDF Layout Configuration
                                </h2>
                                <p className="text-[10px] text-gray-500 mb-6 uppercase font-bold tracking-tight">
                                    Customize margins to align content with your uploaded Letterhead and Continuation sheets.
                                </p>

                                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                                    <div className="ent-form-group">
                                        <label htmlFor="company-pdf-margin-top" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">1st Page Top Margin (px)</label>
                                        <input
                                            id="company-pdf-margin-top"
                                            type="number"
                                            value={company.pdfMarginTop || 180}
                                            onChange={e => setCompany({ ...company, pdfMarginTop: parseInt(e.target.value) })}
                                            className="ent-input w-full font-mono text-blue-600"
                                        />
                                        <span className="text-[9px] text-gray-400 mt-1 block">Space for Letterhead header</span>
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-pdf-continuation-top" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Next Pages Top Margin (px)</label>
                                        <input
                                            id="company-pdf-continuation-top"
                                            type="number"
                                            value={company.pdfContinuationTop || 80}
                                            onChange={e => setCompany({ ...company, pdfContinuationTop: parseInt(e.target.value) })}
                                            className="ent-input w-full font-mono text-blue-600"
                                        />
                                        <span className="text-[9px] text-gray-400 mt-1 block">Space for Continuation header</span>
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-pdf-margin-bottom" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Bottom Margin (px)</label>
                                        <input
                                            id="company-pdf-margin-bottom"
                                            type="number"
                                            value={company.pdfMarginBottom || 80}
                                            onChange={e => setCompany({ ...company, pdfMarginBottom: parseInt(e.target.value) })}
                                            className="ent-input w-full font-mono text-blue-600"
                                        />
                                        <span className="text-[9px] text-gray-400 mt-1 block">Space for Footer</span>
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-pdf-margin-left" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Left Margin (px)</label>
                                        <input
                                            id="company-pdf-margin-left"
                                            type="number"
                                            value={company.pdfMarginLeft || 40}
                                            onChange={e => setCompany({ ...company, pdfMarginLeft: parseInt(e.target.value) })}
                                            className="ent-input w-full font-mono"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-pdf-margin-right" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Right Margin (px)</label>
                                        <input
                                            id="company-pdf-margin-right"
                                            type="number"
                                            value={company.pdfMarginRight || 40}
                                            onChange={e => setCompany({ ...company, pdfMarginRight: parseInt(e.target.value) })}
                                            className="ent-input w-full font-mono"
                                        />
                                    </div>
                                </div>
                            </div>
                        </form>
                    </div>

                    <PermissionGuard module="Company" action="update">
                        <div className="lg:col-span-3">
                            <MicrosoftSsoCard />
                        </div>
                    </PermissionGuard>
                </div>
            )}

            {activeTab === 'invoiceSettings' && (
                <InvoiceDisplaySettings
                    settings={company.invoiceSettings || {}}
                    onChange={(newSettings) => setCompany({ ...company, invoiceSettings: newSettings })}
                />
            )}

            {activeTab === 'taxation' && (
                <div className="animate-fade-in space-y-6">
                    <TaxConfiguration />
                </div>
            )}

            {activeTab === 'units' && (
                <div className="animate-fade-in space-y-6">
                    <UnitConfiguration />
                </div>
            )}

            {activeTab === 'accounting' && (
                <div className="animate-fade-in space-y-6">
                    {/* Ledger lock: Company.accountingLockDate, enforced by accounting.service on posting. */}
                    <div className="ent-card p-6 max-w-3xl">
                        <h2 className="text-sm font-black text-gray-900 mb-6 flex items-center gap-2 uppercase tracking-tight border-b border-gray-100 pb-2">
                            <Lock className="w-4 h-4 text-primary-600" />
                            Ledger Lock
                        </h2>
                        <p className="text-[10px] text-gray-500 mb-6 uppercase font-bold tracking-tight">
                            Journal entries dated on or before the lock date are rejected by the accounting engine. Use it after a period is closed. Set an earlier date to re-open a period; clear the date and save to remove the lock entirely.
                        </p>
                        <div className="ent-form-group max-w-xs">
                            <label htmlFor="company-accounting-lock-date" className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2 block">Lock Entries Through</label>
                            <input
                                id="company-accounting-lock-date"
                                type="date"
                                value={company.accountingLockDate ? String(company.accountingLockDate).slice(0, 10) : ''}
                                onChange={e => setCompany({ ...company, accountingLockDate: e.target.value })}
                                className="ent-input w-full font-mono"
                                aria-describedby="company-ledger-lock-help"
                            />
                            <span id="company-ledger-lock-help" className="text-[9px] text-gray-400 mt-1 block">
                                Applies to every accounting posting in this company.
                            </span>
                        </div>
                        <div className="mt-5 flex flex-wrap items-center gap-3">
                            {company.accountingLockDate ? (
                                <span className="ent-badge bg-amber-50 text-amber-700 border-amber-100">
                                    <Lock size={10} aria-hidden="true" className="mr-1" />
                                    Ledger locked through {formatDate(company.accountingLockDate)}
                                </span>
                            ) : (
                                <span className="ent-badge bg-emerald-50 text-emerald-700 border-emerald-100">
                                    No ledger lock set
                                </span>
                            )}
                            {company.accountingLockDate ? (
                                <button
                                    type="button"
                                    onClick={() => setCompany({ ...company, accountingLockDate: '' })}
                                    className="ent-button-secondary px-3 py-2 text-[9px] flex items-center gap-1.5"
                                >
                                    <X size={12} aria-hidden="true" /> Clear Lock
                                </button>
                            ) : null}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
