'use client';

import { Award, ArrowLeft, Save } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import PageHeader from '@/components/ui/PageHeader';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import api from '@/lib/api';
import { certificateApi, certificateTemplateApi, CertificateTemplate } from '@/lib/api/certificate';
import { CustomSelect } from '@/components/ui/CustomSelect';

interface Employee {
    id: string;
    firstName: string;
    lastName: string;
    employeeId: string;
    department?: { name: string };
    position?: { title: string };
}

interface Candidate {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
}

export default function NewCertificatePage() {
    const router = useRouter();
    const toast = useToast();
    const { can, user } = usePermission();

    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    const [employees, setEmployees] = useState<Employee[]>([]);
    const [candidates, setCandidates] = useState<Candidate[]>([]);
    const [templates, setTemplates] = useState<CertificateTemplate[]>([]);

    const [type, setType] = useState<'course' | 'internship' | 'experience' | 'custom'>('course');
    const [recipientType, setRecipientType] = useState<'employee' | 'candidate'>('employee');
    const [employeeId, setEmployeeId] = useState('');
    const [candidateId, setCandidateId] = useState('');
    const [templateId, setTemplateId] = useState('');
    const [title, setTitle] = useState('');
    const [issuedDate, setIssuedDate] = useState(new Date().toISOString().split('T')[0]);
    const [expiryDate] = useState('');
    const [remarks, setRemarks] = useState('');

    const [courseName, setCourseName] = useState('');
    const [duration, setDuration] = useState('');
    const [grade, setGrade] = useState('');
    const [score, setScore] = useState('');

    const [internshipRole, setInternshipRole] = useState('');
    const [guideName, setGuideName] = useState('');
    const [projectName, setProjectName] = useState('');

    const [department, setDepartment] = useState('');
    const [designation, setDesignation] = useState('');

    const [customKeyValue, setCustomKeyValue] = useState<{ key: string; value: string }[]>([
        { key: '', value: '' }
    ]);

    useEffect(() => {
        if (user) {
            loadFormOptions();
        }
    }, [user, type, recipientType]);

    const loadFormOptions = async () => {
        try {
            setLoading(true);
            const promises: Promise<any>[] = [
                certificateTemplateApi.list({ type, isActive: true }),
            ];

            if (recipientType === 'employee') {
                promises.push(api.get('/employees'));
            } else {
                promises.push(api.get('/recruitment/candidates'));
            }

            const [templatesRes, recipientsRes] = await Promise.all(promises);

            setTemplates(templatesRes.data);
            if (recipientType === 'employee') {
                setEmployees(recipientsRes.data);
                setCandidates([]);
            } else {
                setCandidates(recipientsRes.data.data || recipientsRes.data);
                setEmployees([]);
            }
        } catch {
            toast.error('Failed to load form options');
        } finally {
            setLoading(false);
        }
    };

    const handleEmployeeChange = (empId: string) => {
        setEmployeeId(empId);
        if (type === 'experience' && empId) {
            const selectedEmp = employees.find(e => e.id === empId);
            if (selectedEmp) {
                setDepartment(selectedEmp.department?.name || '');
                setDesignation(selectedEmp.position?.title || '');
            }
        }
    };

    useEffect(() => {
        if (type === 'course') {
            setTitle('Course Completion Certificate');
        } else if (type === 'internship') {
            setTitle('Certificate of Internship');
        } else if (type === 'experience') {
            setTitle('Experience Letter');
        } else {
            setTitle('Custom Certificate');
        }
    }, [type]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (recipientType === 'employee' && !employeeId) {
            toast.error('Please select an employee');
            return;
        }
        if (recipientType === 'candidate' && !candidateId) {
            toast.error('Please select a candidate');
            return;
        }

        const customFields: Record<string, string> = {};
        customKeyValue.forEach(item => {
            if (item.key.trim() && item.value.trim()) {
                customFields[item.key.trim()] = item.value.trim();
            }
        });

        try {
            setSaving(true);
            await certificateApi.create({
                type,
                recipientType,
                employeeId: recipientType === 'employee' ? employeeId : undefined,
                candidateId: recipientType === 'candidate' ? candidateId : undefined,
                templateId: templateId || undefined,
                title,
                issuedDate,
                expiryDate: expiryDate || undefined,
                courseName: type === 'course' ? courseName : undefined,
                duration: ['course', 'internship'].includes(type) ? duration : undefined,
                grade: type === 'course' ? grade : undefined,
                score: type === 'course' ? score : undefined,
                internshipRole: type === 'internship' ? internshipRole : undefined,
                guideName: type === 'internship' ? guideName : undefined,
                projectName: type === 'internship' ? projectName : undefined,
                department: type === 'experience' ? department : undefined,
                designation: type === 'experience' ? designation : undefined,
                customFields: Object.keys(customFields).length > 0 ? customFields : undefined,
                remarks: remarks || undefined,
            });

            toast.success('Certificate created successfully');
            router.push('/hrms/certificates');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to create certificate');
        } finally {
            setSaving(false);
        }
    };

    if (user && !can('Certificate', 'create')) {
        return <AccessDenied />;
    }

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Create certificate"
                subtitle="Draft a new official certificate or experience letter"
                icon={Award}
                actions={
                    <Link href="/hrms/certificates" className="btn-secondary h-9 gap-1.5">
                        <ArrowLeft size={14} /> Back to certificates
                    </Link>
                }
            />

            {loading ? (
                <div className="ent-card flex justify-center items-center py-16">
                    <LoadingSpinner />
                </div>
            ) : (
                <div className="ent-card p-6 md:p-8 max-w-4xl mx-auto w-full">
                    <form onSubmit={handleSubmit} className="space-y-6">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="ent-form-group">
                                <label className="ent-label">Certificate type</label>
                                <CustomSelect
                                    value={type}
                                    onChange={(val: any) => setType(val)}
                                    options={[
                                        { label: 'Course certificate', value: 'course' },
                                        { label: 'Internship certificate', value: 'internship' },
                                        { label: 'Experience letter', value: 'experience' },
                                        { label: 'Custom document', value: 'custom' }
                                    ]}
                                />
                            </div>

                            <div className="ent-form-group">
                                <label className="ent-label">Template</label>
                                <CustomSelect
                                    value={templateId}
                                    onChange={(val) => setTemplateId(val)}
                                    options={[
                                        { label: 'Use default design', value: '' },
                                        ...templates.map(t => ({ label: t.name, value: t.id }))
                                    ]}
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-slate-900/[0.06] pt-5">
                            <div className="ent-form-group">
                                <label className="ent-label">Recipient category</label>
                                <CustomSelect
                                    value={recipientType}
                                    onChange={(val: any) => setRecipientType(val)}
                                    options={[
                                        { label: 'Active employee', value: 'employee' },
                                        { label: 'Recruitment candidate / intern', value: 'candidate' }
                                    ]}
                                />
                            </div>

                            <div className="ent-form-group">
                                {recipientType === 'employee' ? (
                                    <>
                                        <label className="ent-label">Employee <span className="text-[#e11d48]">*</span></label>
                                        <CustomSelect
                                            value={employeeId}
                                            onChange={handleEmployeeChange}
                                            options={[
                                                { label: 'Select employee…', value: '' },
                                                ...employees.map(emp => ({
                                                    label: `${emp.firstName} ${emp.lastName} (${emp.employeeId})`,
                                                    value: emp.id
                                                }))
                                            ]}
                                        />
                                    </>
                                ) : (
                                    <>
                                        <label className="ent-label">Candidate / intern <span className="text-[#e11d48]">*</span></label>
                                        <CustomSelect
                                            value={candidateId}
                                            onChange={(val) => setCandidateId(val)}
                                            options={[
                                                { label: 'Select candidate…', value: '' },
                                                ...candidates.map(cand => ({
                                                    label: `${cand.firstName} ${cand.lastName} (${cand.email})`,
                                                    value: cand.id
                                                }))
                                            ]}
                                        />
                                    </>
                                )}
                            </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-slate-900/[0.06] pt-5">
                            <div className="md:col-span-2 ent-form-group">
                                <label className="ent-label">Document title <span className="text-[#e11d48]">*</span></label>
                                <input
                                    type="text"
                                    required
                                    value={title}
                                    onChange={(e) => setTitle(e.target.value)}
                                    className="ent-input h-10"
                                    placeholder="e.g. Certificate of Achievement in React"
                                />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Issue date <span className="text-[#e11d48]">*</span></label>
                                <input
                                    type="date"
                                    required
                                    value={issuedDate}
                                    onChange={(e) => setIssuedDate(e.target.value)}
                                    className="ent-input h-10"
                                />
                            </div>
                        </div>

                        {type === 'course' && (
                            <div className="pt-5 border-t border-slate-900/[0.06] grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="md:col-span-2 ent-form-group">
                                    <label className="ent-label">Course name <span className="text-[#e11d48]">*</span></label>
                                    <input
                                        type="text"
                                        required
                                        value={courseName}
                                        onChange={(e) => setCourseName(e.target.value)}
                                        className="ent-input h-10"
                                        placeholder="e.g. Full Stack Development Bootcamp"
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Duration</label>
                                    <input
                                        type="text"
                                        value={duration}
                                        onChange={(e) => setDuration(e.target.value)}
                                        className="ent-input h-10"
                                        placeholder="e.g. 6 months"
                                    />
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="ent-form-group">
                                        <label className="ent-label">Grade</label>
                                        <input
                                            type="text"
                                            value={grade}
                                            onChange={(e) => setGrade(e.target.value)}
                                            className="ent-input h-10"
                                            placeholder="e.g. A+"
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label className="ent-label">Score</label>
                                        <input
                                            type="text"
                                            value={score}
                                            onChange={(e) => setScore(e.target.value)}
                                            className="ent-input h-10"
                                            placeholder="e.g. 92%"
                                        />
                                    </div>
                                </div>
                            </div>
                        )}

                        {type === 'internship' && (
                            <div className="pt-5 border-t border-slate-900/[0.06] grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="ent-form-group">
                                    <label className="ent-label">Internship role <span className="text-[#e11d48]">*</span></label>
                                    <input
                                        type="text"
                                        required
                                        value={internshipRole}
                                        onChange={(e) => setInternshipRole(e.target.value)}
                                        className="ent-input h-10"
                                        placeholder="e.g. Software Engineer Intern"
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Project name</label>
                                    <input
                                        type="text"
                                        value={projectName}
                                        onChange={(e) => setProjectName(e.target.value)}
                                        className="ent-input h-10"
                                        placeholder="e.g. Internal Inventory App"
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Mentor / guide name</label>
                                    <input
                                        type="text"
                                        value={guideName}
                                        onChange={(e) => setGuideName(e.target.value)}
                                        className="ent-input h-10"
                                        placeholder="e.g. Ravi Sharma"
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Duration</label>
                                    <input
                                        type="text"
                                        value={duration}
                                        onChange={(e) => setDuration(e.target.value)}
                                        className="ent-input h-10"
                                        placeholder="e.g. 3 months"
                                    />
                                </div>
                            </div>
                        )}

                        {type === 'experience' && (
                            <div className="pt-5 border-t border-slate-900/[0.06] grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="ent-form-group">
                                    <label className="ent-label">Department</label>
                                    <input
                                        type="text"
                                        value={department}
                                        onChange={(e) => setDepartment(e.target.value)}
                                        className="ent-input h-10"
                                        placeholder="e.g. Engineering"
                                    />
                                </div>
                                <div className="ent-form-group">
                                    <label className="ent-label">Designation / role</label>
                                    <input
                                        type="text"
                                        value={designation}
                                        onChange={(e) => setDesignation(e.target.value)}
                                        className="ent-input h-10"
                                        placeholder="e.g. Senior Frontend Developer"
                                    />
                                </div>
                            </div>
                        )}

                        <div className="border-t border-slate-900/[0.06] pt-5 space-y-2.5">
                            <div className="flex justify-between items-center">
                                <label className="ent-label">Custom placeholders (key-value)</label>
                                <button
                                    type="button"
                                    onClick={() => setCustomKeyValue([...customKeyValue, { key: '', value: '' }])}
                                    className="text-[12px] text-[#1d4ed8] font-medium hover:underline"
                                >
                                    + Add variable
                                </button>
                            </div>
                            <p className="text-[12px] text-[#64748b]">
                                Extra template parameters that replace tokens like <code className="font-mono">{'{{key}}'}</code> in custom HTML templates.
                            </p>
                            <div className="space-y-2">
                                {customKeyValue.map((item, idx) => (
                                    <div key={idx} className="flex gap-2 items-center">
                                        <input
                                            type="text"
                                            placeholder="Placeholder (e.g. project_score)"
                                            value={item.key}
                                            onChange={(e) => {
                                                const list = [...customKeyValue];
                                                list[idx].key = e.target.value;
                                                setCustomKeyValue(list);
                                            }}
                                            className="ent-input h-9 flex-1"
                                        />
                                        <input
                                            type="text"
                                            placeholder="Replacement value"
                                            value={item.value}
                                            onChange={(e) => {
                                                const list = [...customKeyValue];
                                                list[idx].value = e.target.value;
                                                setCustomKeyValue(list);
                                            }}
                                            className="ent-input h-9 flex-1"
                                        />
                                        {customKeyValue.length > 1 && (
                                            <button
                                                type="button"
                                                onClick={() => setCustomKeyValue(customKeyValue.filter((_, i) => i !== idx))}
                                                className="text-[#be123c] hover:bg-[#fdecec] px-2.5 py-1 rounded-lg text-[12px] font-medium"
                                            >
                                                Remove
                                            </button>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className="border-t border-slate-900/[0.06] pt-5 ent-form-group">
                            <label className="ent-label">Remarks / internal notes</label>
                            <textarea
                                value={remarks}
                                onChange={(e) => setRemarks(e.target.value)}
                                rows={2}
                                className="ent-textarea resize-none"
                                placeholder="Internal notes or reference details…"
                            />
                        </div>

                        <div className="flex justify-end gap-2 border-t border-slate-900/[0.06] pt-5">
                            <Link href="/hrms/certificates" className="btn-secondary">
                                Cancel
                            </Link>
                            <button
                                type="submit"
                                disabled={saving}
                                className="btn-primary gap-1.5"
                            >
                                {saving ? <LoadingSpinner size="sm" /> : <Save size={14} />} Save draft
                            </button>
                        </div>
                    </form>
                </div>
            )}
        </div>
    );
}
