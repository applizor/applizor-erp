'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { departmentsApi, positionsApi, employeesApi, Department, Position } from '@/lib/api/hrms';
import api from '@/lib/api';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';
import { UserPlus, ArrowLeft, ChevronRight, Shield, Globe, CreditCard, Activity, Briefcase, ShieldCheck } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { KeyValueEditor, KeyValueRow, keyValueRowsToRecord } from '@/components/ui/KeyValueEditor';
import { getCountryCode, getSuggestedEmployeeStatutoryKeys } from '@/lib/country';

export default function NewEmployeePage() {
    const router = useRouter();
    const { can, user } = usePermission();

    const [departments, setDepartments] = useState<Department[]>([]);
    const [positions, setPositions] = useState<Position[]>([]);
    const [roles, setRoles] = useState<any[]>([]);
    const [countries, setCountries] = useState<Array<{ id: string; code: string; name: string }>>([]);
    const [companyCountryCode, setCompanyCountryCode] = useState('IN');
    const [statutoryRows, setStatutoryRows] = useState<KeyValueRow[]>([]);
    const [loading, setLoading] = useState(false);
    const [activeTab, setActiveTab] = useState('basic');
    const [error, setError] = useState<string | null>(null);

    const [formData, setFormData] = useState({
        firstName: '',
        lastName: '',
        email: '',
        phone: '',
        employeeId: '',
        dateOfJoining: '',
        departmentId: '',
        positionId: '',
        status: 'active',
        createAccount: false,
        password: '',
        roleId: '',
        gender: '',
        dateOfBirth: '',
        bloodGroup: '',
        maritalStatus: '',
        currentAddress: '',
        permanentAddress: '',
        bankName: '',
        accountNumber: '',
        ifscCode: '',
        panNumber: '',
        aadhaarNumber: '',
        employmentType: '',
        hourlyRate: '',
        slackMemberId: '',
        skills: '',
        probationEndDate: '',
        noticePeriodStartDate: '',
        noticePeriodEndDate: '',
        exitDate: '',
        nationality: '',
        residencyStatus: '',
        residencyStartDate: ''
    });

    useEffect(() => {
        loadMetadata();
        fetchRoles();
        loadCountryContext();
    }, []);

    const loadCountryContext = async () => {
        try {
            const [companyRes, countriesRes] = await Promise.all([
                api.get('/company'),
                api.get('/platform/countries'),
            ]);
            const countryList = (countriesRes.data || []) as Array<{ id: string; code: string; name: string }>;
            setCountries(countryList);
            setCompanyCountryCode(getCountryCode(companyRes.data?.company, countryList));
        } catch (error) {
            console.error('Failed to load country context:', error);
        }
    };

    useEffect(() => {
        loadPositions();
    }, [formData.departmentId]);

    const loadMetadata = async () => {
        try {
            const depts = await departmentsApi.getAll();
            setDepartments(depts);
        } catch (error) {
            console.error('Failed to load departments:', error);
        }
    };

    const fetchRoles = async () => {
        try {
            const res = await api.get('/roles');
            setRoles(res.data);
        } catch (error) {
            console.error('Failed to load roles:', error);
        }
    };

    const loadPositions = async () => {
        if (!formData.departmentId) {
            setPositions([]);
            return;
        }
        try {
            const pos = await positionsApi.getAll(formData.departmentId);
            setPositions(pos);
        } catch (error) {
            console.error('Failed to load positions:', error);
        }
    };

    const handleSubmit = async (e?: React.FormEvent) => {
        if (e) e.preventDefault();
        setError(null);
        try {
            setLoading(true);
            const statutoryIdentifiers = keyValueRowsToRecord(statutoryRows);
            const payload = {
                ...formData,
                departmentId: formData.departmentId || undefined,
                positionId: formData.positionId || undefined,
                dateOfBirth: formData.dateOfBirth || undefined,
                gender: formData.gender || undefined,
                bloodGroup: formData.bloodGroup || undefined,
                maritalStatus: formData.maritalStatus || undefined,
                password: formData.createAccount ? formData.password : undefined,
                roleId: formData.createAccount ? formData.roleId : undefined,
                employmentType: formData.employmentType || undefined,
                hourlyRate: formData.hourlyRate ? parseFloat(formData.hourlyRate) : undefined,
                slackMemberId: formData.slackMemberId || undefined,
                probationEndDate: formData.probationEndDate || undefined,
                noticePeriodStartDate: formData.noticePeriodStartDate || undefined,
                noticePeriodEndDate: formData.noticePeriodEndDate || undefined,
                exitDate: formData.exitDate || undefined,
                skills: formData.skills ? formData.skills.split(',').map(s => s.trim()) : undefined,
                nationality: formData.nationality || undefined,
                residencyStatus: formData.residencyStatus || undefined,
                residencyStartDate: formData.residencyStartDate || undefined,
                statutoryIdentifiers: Object.keys(statutoryIdentifiers).length > 0 ? statutoryIdentifiers : undefined,
            };

            await employeesApi.create(payload);
            router.push('/hrms/employees');
        } catch (error: any) {
            console.error('Create error:', error);
            setError(error.response?.data?.error || error.message || 'Failed to create employee');
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } finally {
            setLoading(false);
        }
    };

    const tabs = [
        { id: 'basic', label: 'Core identity', icon: <UserPlus size={13.5} /> },
        { id: 'personal', label: 'Personal', icon: <Activity size={13.5} /> },
        { id: 'address', label: 'Address', icon: <Globe size={13.5} /> },
        { id: 'bank', label: 'Bank & statutory', icon: <CreditCard size={13.5} /> },
        { id: 'other', label: 'Employment & skills', icon: <Briefcase size={13.5} /> }
    ];

    const renderTabContent = () => {
        switch (activeTab) {
            case 'basic':
                return (
                    <div className="space-y-6">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                            <div className="ent-form-group">
                                <label className="ent-label">First name <span className="text-[#e11d48]">*</span></label>
                                <input type="text" required value={formData.firstName} onChange={(e) => setFormData({ ...formData, firstName: e.target.value })} className="ent-input h-10" placeholder="First name" />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Last name <span className="text-[#e11d48]">*</span></label>
                                <input type="text" required value={formData.lastName} onChange={(e) => setFormData({ ...formData, lastName: e.target.value })} className="ent-input h-10" placeholder="Last name" />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Work email <span className="text-[#e11d48]">*</span></label>
                                <input type="email" required value={formData.email} onChange={(e) => setFormData({ ...formData, email: e.target.value })} className="ent-input h-10" placeholder="name@company.com" />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Phone number</label>
                                <input type="tel" value={formData.phone} onChange={(e) => setFormData({ ...formData, phone: e.target.value })} className="ent-input h-10" placeholder="+1 555 010 0000" />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Joining date <span className="text-[#e11d48]">*</span></label>
                                <input type="date" required value={formData.dateOfJoining} onChange={(e) => setFormData({ ...formData, dateOfJoining: e.target.value })} className="ent-input h-10" />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Department</label>
                                <CustomSelect
                                    value={formData.departmentId}
                                    onChange={(val) => setFormData({ ...formData, departmentId: val })}
                                    options={[
                                        { label: 'Select department', value: '' },
                                        ...departments.map(dept => ({ label: dept.name, value: dept.id }))
                                    ]}
                                    placeholder="Select department"
                                    className="w-full"
                                />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Job role</label>
                                <CustomSelect
                                    value={formData.positionId}
                                    onChange={(val) => setFormData({ ...formData, positionId: val })}
                                    options={[
                                        { label: 'Select role', value: '' },
                                        ...positions.map(pos => ({ label: pos.title, value: pos.id }))
                                    ]}
                                    placeholder="Select role"
                                    disabled={!formData.departmentId}
                                    className="w-full"
                                />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Status</label>
                                <CustomSelect
                                    value={formData.status}
                                    onChange={(val) => setFormData({ ...formData, status: val })}
                                    options={[
                                        { label: 'Active', value: 'active' },
                                        { label: 'Inactive', value: 'inactive' },
                                        { label: 'On leave', value: 'on-leave' },
                                        { label: 'Terminated', value: 'terminated' }
                                    ]}
                                    className="w-full"
                                />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Exit date</label>
                                <input type="date" value={formData.exitDate} onChange={(e) => setFormData({ ...formData, exitDate: e.target.value })} className="ent-input h-10" />
                            </div>
                        </div>

                        <div className="pt-5 border-t border-slate-900/[0.06] space-y-4">
                            <div className="flex items-center gap-3.5">
                                <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors ${formData.createAccount ? 'bg-[#111827] text-white' : 'bg-white text-[#64748b] border border-slate-900/[0.08]'}`}>
                                    <Shield size={18} />
                                </div>
                                <div className="flex-1">
                                    <div className="flex items-center justify-between gap-3">
                                        <h4 className="text-[14px] font-semibold text-[#0f172a]">Portal access</h4>
                                        <label className="relative inline-flex items-center cursor-pointer">
                                            <input
                                                type="checkbox"
                                                checked={formData.createAccount}
                                                onChange={(e) => setFormData({ ...formData, createAccount: e.target.checked })}
                                                className="sr-only peer"
                                            />
                                            <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-[#111827]" />
                                        </label>
                                    </div>
                                    <p className="text-[12px] text-[#64748b] mt-0.5">Enable login access for this employee</p>
                                </div>
                            </div>

                            {formData.createAccount && (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-fade-in">
                                    <div className="ent-form-group">
                                        <label className="ent-label">Password <span className="text-[#e11d48]">*</span></label>
                                        <input
                                            type="text"
                                            required={formData.createAccount}
                                            value={formData.password}
                                            onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                                            className="ent-input h-10"
                                            placeholder="Initial password"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label className="ent-label">Role <span className="text-[#e11d48]">*</span></label>
                                        <CustomSelect
                                            value={formData.roleId}
                                            onChange={(val) => setFormData({ ...formData, roleId: val })}
                                            options={[
                                                { label: 'Select role', value: '' },
                                                ...roles.map(role => ({ label: role.name, value: role.id }))
                                            ]}
                                            placeholder="Select role"
                                            className="w-full"
                                        />
                                    </div>
                                    <div className="md:col-span-2 px-3.5 py-2.5 bg-[#e8f2ff] rounded-xl text-[#1d4ed8] flex items-center gap-2 text-[12px] font-medium">
                                        <span className="w-1.5 h-1.5 rounded-full bg-[#2563eb]" />
                                        Login email: <span className="underline">{formData.email || 'Enter work email above'}</span>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                );
            case 'personal':
                return (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div className="ent-form-group">
                            <label className="ent-label">Date of birth</label>
                            <input type="date" value={formData.dateOfBirth} onChange={(e) => setFormData({ ...formData, dateOfBirth: e.target.value })} className="ent-input h-10" />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Gender</label>
                            <CustomSelect
                                value={formData.gender}
                                onChange={(val) => setFormData({ ...formData, gender: val })}
                                options={[
                                    { label: 'Select gender', value: '' },
                                    { label: 'Male', value: 'Male' },
                                    { label: 'Female', value: 'Female' },
                                    { label: 'Other', value: 'Other' }
                                ]}
                                placeholder="Select gender"
                                className="w-full"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Blood group</label>
                            <input type="text" value={formData.bloodGroup} onChange={(e) => setFormData({ ...formData, bloodGroup: e.target.value })} className="ent-input h-10" placeholder="e.g. O+" />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Marital status</label>
                            <CustomSelect
                                value={formData.maritalStatus}
                                onChange={(val) => setFormData({ ...formData, maritalStatus: val })}
                                options={[
                                    { label: 'Select status', value: '' },
                                    { label: 'Single', value: 'Single' },
                                    { label: 'Married', value: 'Married' },
                                    { label: 'Divorced', value: 'Divorced' }
                                ]}
                                placeholder="Select status"
                                className="w-full"
                            />
                        </div>
                    </div>
                );
            case 'address':
                return (
                    <div className="space-y-5">
                        <div className="ent-form-group">
                            <label className="ent-label">Current address</label>
                            <textarea rows={3} value={formData.currentAddress} onChange={(e) => setFormData({ ...formData, currentAddress: e.target.value })} className="ent-textarea resize-none" placeholder="Street, apartment, city, state, postal code" />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Permanent address</label>
                            <textarea rows={3} value={formData.permanentAddress} onChange={(e) => setFormData({ ...formData, permanentAddress: e.target.value })} className="ent-textarea resize-none" placeholder="Street, apartment, city, state, postal code" />
                        </div>
                    </div>
                );
            case 'bank':
                return (
                    <div className="space-y-7">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                            <div className="ent-form-group">
                                <label className="ent-label">Bank name</label>
                                <input type="text" value={formData.bankName} onChange={(e) => setFormData({ ...formData, bankName: e.target.value })} className="ent-input h-10" placeholder="Bank name" />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Account number</label>
                                <input type="text" value={formData.accountNumber} onChange={(e) => setFormData({ ...formData, accountNumber: e.target.value })} className="ent-input h-10" placeholder="Account number" />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">IFSC / routing code</label>
                                <input type="text" value={formData.ifscCode} onChange={(e) => setFormData({ ...formData, ifscCode: e.target.value })} className="ent-input h-10 font-mono" placeholder="Code" />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">PAN number</label>
                                <input type="text" value={formData.panNumber} onChange={(e) => setFormData({ ...formData, panNumber: e.target.value })} className="ent-input h-10 font-mono" placeholder="ABCDE1234F" />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Aadhaar number</label>
                                <input type="text" value={formData.aadhaarNumber} onChange={(e) => setFormData({ ...formData, aadhaarNumber: e.target.value })} className="ent-input h-10 font-mono" placeholder="XXXX-XXXX-XXXX" />
                            </div>
                        </div>

                        <div className="border-t border-slate-900/[0.06] pt-6 space-y-5">
                            <div>
                                <h4 className="text-[14px] font-semibold text-[#0f172a] flex items-center gap-2">
                                    <ShieldCheck size={16} className="text-[#111827]" />
                                    Statutory &amp; residency
                                </h4>
                                <p className="text-[12px] text-[#64748b] mt-0.5">
                                    Payroll eligibility context and country statutory identifiers.
                                </p>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                <div className="ent-form-group">
                                    <label className="ent-label">Nationality</label>
                                    <CustomSelect
                                        value={formData.nationality}
                                        onChange={(val) => setFormData({ ...formData, nationality: val })}
                                        options={countries.map(c => ({ label: `${c.name} (${c.code})`, value: c.code }))}
                                        placeholder="Select nationality"
                                        ariaLabel="Nationality"
                                        className="w-full"
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Residency status</label>
                                    <CustomSelect
                                        value={formData.residencyStatus}
                                        onChange={(val) => setFormData({ ...formData, residencyStatus: val })}
                                        options={[
                                            { label: 'Citizen', value: 'citizen' },
                                            { label: 'Permanent resident', value: 'pr' },
                                            { label: 'Temporary resident', value: 'temporary' },
                                            { label: 'Foreign national', value: 'foreign' }
                                        ]}
                                        placeholder="Select residency status"
                                        ariaLabel="Residency status"
                                        className="w-full"
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label" htmlFor="residency-start-date">Residency start date</label>
                                    <input id="residency-start-date" type="date" value={formData.residencyStartDate} onChange={(e) => setFormData({ ...formData, residencyStartDate: e.target.value })} className="ent-input h-10" />
                                    <p className="text-[11px] text-[#64748b]">Used by payroll residency rules</p>
                                </div>
                            </div>

                            <KeyValueEditor
                                label="Statutory identifier"
                                rows={statutoryRows}
                                onChange={setStatutoryRows}
                                suggestedKeys={getSuggestedEmployeeStatutoryKeys(companyCountryCode)}
                                keyPlaceholder="e.g. uan"
                                valuePlaceholder="Identifier value"
                                addLabel="Add identifier"
                                emptyText="No statutory identifiers configured yet."
                                helperText={`Suggested for ${companyCountryCode}`}
                            />
                        </div>
                    </div>
                );
            case 'other':
                return (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div className="ent-form-group">
                            <label className="ent-label">Employment type</label>
                            <CustomSelect
                                value={formData.employmentType}
                                onChange={(val) => setFormData({ ...formData, employmentType: val })}
                                options={[
                                    { label: 'Select type', value: '' },
                                    { label: 'Full time', value: 'Full Time' },
                                    { label: 'Part time', value: 'Part Time' },
                                    { label: 'Contract', value: 'Contract' },
                                    { label: 'Internship', value: 'Internship' },
                                    { label: 'Trainee', value: 'Trainee' }
                                ]}
                                placeholder="Select type"
                                className="w-full"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Hourly rate</label>
                            <input type="number" value={formData.hourlyRate} onChange={(e) => setFormData({ ...formData, hourlyRate: e.target.value })} className="ent-input h-10" placeholder="0.00" />
                        </div>
                        <div className="ent-form-group md:col-span-2">
                            <label className="ent-label">Skills</label>
                            <input type="text" value={formData.skills} onChange={(e) => setFormData({ ...formData, skills: e.target.value })} className="ent-input h-10" placeholder="React, Node.js, Kubernetes…" />
                            <p className="text-[11px] text-[#64748b]">Comma-separated skills</p>
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Slack member ID</label>
                            <input type="text" value={formData.slackMemberId} onChange={(e) => setFormData({ ...formData, slackMemberId: e.target.value })} className="ent-input h-10 font-mono" placeholder="@UXXXXXXXX" />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Probation end date</label>
                            <input type="date" value={formData.probationEndDate} onChange={(e) => setFormData({ ...formData, probationEndDate: e.target.value })} className="ent-input h-10" />
                        </div>
                    </div>
                );
        }
    };

    if (user && !can('Employee', 'create')) {
        return <AccessDenied />;
    }

    return (
        <div className="space-y-5 max-w-5xl mx-auto animate-fade-in pb-8">
            <div className="ent-page-header-container">
                <div className="flex items-center gap-3.5">
                    <Link
                        href="/hrms/employees"
                        className="w-9 h-9 rounded-lg bg-white/90 border border-white shadow-[var(--shadow-pill)] flex items-center justify-center text-[#475569] hover:text-[#0f172a] transition-colors shrink-0"
                        aria-label="Back to employees"
                    >
                        <ArrowLeft size={16} />
                    </Link>
                    <div>
                        <h1 className="ent-page-title">Add employee</h1>
                        <p className="ent-page-subtitle">Create a new employee profile in the directory</p>
                    </div>
                </div>

                <span className="ent-badge ent-badge-success">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#16a34a]" aria-hidden="true" />
                    Directory sync ready
                </span>
            </div>

            {error && (
                <div className="rounded-xl bg-[#fdecec] px-4 py-3.5 flex items-center gap-3 text-[#be123c]">
                    <div className="w-8 h-8 rounded-full bg-white/80 flex items-center justify-center shrink-0">
                        <Activity size={16} />
                    </div>
                    <div>
                        <h4 className="text-[13px] font-semibold leading-none">Validation error</h4>
                        <p className="text-[12px] mt-1">{error}</p>
                    </div>
                </div>
            )}

            <div className="ent-card overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-900/[0.06] overflow-x-auto no-scrollbar">
                    <nav className="ent-seg-tabs" role="tablist" aria-label="Employee form sections">
                        {tabs.map((tab) => (
                            <button
                                key={tab.id}
                                type="button"
                                role="tab"
                                aria-selected={activeTab === tab.id}
                                data-active={activeTab === tab.id ? 'true' : 'false'}
                                onClick={() => setActiveTab(tab.id)}
                                className="ent-seg-tab inline-flex items-center gap-1.5"
                            >
                                {tab.icon}
                                {tab.label}
                            </button>
                        ))}
                    </nav>
                </div>

                <form onSubmit={handleSubmit} className="p-6 md:p-8">
                    {renderTabContent()}

                    <div className="flex justify-between items-center pt-6 border-t border-slate-900/[0.06] mt-8">
                        <Link href="/hrms/employees" className="btn-secondary">
                            Cancel
                        </Link>

                        <div className="flex items-center gap-2.5">
                            {activeTab !== 'other' ? (
                                <button
                                    type="button"
                                    onClick={() => {
                                        const currIdx = tabs.findIndex(t => t.id === activeTab);
                                        if (currIdx < tabs.length - 1) setActiveTab(tabs[currIdx + 1].id);
                                    }}
                                    className="btn-primary gap-1.5"
                                >
                                    Next step <ChevronRight size={14} />
                                </button>
                            ) : (
                                <button
                                    type="submit"
                                    disabled={loading}
                                    className="btn-primary px-6"
                                >
                                    {loading ? 'Saving…' : 'Create employee'}
                                </button>
                            )}
                        </div>
                    </div>
                </form>
            </div>
        </div>
    );
}
