'use client';

import { useToast } from '@/hooks/useToast';
import { useState, useEffect, useMemo } from 'react';
import { Building, MapPin, Globe, CreditCard, Save, Upload, Loader2, Phone, Mail, FileText, Check, X, Crosshair, AlertTriangle, Lock } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { FilePickerButton } from '@/components/ui/FilePickerButton';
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

    const handleLogoSelect = (file: File | null) => {
        setLogoFile(file);
        if (file) {
            setLogoPreview(URL.createObjectURL(file));
        } else {
            setLogoPreview(company?.logo ? resolveUrl(company.logo) : null);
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
            fetchCompany();
            setLogoFile(null);
        } catch (error) {
            console.error('Logo upload error', error);
            toast.error('Error uploading logo');
        } finally {
            setUploadingLogo(false);
        }
    };

    const handleSignatureSelect = (file: File | null) => {
        setSignatureFile(file);
        if (file) {
            setSignaturePreview(URL.createObjectURL(file));
        } else {
            setSignaturePreview(company?.digitalSignature ? resolveUrl(company.digitalSignature) : null);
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
            fetchCompany();
            setSignatureFile(null);
        } catch (error) {
            console.error('Signature upload error', error);
            toast.error('Error uploading signature');
        } finally {
            setUploadingSignature(false);
        }
    };

    const handleLetterheadSelect = (file: File | null) => {
        setLetterheadFile(file);
        if (file) {
            setLetterheadPreview(URL.createObjectURL(file));
        } else {
            setLetterheadPreview(company?.letterhead ? resolveUrl(company.letterhead) : null);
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
            fetchCompany();
            setLetterheadFile(null);
        } catch (error) {
            console.error('Letterhead upload error', error);
            toast.error('Error uploading letterhead');
        } finally {
            setUploadingLetterhead(false);
        }
    };

    const handleContinuationSelect = (file: File | null) => {
        setContinuationFile(file);
        if (file) {
            setContinuationPreview(URL.createObjectURL(file));
        } else {
            setContinuationPreview(company?.continuationSheet ? resolveUrl(company.continuationSheet) : null);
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
            fetchCompany();
            setContinuationFile(null);
        } catch (error) {
            console.error('Continuation upload error', error);
            toast.error('Error uploading continuation sheet');
        } finally {
            setUploadingContinuation(false);
        }
    };

    const handleUpdateProfile = async (e?: React.FormEvent) => {
        e?.preventDefault();
        setSaving(true);
        try {
            const payload = { ...company };
            delete payload.logo;
            delete payload.letterhead;
            delete payload.continuationSheet;
            delete payload.digitalSignature;
            await api.put('/company', payload);
            toast.success('Company profile updated successfully!');
            await fetchCompany();
        } catch (error: any) {
            console.error(error);
            toast.error(error?.response?.data?.error || 'An error occurred while saving');
        } finally {
            setSaving(false);
        }
    };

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
        toast.success(`Currency, timezone and locale set to ${suggestedDefaults.currency} / ${suggestedDefaults.timezone} / ${suggestedDefaults.locale}.${fiscalNote} Save configuration to persist.`);
        setSuggestedDefaults(null);
        setSuggestedFiscal(null);
    };

    if (loading) return (
        <div className="max-w-7xl mx-auto pb-20 space-y-5">
            <div className="ent-card p-5 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 animate-pulse">
                <div className="h-9 w-64 bg-slate-200/70 rounded-lg" />
                <div className="h-9 w-36 bg-slate-200/70 rounded-lg" />
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                <div className="lg:col-span-1 space-y-5">
                    <div className="ent-card p-6 h-64 animate-pulse" />
                    <div className="ent-card p-6 h-32 animate-pulse" />
                </div>
                <div className="lg:col-span-2 space-y-5">
                    <div className="ent-card p-6 h-96 animate-pulse" />
                </div>
            </div>
        </div>
    );

    if (!company) return (
        <div className="max-w-7xl mx-auto pb-20">
            <div role="alert" className="ent-card p-10 flex flex-col items-center justify-center text-center gap-4">
                <span className="w-11 h-11 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center">
                    <AlertTriangle className="w-5 h-5" aria-hidden="true" />
                </span>
                <div>
                    <p className="text-[14.5px] font-semibold text-[#0f172a]">Company settings could not be loaded</p>
                    <p className="text-[12px] text-[#64748b] mt-1">{loadError || 'No company record was returned for this account.'}</p>
                </div>
                <button
                    type="button"
                    onClick={fetchCompany}
                    className="btn-secondary gap-2 whitespace-nowrap"
                >
                    <Loader2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Retry
                </button>
            </div>
        </div>
    );

    return (
        <div className="max-w-7xl mx-auto pb-20 space-y-5 animate-fade-in">
            <PageHeader
                title="Company settings"
                subtitle="Organization profile, brand assets, taxation, and accounting controls"
                icon={Building}
                actions={
                    (activeTab === 'general' || activeTab === 'invoiceSettings' || activeTab === 'accounting') ? (
                        <PermissionGuard module="Company" action="update">
                            <button
                                type="button"
                                onClick={() => handleUpdateProfile()}
                                disabled={saving}
                                className="btn-primary gap-2 whitespace-nowrap"
                            >
                                {saving ? <Loader2 className="animate-spin w-4 h-4" /> : <Save className="w-4 h-4" />}
                                {saving ? 'Saving…' : 'Save configuration'}
                            </button>
                        </PermissionGuard>
                    ) : null
                }
            />

            {/* Segmented Tabs */}
            <div className="overflow-x-auto pb-1">
                <div className="ent-seg-tabs" role="tablist" aria-label="Company configuration tabs">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'general'}
                        data-active={activeTab === 'general'}
                        onClick={() => setActiveTab('general')}
                        className="ent-seg-tab"
                    >
                        Organization &amp; branding
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'invoiceSettings'}
                        data-active={activeTab === 'invoiceSettings'}
                        onClick={() => setActiveTab('invoiceSettings')}
                        className="ent-seg-tab"
                    >
                        Invoice display
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'taxation'}
                        data-active={activeTab === 'taxation'}
                        onClick={() => setActiveTab('taxation')}
                        className="ent-seg-tab"
                    >
                        Taxation rules
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'units'}
                        data-active={activeTab === 'units'}
                        onClick={() => setActiveTab('units')}
                        className="ent-seg-tab"
                    >
                        Units of measurement
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'accounting'}
                        data-active={activeTab === 'accounting'}
                        onClick={() => setActiveTab('accounting')}
                        className="ent-seg-tab"
                    >
                        Accounting controls
                    </button>
                </div>
            </div>

            {activeTab === 'general' && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 animate-fade-in">
                    {/* Left Column: Logo & Brand Assets */}
                    <div className="lg:col-span-1 space-y-5">
                        <div className="ent-card p-5">
                            <div className="flex items-center gap-3 pb-3 mb-5 border-b border-slate-900/[0.06]">
                                <span className="w-8 h-8 rounded-full bg-[#eef2f6] text-[#111827] flex items-center justify-center shrink-0">
                                    <Upload className="w-4 h-4" aria-hidden="true" />
                                </span>
                                <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Brand assets</h2>
                            </div>

                            <div className="flex flex-col items-center">
                                <div className="h-36 w-36 border border-dashed border-slate-900/[0.15] rounded-xl overflow-hidden flex items-center justify-center bg-slate-50/80 mb-4 relative group">
                                    {logoPreview ? (
                                        <img src={logoPreview} alt="Company Logo" className="h-full w-full object-contain p-3" />
                                    ) : (
                                        <span className="text-[12px] font-medium text-[#94a3b8]">No logo</span>
                                    )}
                                    <div className="absolute inset-0 bg-slate-900/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center pointer-events-none">
                                        <span className="text-[12px] font-medium text-white">Change</span>
                                    </div>
                                </div>

                                <FilePickerButton
                                    id="company-logo-file"
                                    accept="image/*"
                                    file={logoFile}
                                    onFileSelect={handleLogoSelect}
                                    buttonLabel="Choose logo"
                                    placeholder={logoPreview ? 'Current logo uploaded' : 'Select logo image'}
                                    ariaLabel="Choose company logo"
                                    className="mb-3"
                                />

                                {logoFile && (
                                    <button
                                        type="button"
                                        onClick={handleLogoUpload}
                                        disabled={uploadingLogo}
                                        className="btn-primary w-full mb-3"
                                    >
                                        {uploadingLogo ? 'Uploading logo…' : 'Confirm logo upload'}
                                    </button>
                                )}

                                <div className="w-full border-t border-slate-900/[0.06] my-5" />

                                {/* Digital Signature */}
                                <h3 className="text-[12.5px] font-semibold text-[#0f172a] mb-3 w-full">Authorized signature</h3>

                                <div className="h-24 w-full border border-slate-900/[0.07] rounded-xl overflow-hidden flex items-center justify-center bg-white/80 mb-3 relative group">
                                    {signaturePreview ? (
                                        <img src={signaturePreview} alt="Company Signature" className="h-full w-full object-contain p-2" />
                                    ) : (
                                        <span className="text-[12px] font-medium text-[#94a3b8]">No signature</span>
                                    )}
                                </div>

                                <FilePickerButton
                                    id="company-signature-file"
                                    accept="image/*"
                                    file={signatureFile}
                                    onFileSelect={handleSignatureSelect}
                                    buttonLabel="Choose file"
                                    placeholder={signaturePreview ? 'Current signature active' : 'Select signature image'}
                                    ariaLabel="Choose authorized signature"
                                    className="mb-3"
                                />

                                {signatureFile && (
                                    <button
                                        type="button"
                                        onClick={handleSignatureUpload}
                                        disabled={uploadingSignature}
                                        className="btn-primary w-full"
                                    >
                                        {uploadingSignature ? 'Uploading signature…' : 'Confirm signature upload'}
                                    </button>
                                )}

                                <div className="w-full border-t border-slate-900/[0.06] my-5" />

                                {/* Letterhead Assets */}
                                <h3 className="text-[12.5px] font-semibold text-[#0f172a] mb-3 w-full">Document letterhead assets</h3>

                                {/* First Page Letterhead */}
                                <div className="w-full mb-5">
                                    <label htmlFor="company-letterhead-file" className="ent-label mb-2">1st page letterhead</label>
                                    <div className="h-36 w-full border border-slate-900/[0.07] rounded-xl overflow-hidden flex items-center justify-center bg-white/80 mb-2.5 relative group">
                                        {(letterheadFile?.type === 'application/pdf' || (company?.letterhead?.split('?')[0].toLowerCase().endsWith('.pdf'))) ? (
                                            <div className="flex flex-col items-center gap-2">
                                                <div className="w-10 h-10 rounded-full bg-[#fdecec] text-[#be123c] flex items-center justify-center">
                                                    <Upload className="w-4 h-4" aria-hidden="true" />
                                                </div>
                                                <span className="text-[12px] font-medium text-[#be123c]">PDF letterhead set</span>
                                            </div>
                                        ) : letterheadPreview ? (
                                            <img src={letterheadPreview} alt="Letterhead" className="h-full w-full object-contain p-2" />
                                        ) : (
                                            <span className="text-[12px] text-[#94a3b8]">A4 background not set</span>
                                        )}
                                    </div>
                                    <FilePickerButton
                                        id="company-letterhead-file"
                                        accept="image/*,application/pdf"
                                        file={letterheadFile}
                                        onFileSelect={handleLetterheadSelect}
                                        buttonLabel="Choose file"
                                        placeholder={company?.letterhead ? 'Letterhead uploaded' : 'Select A4 PNG or PDF'}
                                        ariaLabel="Choose first page letterhead"
                                    />
                                    {letterheadFile && (
                                        <button
                                            type="button"
                                            onClick={handleLetterheadUpload}
                                            disabled={uploadingLetterhead}
                                            className="btn-primary w-full mt-2.5"
                                        >
                                            {uploadingLetterhead ? 'Uploading…' : 'Upload letterhead'}
                                        </button>
                                    )}
                                </div>

                                {/* Continuation Sheet */}
                                <div className="w-full">
                                    <label htmlFor="company-continuation-file" className="ent-label mb-2">Continuation sheet</label>
                                    <div className="h-36 w-full border border-slate-900/[0.07] rounded-xl overflow-hidden flex items-center justify-center bg-white/80 mb-2.5 relative group">
                                        {(continuationFile?.type === 'application/pdf' || (company?.continuationSheet?.split('?')[0].toLowerCase().endsWith('.pdf'))) ? (
                                            <div className="flex flex-col items-center gap-2">
                                                <div className="w-10 h-10 rounded-full bg-[#fdecec] text-[#be123c] flex items-center justify-center">
                                                    <Upload className="w-4 h-4" aria-hidden="true" />
                                                </div>
                                                <span className="text-[12px] font-medium text-[#be123c]">PDF sheet set</span>
                                            </div>
                                        ) : continuationPreview ? (
                                            <img src={continuationPreview} alt="Continuation Sheet" className="h-full w-full object-contain p-2" />
                                        ) : (
                                            <span className="text-[12px] text-[#94a3b8]">Next pages background</span>
                                        )}
                                    </div>
                                    <FilePickerButton
                                        id="company-continuation-file"
                                        accept="image/*,application/pdf"
                                        file={continuationFile}
                                        onFileSelect={handleContinuationSelect}
                                        buttonLabel="Choose file"
                                        placeholder={company?.continuationSheet ? 'Continuation sheet uploaded' : 'Select A4 PNG or PDF'}
                                        ariaLabel="Choose continuation sheet"
                                    />
                                    {continuationFile && (
                                        <button
                                            type="button"
                                            onClick={handleContinuationUpload}
                                            disabled={uploadingContinuation}
                                            className="btn-primary w-full mt-2.5"
                                        >
                                            {uploadingContinuation ? 'Uploading…' : 'Upload continuation'}
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>

                        <div className="ent-tip-card p-5">
                            <h2 className="text-[13.5px] font-semibold text-[#0f172a] mb-1.5">System note</h2>
                            <p className="text-[12px] text-[#475569] leading-relaxed">
                                Changes made to the company profile reflect across all modules, invoices, and payslips immediately. Keep legal details accurate for compliance.
                            </p>
                        </div>
                    </div>

                    {/* Right Column: Details Form */}
                    <div className="lg:col-span-2">
                        <form onSubmit={handleUpdateProfile} className="space-y-5">

                            {/* Section 1: Basic Information */}
                            <div className="ent-card p-5">
                                <div className="flex items-center gap-3 pb-3 mb-5 border-b border-slate-900/[0.06]">
                                    <span className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                        <Building className="w-4 h-4" aria-hidden="true" />
                                    </span>
                                    <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Organization profile</h2>
                                </div>
                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                    <div className="ent-form-group">
                                        <label htmlFor="company-name" className="ent-label">Display name</label>
                                        <input
                                            id="company-name"
                                            type="text"
                                            required
                                            value={company.name || ''}
                                            onChange={e => setCompany({ ...company, name: e.target.value })}
                                            className="ent-input font-medium"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-legal-name" className="ent-label">Legal registered name</label>
                                        <input
                                            id="company-legal-name"
                                            type="text"
                                            value={company.legalName || ''}
                                            onChange={e => setCompany({ ...company, legalName: e.target.value })}
                                            className="ent-input"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-email" className="ent-label flex items-center gap-1.5">
                                            <Mail size={12} aria-hidden="true" /> Contact email
                                        </label>
                                        <input
                                            id="company-email"
                                            type="email"
                                            value={company.email || ''}
                                            onChange={e => setCompany({ ...company, email: e.target.value })}
                                            className="ent-input"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-phone" className="ent-label flex items-center gap-1.5">
                                            <Phone size={12} aria-hidden="true" /> Contact phone
                                        </label>
                                        <input
                                            id="company-phone"
                                            type="text"
                                            value={company.phone || ''}
                                            onChange={e => setCompany({ ...company, phone: e.target.value })}
                                            className="ent-input"
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* Section: Tax, Statutory & Legal Identifiers */}
                            <div className="ent-card p-5">
                                <div className="flex items-center gap-3 pb-3 mb-2 border-b border-slate-900/[0.06]">
                                    <span className="w-8 h-8 rounded-full bg-[#f1ebff] text-[#6d28d9] flex items-center justify-center shrink-0">
                                        <FileText className="w-4 h-4" aria-hidden="true" />
                                    </span>
                                    <div>
                                        <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Tax &amp; statutory identification</h2>
                                        <p className="text-[12px] text-[#64748b] mt-0.5">
                                            Official identification numbers displayed on proposals, quotations, invoices, and compliance documents.
                                        </p>
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 mt-4">
                                    <div className="ent-form-group">
                                        <label htmlFor="company-gstin" className="ent-label">
                                            {isIndia ? 'GSTIN / GST number' : 'Tax ID'}
                                        </label>
                                        <input
                                            id="company-gstin"
                                            type="text"
                                            value={company.gstin || ''}
                                            onChange={e => setCompany({ ...company, gstin: e.target.value.toUpperCase() })}
                                            className="ent-input font-mono font-medium uppercase"
                                            placeholder={isIndia ? 'e.g. 23ACMFA4913C1ZU' : 'e.g. Company tax identification number'}
                                            maxLength={isIndia ? 15 : undefined}
                                        />
                                        <span className="text-[11px] text-[#64748b] block">
                                            {isIndia ? '15-digit GST Identification Number' : 'Company tax identification number'}
                                        </span>
                                    </div>

                                    <div className="ent-form-group">
                                        <label htmlFor="company-pan" className="ent-label">PAN (Income Tax)</label>
                                        <input
                                            id="company-pan"
                                            type="text"
                                            value={company.pan || ''}
                                            onChange={e => setCompany({ ...company, pan: e.target.value.toUpperCase() })}
                                            className="ent-input font-mono font-medium uppercase"
                                            placeholder="e.g. ACMFA4913C"
                                            maxLength={10}
                                        />
                                        <span className="text-[11px] text-[#64748b] block">10-digit Income Tax PAN</span>
                                    </div>

                                    <div className="ent-form-group">
                                        <label htmlFor="company-tan" className="ent-label">TAN (Tax Deduction No)</label>
                                        <input
                                            id="company-tan"
                                            type="text"
                                            value={company.tan || ''}
                                            onChange={e => setCompany({ ...company, tan: e.target.value.toUpperCase() })}
                                            className="ent-input font-mono font-medium uppercase"
                                            placeholder="e.g. BPLA19893G"
                                            maxLength={10}
                                        />
                                        <span className="text-[11px] text-[#64748b] block">10-digit Tax Deduction Account Number</span>
                                    </div>

                                    <div className="ent-form-group">
                                        <label htmlFor="company-llpin" className="ent-label">LLPIN / CIN / Reg. no</label>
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
                                            className="ent-input font-mono font-medium uppercase"
                                            placeholder="e.g. ACT-4938"
                                        />
                                        <span className="text-[11px] text-[#64748b] block">LLP / Corporate Registration Number</span>
                                    </div>

                                    <div className="ent-form-group">
                                        <label htmlFor="company-website" className="ent-label flex items-center gap-1.5">
                                            <Globe size={12} aria-hidden="true" /> Official website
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
                                            className="ent-input"
                                            placeholder="e.g. https://www.applizor.com"
                                        />
                                        <span className="text-[11px] text-[#64748b] block">Company website URL</span>
                                    </div>

                                    <div className="ent-form-group">
                                        <label htmlFor="company-signatory-name" className="ent-label">Authorized signatory name</label>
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
                                            className="ent-input font-medium"
                                            placeholder="e.g. Arun Kumar Vishwakarma"
                                        />
                                        <span className="text-[11px] text-[#64748b] block">Name printed below digital signature</span>
                                    </div>

                                    <div className="ent-form-group sm:col-span-2 lg:col-span-3">
                                        <label htmlFor="company-signatory-designation" className="ent-label">Signatory designation / role</label>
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
                                            className="ent-input"
                                            placeholder="e.g. Founder & Managing Partner"
                                        />
                                        <span className="text-[11px] text-[#64748b] block">Official title (e.g., Director, Partner, CEO)</span>
                                    </div>
                                </div>
                            </div>

                            {/* MC-HYBRID: Fiscal & Tax Configuration */}
                            <FiscalTaxConfiguration
                                startMonth={company.fiscalYearStartMonth ?? 4}
                                startDay={company.fiscalYearStartDay ?? 1}
                                onFiscalStartChange={(month, day) => setCompany({ ...company, fiscalYearStartMonth: month, fiscalYearStartDay: day })}
                                taxRegistrations={company.taxRegistrations || {}}
                                onTaxRegistrationsChange={(next) => setCompany({ ...company, taxRegistrations: next })}
                                countryCode={selectedCountryCode}
                            />

                            {/* Section 2: Location */}
                            <div className="ent-card p-5">
                                <div className="flex items-center gap-3 pb-3 mb-5 border-b border-slate-900/[0.06]">
                                    <span className="w-8 h-8 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
                                        <MapPin className="w-4 h-4" aria-hidden="true" />
                                    </span>
                                    <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Headquarters location</h2>
                                </div>
                                <div className="space-y-4">
                                    <div className="ent-form-group">
                                        <label htmlFor="company-address" className="ent-label">Street address</label>
                                        <textarea
                                            id="company-address"
                                            rows={2}
                                            value={company.address || ''}
                                            onChange={e => setCompany({ ...company, address: e.target.value })}
                                            className="ent-textarea resize-none"
                                        />
                                    </div>
                                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                                        <div className="ent-form-group">
                                            <label htmlFor="company-city" className="ent-label">City / Metro</label>
                                            <input
                                                id="company-city"
                                                type="text"
                                                value={company.city || ''}
                                                onChange={e => setCompany({ ...company, city: e.target.value })}
                                                className="ent-input"
                                            />
                                        </div>
                                        <div className="ent-form-group">
                                            <label htmlFor="company-state" className="ent-label">State / Province</label>
                                            <input
                                                id="company-state"
                                                type="text"
                                                value={company.state || ''}
                                                onChange={e => setCompany({ ...company, state: e.target.value })}
                                                className="ent-input"
                                            />
                                        </div>
                                        <div className="ent-form-group">
                                            <label htmlFor="company-pincode" className="ent-label">Postal code</label>
                                            <input
                                                id="company-pincode"
                                                type="text"
                                                value={company.pincode || ''}
                                                onChange={e => setCompany({ ...company, pincode: e.target.value })}
                                                className="ent-input"
                                            />
                                        </div>
                                        <div className="ent-form-group">
                                            <span className="ent-label">Country</span>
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
                                                    className="ent-input"
                                                    placeholder="e.g. India"
                                                />
                                            )}
                                        </div>
                                        <div className="ent-form-group">
                                            <span className="ent-label">Base currency</span>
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
                                            <label htmlFor="company-timezone" className="ent-label">Timezone</label>
                                            <input
                                                id="company-timezone"
                                                type="text"
                                                value={company.timezone || ''}
                                                onChange={e => setCompany({ ...company, timezone: e.target.value })}
                                                aria-describedby="company-timezone-help"
                                                className="ent-input font-mono"
                                                placeholder="e.g. Asia/Kolkata"
                                            />
                                            <span id="company-timezone-help" className="text-[11px] text-[#64748b] block">IANA timezone (e.g. Asia/Kolkata)</span>
                                        </div>
                                        <div className="ent-form-group">
                                            <label htmlFor="company-locale" className="ent-label">Locale</label>
                                            <input
                                                id="company-locale"
                                                type="text"
                                                value={company.locale || ''}
                                                onChange={e => setCompany({ ...company, locale: e.target.value })}
                                                aria-describedby="company-locale-help"
                                                className="ent-input font-mono"
                                                placeholder="e.g. en-IN"
                                            />
                                            <span id="company-locale-help" className="text-[11px] text-[#64748b] block">Language-region code (e.g. en-IN)</span>
                                        </div>
                                        <div className="ent-form-group">
                                            <span className="ent-label">Weekly off days</span>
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
                                        <div className="rounded-xl ent-hero-tint border border-white p-4 flex flex-col md:flex-row md:items-center gap-4 shadow-[var(--shadow-sm)]">
                                            <div className="flex-1 min-w-0">
                                                <p className="text-[13px] font-semibold text-[#0f172a] mb-1.5">
                                                    Suggested defaults for {countries.find(c => c.code === suggestedCountryCode)?.name || suggestedCountryCode}
                                                </p>
                                                <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-[#334155]">
                                                    <span>Currency: <span className="font-mono font-semibold text-[#0f172a]">{suggestedDefaults.currency}</span></span>
                                                    <span>Timezone: <span className="font-mono font-semibold text-[#0f172a]">{suggestedDefaults.timezone}</span></span>
                                                    <span>Locale: <span className="font-mono font-semibold text-[#0f172a]">{suggestedDefaults.locale}</span></span>
                                                    {suggestedFiscal && (
                                                        <span>Fiscal year: <span className="font-mono font-semibold text-[#0f172a]">{describeFiscalStart(suggestedFiscal.month, suggestedFiscal.day)}</span></span>
                                                    )}
                                                </div>
                                                <p className="text-[11.5px] text-[#64748b] mt-1.5">
                                                    Nothing is overwritten automatically. Apply fills currency, timezone, and locale{suggestedFiscal ? ', plus the fiscal year start' : ''} on this form. Save configuration to persist.
                                                </p>
                                            </div>
                                            <div className="flex items-center gap-2 shrink-0">
                                                <button
                                                    type="button"
                                                    onClick={applySuggestedDefaults}
                                                    className="btn-primary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                                                >
                                                    <Check size={13} /> Apply
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => { setSuggestedDefaults(null); setSuggestedFiscal(null); }}
                                                    className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                                                >
                                                    <X size={13} /> Dismiss
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Attendance Geo-fence */}
                            <div className="ent-card p-5">
                                <div className="flex items-center gap-3 pb-3 mb-2 border-b border-slate-900/[0.06]">
                                    <span className="w-8 h-8 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
                                        <MapPin className="w-4 h-4" aria-hidden="true" />
                                    </span>
                                    <div>
                                        <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Attendance geo-fence</h2>
                                        <p className="text-[12px] text-[#64748b] mt-0.5">
                                            Restrict attendance check-in and check-out to a physical office radius. Leave coordinates empty to allow punching from anywhere.
                                        </p>
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 mt-4">
                                    <div className="ent-form-group">
                                        <label htmlFor="company-latitude" className="ent-label">Office latitude</label>
                                        <input
                                            id="company-latitude"
                                            type="number"
                                            min={-90}
                                            max={90}
                                            step="any"
                                            value={company.latitude ?? ''}
                                            onChange={e => setCompany({ ...company, latitude: e.target.value })}
                                            className="ent-input font-mono"
                                            placeholder="e.g. 12.971599"
                                            aria-describedby="company-geofence-help"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-longitude" className="ent-label">Office longitude</label>
                                        <input
                                            id="company-longitude"
                                            type="number"
                                            min={-180}
                                            max={180}
                                            step="any"
                                            value={company.longitude ?? ''}
                                            onChange={e => setCompany({ ...company, longitude: e.target.value })}
                                            className="ent-input font-mono"
                                            placeholder="e.g. 77.594566"
                                            aria-describedby="company-geofence-help"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-radius" className="ent-label">Allowed radius (metres)</label>
                                        <input
                                            id="company-radius"
                                            type="number"
                                            min={0}
                                            step={1}
                                            value={company.radius ?? ''}
                                            onChange={e => setCompany({ ...company, radius: e.target.value })}
                                            className="ent-input font-mono"
                                            placeholder="100"
                                            aria-describedby="company-geofence-help"
                                        />
                                    </div>
                                </div>
                                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                                    <button
                                        type="button"
                                        onClick={handleUseCurrentLocation}
                                        className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                                    >
                                        <Crosshair size={13} aria-hidden="true" /> Use current location
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setCompany({ ...company, latitude: '', longitude: '', radius: '' })}
                                        className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                                    >
                                        <X size={13} aria-hidden="true" /> Clear geo-fence
                                    </button>
                                    <span id="company-geofence-help" className="text-[11.5px] text-[#64748b]">
                                        Enforced on attendance check-in/out when coordinates are set; an empty radius defaults to 100 m.
                                    </span>
                                </div>
                            </div>

                            {/* Section 3: Bank Details */}
                            <div className="ent-card p-5">
                                <div className="flex items-center gap-3 pb-3 mb-2 border-b border-slate-900/[0.06]">
                                    <span className="w-8 h-8 rounded-full bg-[#eef2f6] text-[#111827] flex items-center justify-center shrink-0">
                                        <Building className="w-4 h-4" aria-hidden="true" />
                                    </span>
                                    <div>
                                        <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Bank account details</h2>
                                        <p className="text-[12px] text-[#64748b] mt-0.5">
                                            Displayed on invoices to facilitate client payments.
                                        </p>
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 mt-4">
                                    <div className="ent-form-group">
                                        <label htmlFor="company-bank-name" className="ent-label">Bank name</label>
                                        <input
                                            id="company-bank-name"
                                            type="text"
                                            value={company.bankName || ''}
                                            onChange={e => setCompany({ ...company, bankName: e.target.value })}
                                            className="ent-input"
                                            placeholder="e.g. HDFC Bank"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-bank-account-name" className="ent-label">Account holder name</label>
                                        <input
                                            id="company-bank-account-name"
                                            type="text"
                                            value={company.bankAccountName || ''}
                                            onChange={e => setCompany({ ...company, bankAccountName: e.target.value })}
                                            className="ent-input"
                                            placeholder="e.g. Applizor Softech LLP"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-bank-account-number" className="ent-label">Account number</label>
                                        <input
                                            id="company-bank-account-number"
                                            type="text"
                                            value={company.bankAccountNumber || ''}
                                            onChange={e => setCompany({ ...company, bankAccountNumber: e.target.value })}
                                            className="ent-input font-mono"
                                            placeholder="e.g. 502000..."
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-bank-ifsc" className="ent-label">IFSC / SWIFT code</label>
                                        <input
                                            id="company-bank-ifsc"
                                            type="text"
                                            value={company.bankIfscCode || ''}
                                            onChange={e => setCompany({ ...company, bankIfscCode: e.target.value })}
                                            className="ent-input font-mono uppercase"
                                            placeholder="e.g. HDFC0001234"
                                        />
                                    </div>
                                    <div className="ent-form-group sm:col-span-2">
                                        <label htmlFor="company-bank-branch" className="ent-label">Branch name &amp; address</label>
                                        <input
                                            id="company-bank-branch"
                                            type="text"
                                            value={company.bankBranch || ''}
                                            onChange={e => setCompany({ ...company, bankBranch: e.target.value })}
                                            className="ent-input"
                                            placeholder="e.g. Indiranagar, Bangalore"
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* Section 4: PDF Layout Settings */}
                            <div className="ent-card p-5">
                                <div className="flex items-center gap-3 pb-3 mb-2 border-b border-slate-900/[0.06]">
                                    <span className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                        <CreditCard className="w-4 h-4" aria-hidden="true" />
                                    </span>
                                    <div>
                                        <h2 className="text-[14.5px] font-semibold text-[#0f172a]">PDF layout configuration</h2>
                                        <p className="text-[12px] text-[#64748b] mt-0.5">
                                            Customize margins to align content with your uploaded letterhead and continuation sheets.
                                        </p>
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 mt-4">
                                    <div className="ent-form-group">
                                        <label htmlFor="company-pdf-margin-top" className="ent-label">1st page top margin (px)</label>
                                        <input
                                            id="company-pdf-margin-top"
                                            type="number"
                                            value={company.pdfMarginTop ?? 180}
                                            onChange={e => setCompany({ ...company, pdfMarginTop: e.target.value === '' ? 0 : parseInt(e.target.value, 10) || 0 })}
                                            className="ent-input font-mono text-[#1d4ed8]"
                                        />
                                        <span className="text-[11px] text-[#64748b] block">Space for letterhead header</span>
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-pdf-continuation-top" className="ent-label">Next pages top margin (px)</label>
                                        <input
                                            id="company-pdf-continuation-top"
                                            type="number"
                                            value={company.pdfContinuationTop ?? 80}
                                            onChange={e => setCompany({ ...company, pdfContinuationTop: e.target.value === '' ? 0 : parseInt(e.target.value, 10) || 0 })}
                                            className="ent-input font-mono text-[#1d4ed8]"
                                        />
                                        <span className="text-[11px] text-[#64748b] block">Space for continuation header</span>
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-pdf-margin-bottom" className="ent-label">Bottom margin (px)</label>
                                        <input
                                            id="company-pdf-margin-bottom"
                                            type="number"
                                            value={company.pdfMarginBottom ?? 80}
                                            onChange={e => setCompany({ ...company, pdfMarginBottom: e.target.value === '' ? 0 : parseInt(e.target.value, 10) || 0 })}
                                            className="ent-input font-mono text-[#1d4ed8]"
                                        />
                                        <span className="text-[11px] text-[#64748b] block">Space for footer</span>
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-pdf-margin-left" className="ent-label">Left margin (px)</label>
                                        <input
                                            id="company-pdf-margin-left"
                                            type="number"
                                            value={company.pdfMarginLeft ?? 40}
                                            onChange={e => setCompany({ ...company, pdfMarginLeft: e.target.value === '' ? 0 : parseInt(e.target.value, 10) || 0 })}
                                            className="ent-input font-mono"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label htmlFor="company-pdf-margin-right" className="ent-label">Right margin (px)</label>
                                        <input
                                            id="company-pdf-margin-right"
                                            type="number"
                                            value={company.pdfMarginRight ?? 40}
                                            onChange={e => setCompany({ ...company, pdfMarginRight: e.target.value === '' ? 0 : parseInt(e.target.value, 10) || 0 })}
                                            className="ent-input font-mono"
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
                <div className="animate-fade-in space-y-5">
                    <TaxConfiguration />
                </div>
            )}

            {activeTab === 'units' && (
                <div className="animate-fade-in space-y-5">
                    <UnitConfiguration />
                </div>
            )}

            {activeTab === 'accounting' && (
                <div className="animate-fade-in space-y-5">
                    <div className="ent-card p-5 max-w-3xl">
                        <div className="flex items-center gap-3 pb-3 mb-2 border-b border-slate-900/[0.06]">
                            <span className="w-8 h-8 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
                                <Lock className="w-4 h-4" aria-hidden="true" />
                            </span>
                            <div>
                                <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Ledger lock</h2>
                                <p className="text-[12px] text-[#64748b] mt-0.5">
                                    Journal entries dated on or before the lock date are rejected by the accounting engine. Clear the date and save to remove the lock.
                                </p>
                            </div>
                        </div>

                        <div className="ent-form-group max-w-xs mt-4">
                            <label htmlFor="company-accounting-lock-date" className="ent-label">Lock entries through</label>
                            <input
                                id="company-accounting-lock-date"
                                type="date"
                                value={company.accountingLockDate ? String(company.accountingLockDate).slice(0, 10) : ''}
                                onChange={e => setCompany({ ...company, accountingLockDate: e.target.value })}
                                className="ent-input font-mono"
                                aria-describedby="company-ledger-lock-help"
                            />
                            <span id="company-ledger-lock-help" className="text-[11px] text-[#64748b] block">
                                Applies to every accounting posting in this company.
                            </span>
                        </div>
                        <div className="mt-5 flex flex-wrap items-center gap-3">
                            {company.accountingLockDate ? (
                                <span className="ent-badge ent-badge-warning">
                                    <Lock size={11} aria-hidden="true" />
                                    Ledger locked through {formatDate(company.accountingLockDate)}
                                </span>
                            ) : (
                                <span className="ent-badge ent-badge-success">
                                    No ledger lock set
                                </span>
                            )}
                            {company.accountingLockDate ? (
                                <button
                                    type="button"
                                    onClick={() => setCompany({ ...company, accountingLockDate: '' })}
                                    className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                                >
                                    <X size={12} aria-hidden="true" /> Clear lock
                                </button>
                            ) : null}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
