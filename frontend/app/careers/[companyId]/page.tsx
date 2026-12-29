'use client';

import { useCallback, useEffect, useState } from 'react';
import { Briefcase, MapPin, ArrowRight, User, Mail, Phone, FileText, CheckCircle2 } from 'lucide-react';
import { getBaseUrl, resolveUrl } from '@/lib/utils/url';
import axios from 'axios';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { useToast } from '@/hooks/useToast';

interface Job {
    id: string;
    title: string;
    department: string;
    description: string;
    requirements: string;
    createdAt: string;
}

interface CaptchaChallenge {
    question: string;
    token: string;
}

export default function CareerPage({ params }: { params: { companyId: string } }) {
    const [data, setData] = useState<{ company: string, logo?: string, jobs: Job[] } | null>(null);
    const [loading, setLoading] = useState(true);
    const [selectedJob, setSelectedJob] = useState<Job | null>(null);
    const [isApplying, setIsApplying] = useState(false);
    const [formSubmitting, setFormSubmitting] = useState(false);
    const [submitted, setSubmitted] = useState(false);
    const [captcha, setCaptcha] = useState<CaptchaChallenge | null>(null);
    const [captchaLoading, setCaptchaLoading] = useState(false);
    const [captchaFetchError, setCaptchaFetchError] = useState<string | null>(null);
    const [captchaSubmitError, setCaptchaSubmitError] = useState<string | null>(null);

    const toast = useToast();

    useEffect(() => {
        const loadJobs = async () => {
            try {
                const res = await axios.get(`${getBaseUrl()}/api/recruitment/public/jobs/${params.companyId}`);
                setData(res.data);
            } catch (error) {
                console.error('Failed to load careers:', error);
            } finally {
                setLoading(false);
            }
        };
        loadJobs();
    }, [params.companyId]);

    const loadCaptcha = useCallback(async () => {
        setCaptchaLoading(true);
        setCaptchaFetchError(null);
        setCaptcha(null);
        try {
            const res = await axios.get<CaptchaChallenge>(`${getBaseUrl()}/api/recruitment/public/captcha`);
            setCaptcha(res.data);
        } catch (error) {
            console.error('Failed to load captcha:', error);
            setCaptchaFetchError('Could not load the verification challenge.');
        } finally {
            setCaptchaLoading(false);
        }
    }, []);

    // Challenge form khulte hi fetch karo (backend hard-requires).
    useEffect(() => {
        if (isApplying && !submitted) {
            loadCaptcha();
        }
    }, [isApplying, submitted, loadCaptcha]);

    const handleApply = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const formData = new FormData(e.currentTarget);
        if (!captcha) {
            setCaptchaSubmitError('Verification challenge is not ready. Please retry it.');
            return;
        }
        setFormSubmitting(true);
        setCaptchaSubmitError(null);

        try {
            await axios.post(`${getBaseUrl()}/api/recruitment/public/candidates`, {
                companyId: params.companyId,
                jobOpeningId: selectedJob?.id,
                firstName: formData.get('firstName'),
                lastName: formData.get('lastName'),
                email: formData.get('email'),
                phone: formData.get('phone'),
                notes: formData.get('notes'),
                status: 'applied',
                // Honeypot: real users ise khali chhodte hain.
                website: formData.get('website') ?? '',
                // Backend contract: signed challenge token + numeric answer.
                captchaChallenge: captcha.token,
                captchaAnswer: Number(formData.get('captchaAnswer')),
            });

            setSubmitted(true);
            toast.success('Application submitted successfully!');
        } catch (error: any) {
            const message = error.response?.data?.error || 'Failed to submit application';
            toast.error(message);
            if (error.response?.status === 400) {
                if (/captcha/i.test(message)) {
                    setCaptchaSubmitError('Verification failed. Solve the new challenge below.');
                }
                loadCaptcha();
            }
        } finally {
            setFormSubmitting(false);
        }
    };

    if (loading) return (
        <div className="min-h-screen flex items-center justify-center">
            <div className="animate-spin rounded-full h-8 w-8 border-2 border-slate-200 border-t-[#111827]" />
        </div>
    );

    if (!data) return (
        <div className="min-h-screen flex items-center justify-center px-4">
            <Card className="max-w-md w-full p-8 text-center">
                <h1 className="text-[18px] font-semibold text-[#0f172a]">Company not found</h1>
                <p className="mt-2 text-[13px] text-[#64748b]">
                    This career portal is currently unavailable.
                </p>
            </Card>
        </div>
    );

    return (
        <div className="min-h-screen pb-16">
            {/* Nav / Brand Header */}
            <nav className="bg-white/80 border-b border-white shadow-[var(--shadow-sm)] sticky top-0 z-50">
                <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
                    <div className="flex justify-between h-16 items-center">
                        <div className="flex items-center gap-3">
                            {data.logo ? (
                                <img
                                    src={data.logo.startsWith('data:') ? data.logo : resolveUrl(data.logo)}
                                    alt={data.company}
                                    className="h-9 w-auto rounded-lg"
                                />
                            ) : (
                                <div className="w-9 h-9 bg-[#111827] rounded-full flex items-center justify-center text-white font-semibold text-[13px]">
                                    {data.company.charAt(0)}
                                </div>
                            )}
                            <span className="text-[15px] font-semibold text-[#0f172a] tracking-[-0.015em]">
                                {data.company}
                            </span>
                        </div>
                        <span className="ent-badge ent-badge-neutral">
                            Careers
                        </span>
                    </div>
                </div>
            </nav>

            {/* Hero Section */}
            <div className="max-w-5xl mx-auto px-4 pt-8 pb-6">
                <div className="ent-card ent-hero-tint p-8 md:p-10 text-center">
                    <span className="ent-badge ent-badge-info mb-3">Open roles</span>
                    <h1 className="text-[28px] md:text-[34px] font-semibold text-[#0f172a] tracking-[-0.03em] leading-tight">
                        Build the future at {data.company}
                    </h1>
                    <p className="text-[14px] text-[#475569] max-w-2xl mx-auto mt-3 leading-relaxed">
                        Join a thoughtful, fast-moving team of builders and collaborators. Explore our open positions and apply in minutes.
                    </p>
                </div>
            </div>

            {/* Main Content */}
            <div className="max-w-5xl mx-auto px-4">
                {!isApplying ? (
                    <div className="grid grid-cols-1 gap-4">
                        {data.jobs.length === 0 ? (
                            <Card className="p-12 text-center">
                                <p className="text-[14px] font-medium text-[#64748b]">
                                    No current openings
                                </p>
                            </Card>
                        ) : (
                            data.jobs.map((job) => (
                                <Card key={job.id} className="ent-card-interactive group">
                                    <div className="p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-5">
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-2 mb-2">
                                                <span className="ent-badge ent-badge-neutral">
                                                    {job.department}
                                                </span>
                                            </div>
                                            <h3 className="text-[17px] font-semibold text-[#0f172a] group-hover:text-[#334155] transition-colors">
                                                {job.title}
                                            </h3>
                                            <div className="mt-2.5 flex flex-wrap gap-4 items-center">
                                                <div className="flex items-center text-[12px] font-medium text-[#64748b]">
                                                    <MapPin size={13} className="mr-1.5 text-[#475569]" aria-hidden="true" />
                                                    Remote / Hybrid
                                                </div>
                                                <div className="flex items-center text-[12px] font-medium text-[#64748b]">
                                                    <Briefcase size={13} className="mr-1.5 text-[#475569]" aria-hidden="true" />
                                                    Full-time
                                                </div>
                                            </div>
                                        </div>
                                        <Button
                                            variant="primary"
                                            className="w-full md:w-auto whitespace-nowrap"
                                            onClick={() => {
                                                setSelectedJob(job);
                                                setIsApplying(true);
                                                setSubmitted(false);
                                            }}
                                        >
                                            View &amp; apply <ArrowRight size={14} className="ml-2" aria-hidden="true" />
                                        </Button>
                                    </div>
                                </Card>
                            ))
                        )}
                    </div>
                ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                        {/* Job Details Sidebar */}
                        <div className="lg:col-span-5 space-y-4">
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => setIsApplying(false)}
                            >
                                &larr; Back to openings
                            </Button>
                            <Card className="p-6">
                                <span className="ent-badge ent-badge-neutral mb-2.5">{selectedJob?.department}</span>
                                <h2 className="text-[18px] font-semibold text-[#0f172a] mb-5 leading-snug">
                                    {selectedJob?.title}
                                </h2>
                                <div className="space-y-5">
                                    <div>
                                        <h4 className="text-[12px] font-semibold text-[#0f172a] mb-1.5">
                                            Role description
                                        </h4>
                                        <p className="text-[13px] text-[#475569] leading-relaxed whitespace-pre-wrap">
                                            {selectedJob?.description}
                                        </p>
                                    </div>
                                    <div>
                                        <h4 className="text-[12px] font-semibold text-[#0f172a] mb-1.5">
                                            Requirements
                                        </h4>
                                        <p className="text-[13px] text-[#475569] leading-relaxed whitespace-pre-wrap">
                                            {selectedJob?.requirements || 'Standard industry requirements for this role apply.'}
                                        </p>
                                    </div>
                                </div>
                            </Card>
                        </div>

                        {/* Application Form */}
                        <div className="lg:col-span-7">
                            <Card className="p-6 md:p-8">
                                {submitted ? (
                                    <div className="text-center py-10">
                                        <div className="w-16 h-16 bg-[#e6f7ee] rounded-full flex items-center justify-center mx-auto mb-5">
                                            <CheckCircle2 size={30} className="text-[#15803d]" aria-hidden="true" />
                                        </div>
                                        <h3 className="text-[19px] font-semibold text-[#0f172a] mb-2">Application received</h3>
                                        <p className="text-[13px] text-[#64748b] max-w-sm mx-auto mb-6 leading-relaxed">
                                            Thank you for applying to {data.company}. Our recruitment team will review your profile and reach out soon.
                                        </p>
                                        <Button variant="secondary" onClick={() => setIsApplying(false)}>
                                            Explore other roles
                                        </Button>
                                    </div>
                                ) : (
                                    <>
                                        <div className="mb-6">
                                            <h2 className="text-[18px] font-semibold text-[#0f172a] mb-1">Apply for this role</h2>
                                            <p className="text-[12.5px] text-[#64748b]">
                                                Complete the form below to submit your application.
                                            </p>
                                        </div>

                                        <form onSubmit={handleApply} className="space-y-4">
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                                <div className="ent-form-group">
                                                    <Label>First name</Label>
                                                    <div className="relative">
                                                        <User className="absolute left-3.5 top-3 text-[#94a3b8]" size={14} aria-hidden="true" />
                                                        <Input name="firstName" required className="pl-10" placeholder="John" />
                                                    </div>
                                                </div>
                                                <div className="ent-form-group">
                                                    <Label>Last name</Label>
                                                    <div className="relative">
                                                        <User className="absolute left-3.5 top-3 text-[#94a3b8]" size={14} aria-hidden="true" />
                                                        <Input name="lastName" required className="pl-10" placeholder="Doe" />
                                                    </div>
                                                </div>
                                            </div>

                                            <div className="ent-form-group">
                                                <Label>Email address</Label>
                                                <div className="relative">
                                                    <Mail className="absolute left-3.5 top-3 text-[#94a3b8]" size={14} aria-hidden="true" />
                                                    <Input name="email" type="email" required className="pl-10" placeholder="john.doe@example.com" />
                                                </div>
                                            </div>

                                            <div className="ent-form-group">
                                                <Label>Phone number</Label>
                                                <div className="relative">
                                                    <Phone className="absolute left-3.5 top-3 text-[#94a3b8]" size={14} aria-hidden="true" />
                                                    <Input name="phone" type="tel" required className="pl-10" placeholder="+1 (555) 000-0000" />
                                                </div>
                                            </div>

                                            <div className="ent-form-group">
                                                <Label>Note / LinkedIn URL</Label>
                                                <div className="relative">
                                                    <FileText className="absolute left-3.5 top-3 text-[#94a3b8]" size={14} aria-hidden="true" />
                                                    <textarea
                                                        name="notes"
                                                        rows={3}
                                                        className="ent-textarea pl-10"
                                                        placeholder="Share your LinkedIn URL or why you're interested..."
                                                    />
                                                </div>
                                            </div>

                                            {/* Bot protection: captcha challenge + hidden honeypot */}
                                            <div className="space-y-1.5 pt-1">
                                                {captchaLoading ? (
                                                    <div className="flex items-center gap-2 h-10 text-[12px] text-[#64748b]" role="status">
                                                        <span className="animate-spin rounded-full h-3.5 w-3.5 border-2 border-slate-200 border-t-[#111827]" aria-hidden="true" />
                                                        Loading verification&hellip;
                                                    </div>
                                                ) : captchaFetchError ? (
                                                    <div className="flex items-center justify-between gap-3 rounded-xl bg-[#fdecec] px-3.5 py-2.5" role="alert">
                                                        <p className="text-[12px] font-medium text-[#be123c]">{captchaFetchError}</p>
                                                        <button
                                                            type="button"
                                                            onClick={loadCaptcha}
                                                            className="text-[12px] font-semibold text-[#0f172a] underline underline-offset-2 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20"
                                                        >
                                                            Retry
                                                        </button>
                                                    </div>
                                                ) : captcha ? (
                                                    <>
                                                        <Label htmlFor="captchaAnswer">Verification</Label>
                                                        <p id="captcha-question" className="text-[12.5px] text-[#475569]">
                                                            Solve: <span className="font-semibold text-[#0f172a] tabular-nums">{captcha.question}</span>
                                                        </p>
                                                        <Input
                                                            key={captcha.token}
                                                            id="captchaAnswer"
                                                            name="captchaAnswer"
                                                            type="number"
                                                            inputMode="numeric"
                                                            required
                                                            aria-invalid={captchaSubmitError ? true : undefined}
                                                            aria-describedby={captchaSubmitError ? 'captcha-question captcha-submit-error' : 'captcha-question'}
                                                            className="max-w-[180px] tabular-nums"
                                                            placeholder="Your answer"
                                                        />
                                                        {captchaSubmitError && (
                                                            <p id="captcha-submit-error" role="alert" className="text-[12px] font-medium text-[#be123c]">
                                                                {captchaSubmitError}
                                                            </p>
                                                        )}
                                                    </>
                                                ) : null}
                                                {/* Honeypot: visually hidden, keyboard/autofill se bahar */}
                                                <div aria-hidden="true" className="absolute -left-[9999px] top-auto h-px w-px overflow-hidden">
                                                    <label htmlFor="website">Website</label>
                                                    <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" />
                                                </div>
                                            </div>

                                            <div className="pt-3">
                                                <Button
                                                    type="submit"
                                                    variant="primary"
                                                    size="lg"
                                                    className="w-full"
                                                    disabled={formSubmitting || captchaLoading || !captcha}
                                                >
                                                    {formSubmitting ? 'Submitting…' : 'Submit application'}
                                                </Button>
                                                <p className="mt-3 text-[11.5px] text-center text-[#64748b]">
                                                    By submitting, you agree to our recruitment privacy policy.
                                                </p>
                                            </div>
                                        </form>
                                    </>
                                )}
                            </Card>
                        </div>
                    </div>
                )}
            </div>

            <footer className="max-w-5xl mx-auto px-4 mt-16 border-t border-slate-900/[0.06] pt-6 flex flex-col md:flex-row justify-between items-center gap-3">
                <div className="text-[12px] text-[#64748b]">
                    &copy; 2026 {data.company}. All rights reserved.
                </div>
                <div className="text-[12px] font-medium text-[#64748b]">
                    Powered by Applizor ATS
                </div>
            </footer>
        </div>
    );
}
