'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import PageHeader from '@/components/ui/PageHeader';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useToast } from '@/hooks/useToast';
import api from '@/lib/api';
import { onboardingApi } from '@/lib/api/onboarding';
import { Building2, Check, FolderPlus, Loader2, Rocket, UserPlus } from 'lucide-react';

const STEPS = [
    { key: 'company', title: 'Company profile', hint: 'Name, contact and location', icon: Building2 },
    { key: 'project', title: 'First project', hint: 'Give your team something to work on', icon: FolderPlus },
    { key: 'team', title: 'Invite team member', hint: 'Bring a colleague into the workspace', icon: UserPlus },
] as const;

type StepKey = (typeof STEPS)[number]['key'];
type DoneMap = Record<StepKey, boolean>;

const INITIAL_DONE: DoneMap = { company: false, project: false, team: false };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Optional 3-step setup wizard. Every step reuses an existing endpoint:
 * company basics → PUT /company, first project → POST /projects,
 * team invite → POST /auth/invite. Skipping or finishing dismisses the
 * dashboard checklist and returns to the dashboard.
 */
export default function SetupPage() {
    const router = useRouter();
    const queryClient = useQueryClient();
    const toast = useToast();

    const [activeStep, setActiveStep] = useState(0);
    const [done, setDone] = useState<DoneMap>(INITIAL_DONE);
    const [companyForm, setCompanyForm] = useState({
        name: '',
        email: '',
        phone: '',
        city: '',
        state: '',
        address: '',
    });
    const [projectForm, setProjectForm] = useState({ name: '', description: '' });
    const [inviteForm, setInviteForm] = useState({ email: '', role: 'employee' });

    const [loadingCompany, setLoadingCompany] = useState(true);
    const [saving, setSaving] = useState(false);
    const [finishing, setFinishing] = useState(false);
    const [error, setError] = useState('');
    const [invalidField, setInvalidField] = useState<string | null>(null);

    useEffect(() => {
        let alive = true;
        api.get('/company')
            .then((res) => {
                const raw = res.data?.company || res.data || {};
                if (!alive) return;
                setCompanyForm({
                    name: raw.name || '',
                    email: raw.email || '',
                    phone: raw.phone || '',
                    city: raw.city || '',
                    state: raw.state || '',
                    address: raw.address || '',
                });
            })
            .catch(() => {
                // Prefill is best-effort; the form stays fully editable.
            })
            .finally(() => {
                if (alive) setLoadingCompany(false);
            });
        return () => {
            alive = false;
        };
    }, []);

    const clearFeedback = () => {
        setError('');
        setInvalidField(null);
    };

    const finish = async () => {
        if (finishing) return;
        setFinishing(true);
        try {
            await onboardingApi.dismiss();
        } catch {
            // Dismiss is best-effort: never trap the user inside the wizard.
        }
        queryClient.invalidateQueries({ queryKey: ['onboarding-checklist'] });
        router.push('/dashboard');
    };

    const completeStep = (key: StepKey) => {
        setDone((prev) => ({ ...prev, [key]: true }));
        clearFeedback();
        if (activeStep < STEPS.length - 1) {
            setActiveStep(activeStep + 1);
        } else {
            void finish();
        }
    };

    const skipStep = () => {
        clearFeedback();
        if (activeStep < STEPS.length - 1) {
            setActiveStep(activeStep + 1);
        } else {
            void finish();
        }
    };

    const goToStep = (index: number) => {
        setActiveStep(index);
        clearFeedback();
    };

    const saveCompany = async () => {
        const email = companyForm.email.trim();
        if (!companyForm.name.trim()) {
            setError('Company name is required.');
            setInvalidField('companyName');
            return;
        }
        if (email && !EMAIL_RE.test(email)) {
            setError('Enter a valid company email address.');
            setInvalidField('companyEmail');
            return;
        }
        setSaving(true);
        clearFeedback();
        try {
            await api.put('/company', {
                name: companyForm.name.trim(),
                email: email || undefined,
                phone: companyForm.phone.trim() || undefined,
                city: companyForm.city.trim() || undefined,
                state: companyForm.state.trim() || undefined,
                address: companyForm.address.trim() || undefined,
            });
            toast.success('Company profile updated');
            completeStep('company');
        } catch (err: any) {
            setError(err.response?.data?.error || 'Failed to save company profile.');
        } finally {
            setSaving(false);
        }
    };

    const saveProject = async () => {
        if (!projectForm.name.trim()) {
            setError('Project name is required.');
            setInvalidField('projectName');
            return;
        }
        setSaving(true);
        clearFeedback();
        try {
            await api.post('/projects', {
                name: projectForm.name.trim(),
                description: projectForm.description.trim() || undefined,
                status: 'planning',
            });
            toast.success('Project created');
            completeStep('project');
        } catch (err: any) {
            setError(err.response?.data?.error || 'Failed to create project.');
        } finally {
            setSaving(false);
        }
    };

    const finishTeamStep = async () => {
        const email = inviteForm.email.trim();
        if (!email) {
            // Finish without inviting: the step is optional by design.
            completeStep('team');
            return;
        }
        if (!EMAIL_RE.test(email)) {
            setError('Enter a valid email address.');
            setInvalidField('inviteEmail');
            return;
        }
        setSaving(true);
        clearFeedback();
        try {
            await api.post('/auth/invite', { email, role: inviteForm.role });
            toast.success('Invitation sent');
            completeStep('team');
        } catch (err: any) {
            setError(err.response?.data?.error || 'Failed to invite team member.');
        } finally {
            setSaving(false);
        }
    };

    const renderActions = (submitLabel: string) => (
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-4 mt-2 border-t border-slate-100">
            <button
                type="button"
                onClick={skipStep}
                className="ent-button-secondary px-4 py-2.5 rounded-md text-[10px] font-black uppercase tracking-widest"
            >
                {activeStep === STEPS.length - 1 ? 'Skip' : 'Skip this step'}
            </button>
            <button
                type="submit"
                disabled={saving}
                className="btn-primary px-5 py-2.5 rounded-md text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-2 disabled:opacity-50"
            >
                {saving && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                {submitLabel}
            </button>
        </div>
    );

    return (
        <div className="max-w-5xl mx-auto pb-20 space-y-6">
            <PageHeader
                title="Setup Guide"
                subtitle="Optional · three quick steps"
                icon={Rocket}
                actions={
                    <button
                        type="button"
                        onClick={() => void finish()}
                        disabled={finishing}
                        className="ent-button-secondary px-4 py-2.5 rounded-md text-[10px] font-black uppercase tracking-widest flex items-center gap-2 disabled:opacity-50"
                    >
                        {finishing && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                        Skip setup
                    </button>
                }
            />

            <ol className="grid grid-cols-1 sm:grid-cols-3 gap-3" aria-label="Setup steps">
                {STEPS.map((step, index) => {
                    const Icon = step.icon;
                    const isDone = done[step.key];
                    const isActive = index === activeStep;
                    return (
                        <li key={step.key}>
                            <button
                                type="button"
                                onClick={() => goToStep(index)}
                                aria-current={isActive ? 'step' : undefined}
                                className={`w-full h-full text-left ent-card p-4 flex items-start gap-3 transition-shadow ${
                                    isActive ? 'ring-1 ring-primary-300' : ''
                                }`}
                            >
                                <span
                                    className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 border ${
                                        isDone
                                            ? 'bg-emerald-50 border-emerald-200 text-emerald-600'
                                            : isActive
                                                ? 'bg-primary-50 border-primary-200 text-primary-700'
                                                : 'bg-slate-50 border-slate-200 text-slate-400'
                                    }`}
                                    aria-hidden="true"
                                >
                                    {isDone ? <Check size={15} /> : <Icon size={15} />}
                                </span>
                                <span className="min-w-0">
                                    <span
                                        className={`block text-[9px] font-black uppercase tracking-widest ${
                                            isActive ? 'text-primary-700' : 'text-slate-400'
                                        }`}
                                    >
                                        Step {index + 1}
                                    </span>
                                    <span className="block text-xs font-bold text-slate-900 mt-0.5">{step.title}</span>
                                    <span className="block text-[10px] text-slate-500 mt-0.5">{step.hint}</span>
                                    {isDone && <span className="sr-only">Completed</span>}
                                </span>
                            </button>
                        </li>
                    );
                })}
            </ol>

            <section className="ent-card p-6" aria-labelledby="setup-step-title">
                <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3 mb-5">
                    <div className="min-w-0">
                        <h2
                            id="setup-step-title"
                            className="text-sm font-black text-slate-900 uppercase tracking-widest"
                        >
                            Step {activeStep + 1}: {STEPS[activeStep].title}
                        </h2>
                        <p className="text-[11px] text-slate-500 font-medium mt-0.5">{STEPS[activeStep].hint}</p>
                    </div>
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 shrink-0">
                        {activeStep + 1} / {STEPS.length}
                    </span>
                </div>

                {error && (
                    <div
                        id="setup-error"
                        role="alert"
                        className="mb-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                    >
                        {error}
                    </div>
                )}

                {activeStep === 0 && (
                    loadingCompany ? (
                        <div className="py-10 flex justify-center">
                            <LoadingSpinner />
                        </div>
                    ) : (
                        <form
                            onSubmit={(e) => {
                                e.preventDefault();
                                void saveCompany();
                            }}
                            className="space-y-4"
                            noValidate
                        >
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div className="ent-form-group sm:col-span-2">
                                    <label htmlFor="setup-company-name" className="ent-label">
                                        Company name <span className="text-rose-500" aria-hidden="true">*</span>
                                    </label>
                                    <input
                                        id="setup-company-name"
                                        type="text"
                                        className="ent-input w-full"
                                        value={companyForm.name}
                                        onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })}
                                        required
                                        aria-invalid={invalidField === 'companyName' || undefined}
                                        aria-describedby={invalidField === 'companyName' ? 'setup-error' : undefined}
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label htmlFor="setup-company-email" className="ent-label">Contact email</label>
                                    <input
                                        id="setup-company-email"
                                        type="email"
                                        className="ent-input w-full"
                                        value={companyForm.email}
                                        onChange={(e) => setCompanyForm({ ...companyForm, email: e.target.value })}
                                        aria-invalid={invalidField === 'companyEmail' || undefined}
                                        aria-describedby={invalidField === 'companyEmail' ? 'setup-error' : undefined}
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label htmlFor="setup-company-phone" className="ent-label">Contact phone</label>
                                    <input
                                        id="setup-company-phone"
                                        type="tel"
                                        className="ent-input w-full"
                                        value={companyForm.phone}
                                        onChange={(e) => setCompanyForm({ ...companyForm, phone: e.target.value })}
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label htmlFor="setup-company-city" className="ent-label">City</label>
                                    <input
                                        id="setup-company-city"
                                        type="text"
                                        className="ent-input w-full"
                                        value={companyForm.city}
                                        onChange={(e) => setCompanyForm({ ...companyForm, city: e.target.value })}
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label htmlFor="setup-company-state" className="ent-label">State / Province</label>
                                    <input
                                        id="setup-company-state"
                                        type="text"
                                        className="ent-input w-full"
                                        value={companyForm.state}
                                        onChange={(e) => setCompanyForm({ ...companyForm, state: e.target.value })}
                                    />
                                </div>
                                <div className="ent-form-group sm:col-span-2">
                                    <label htmlFor="setup-company-address" className="ent-label">Street address</label>
                                    <textarea
                                        id="setup-company-address"
                                        rows={2}
                                        className="ent-input w-full resize-none"
                                        value={companyForm.address}
                                        onChange={(e) => setCompanyForm({ ...companyForm, address: e.target.value })}
                                    />
                                </div>
                            </div>
                            <p className="text-[10px] text-slate-400 font-medium">
                                Used on invoices, quotations and HR documents.
                            </p>
                            {renderActions('Save & continue')}
                        </form>
                    )
                )}

                {activeStep === 1 && (
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            void saveProject();
                        }}
                        className="space-y-4"
                        noValidate
                    >
                        <div className="ent-form-group">
                            <label htmlFor="setup-project-name" className="ent-label">
                                Project name <span className="text-rose-500" aria-hidden="true">*</span>
                            </label>
                            <input
                                id="setup-project-name"
                                type="text"
                                className="ent-input w-full"
                                placeholder="e.g. Website redesign"
                                value={projectForm.name}
                                onChange={(e) => setProjectForm({ ...projectForm, name: e.target.value })}
                                required
                                aria-invalid={invalidField === 'projectName' || undefined}
                                aria-describedby={invalidField === 'projectName' ? 'setup-error' : undefined}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label htmlFor="setup-project-description" className="ent-label">Description</label>
                            <textarea
                                id="setup-project-description"
                                rows={3}
                                className="ent-input w-full resize-none"
                                placeholder="What is this project about?"
                                value={projectForm.description}
                                onChange={(e) => setProjectForm({ ...projectForm, description: e.target.value })}
                            />
                        </div>
                        {renderActions('Create project & continue')}
                    </form>
                )}

                {activeStep === 2 && (
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            void finishTeamStep();
                        }}
                        className="space-y-4"
                        noValidate
                    >
                        <div className="ent-form-group">
                            <label htmlFor="setup-invite-email" className="ent-label">Email address</label>
                            <input
                                id="setup-invite-email"
                                type="email"
                                className="ent-input w-full"
                                placeholder="colleague@company.com"
                                value={inviteForm.email}
                                onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                                aria-invalid={invalidField === 'inviteEmail' || undefined}
                                aria-describedby={invalidField === 'inviteEmail' ? 'setup-error' : undefined}
                            />
                            <p className="text-[10px] text-slate-400 mt-1">
                                They will receive an invite to join your company.
                            </p>
                        </div>
                        <div className="ent-form-group">
                            <label htmlFor="setup-invite-role" className="ent-label">Role</label>
                            <select
                                id="setup-invite-role"
                                className="ent-input w-full"
                                value={inviteForm.role}
                                onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })}
                            >
                                <option value="admin">Admin</option>
                                <option value="manager">Manager</option>
                                <option value="employee">Employee</option>
                            </select>
                        </div>
                        {renderActions('Finish')}
                    </form>
                )}
            </section>
        </div>
    );
}
