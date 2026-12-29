'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import {
    User,
    Mail,
    Phone,
    Briefcase,
    CreditCard,
    FileText,
    ChevronLeft,
    Edit,
    Save,
    Download,
    Activity,
    Clock,
    UploadCloud,
    Trash2,
    Shield,
    FileSignature,
    CheckCircle2,
    XCircle,
    Send,
    MapPin,
    Calendar,
    Hash,
    Building2,
} from 'lucide-react';
import api from '@/lib/api';
import { departmentsApi, positionsApi, employeesApi, documentsApi, Department, Position, Employee, Document } from '@/lib/api/hrms';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { resolveUrl } from '@/lib/utils/url';
import DocumentPreviewModal from '@/components/hrms/DocumentPreviewModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ReviewDocumentModal } from '@/components/hrms/ReviewDocumentModal';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import { Switch } from '@/components/ui/Switch';
import { KeyValueEditor, KeyValueRow, keyValueRowsToRecord, objectToKeyValueRows } from '@/components/ui/KeyValueEditor';
import { InfoField, InfoGrid, MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { getCountryCode, getSuggestedEmployeeStatutoryKeys } from '@/lib/country';
import { formatDate } from '@/lib/format';

function formatTenure(joiningDateStr?: string | null): { value: string; sublabel: string } {
    if (!joiningDateStr) return { value: '—', sublabel: 'Joining date not set' };
    const joined = new Date(joiningDateStr);
    if (Number.isNaN(joined.getTime())) return { value: '—', sublabel: 'Invalid date' };
    const now = new Date();
    const diffMs = now.getTime() - joined.getTime();
    if (diffMs < 0) {
        const daysAhead = Math.ceil(Math.abs(diffMs) / (1000 * 60 * 60 * 24));
        return { value: `In ${daysAhead}d`, sublabel: `Starts ${formatDate(joined)}` };
    }
    const monthsTotal = Math.floor(diffMs / (1000 * 60 * 60 * 24 * 30.4375));
    const years = Math.floor(monthsTotal / 12);
    const months = monthsTotal % 12;
    const label = years > 0 ? `${years}y ${months}m` : months > 0 ? `${months}m` : 'New joiner';
    return { value: label, sublabel: `Since ${formatDate(joined)}` };
}

export default function EmployeeDetailsPage({ params }: { params: { id: string } }) {
    const { can, user } = usePermission();
    const toast = useToast();
    const [employee, setEmployee] = useState<Employee | null>(null);
    const [departments, setDepartments] = useState<Department[]>([]);
    const [positions, setPositions] = useState<Position[]>([]);
    const [roles, setRoles] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [activeTab, setActiveTab] = useState<'overview' | 'details' | 'other' | 'documents'>('overview');
    const [uploading, setUploading] = useState(false);
    const [uploadCategory, setUploadCategory] = useState('General');

    const [formData, setFormData] = useState<any>({});

    const [countries, setCountries] = useState<Array<{ id: string; code: string; name: string }>>([]);
    const [companyCountryCode, setCompanyCountryCode] = useState('IN');
    const [statutoryRows, setStatutoryRows] = useState<KeyValueRow[]>([]);

    const [showDocModal, setShowDocModal] = useState(false);
    const [showPreviewModal, setShowPreviewModal] = useState(false);
    const [templates, setTemplates] = useState<any[]>([]);
    const [selectedTemplate, setSelectedTemplate] = useState('');

    const [deleteDialog, setDeleteDialog] = useState<{ isOpen: boolean; docId: string | null }>({ isOpen: false, docId: null });
    const [reviewModal, setReviewModal] = useState<{ isOpen: boolean; docId: string | null; docName: string }>({
        isOpen: false,
        docId: null,
        docName: '',
    });

    const handlePublishDocument = async (docId: string) => {
        try {
            setLoading(true);
            await api.post(`/documents/${docId}/publish`);
            toast.success('Document published to employee');
            loadData();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to publish');
        } finally {
            setLoading(false);
        }
    };

    const canEdit = can('Employee', 'update');
    const hasOwnedAccess = user?.permissions?.['Employee']?.readLevel === 'owned';
    const isOwnProfile = employee?.userId === user?.id;
    const canEditThisEmployee = canEdit && !isOwnProfile;
    const canManageDocs = can('Document', 'update') || can('Document', 'create');

    const fetchRoles = async () => {
        try {
            const res = await api.get('/roles');
            setRoles(res.data);
        } catch (error) {
            console.error('Failed to load roles:', error);
        }
    };

    useEffect(() => {
        loadData();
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
        if (formData.departmentId) {
            loadPositions(formData.departmentId);
        } else {
            setPositions([]);
        }
    }, [formData.departmentId]);

    const loadData = async () => {
        try {
            setLoading(true);
            const [emp, depts] = await Promise.all([employeesApi.getById(params.id), departmentsApi.getAll()]);
            setEmployee(emp);
            setDepartments(depts);

            setFormData({
                firstName: emp.firstName,
                lastName: emp.lastName,
                email: emp.email,
                phone: emp.phone || '',
                dateOfJoining: emp.dateOfJoining ? new Date(emp.dateOfJoining).toISOString().split('T')[0] : '',
                dateOfBirth: emp.dateOfBirth ? new Date(emp.dateOfBirth).toISOString().split('T')[0] : '',
                departmentId: emp.departmentId || '',
                positionId: emp.positionId || '',
                status: emp.status,
                gender: emp.gender || '',
                bloodGroup: emp.bloodGroup || '',
                maritalStatus: emp.maritalStatus || '',
                currentAddress: emp.currentAddress || '',
                permanentAddress: emp.permanentAddress || '',
                bankName: emp.bankName || '',
                accountNumber: emp.accountNumber || '',
                ifscCode: emp.ifscCode || '',
                panNumber: emp.panNumber || '',
                aadhaarNumber: emp.aadhaarNumber || '',
                ptState: emp.ptState || 'Maharashtra',
                workLocation: emp.workLocation || 'Head Office',
                nationality: emp.nationality || '',
                residencyStatus: emp.residencyStatus || '',
                residencyStartDate: emp.residencyStartDate ? new Date(emp.residencyStartDate).toISOString().split('T')[0] : '',
                employmentType: emp.employmentType || '',
                hourlyRate: emp.hourlyRate || '',
                skills: emp.skills ? (Array.isArray(emp.skills) ? emp.skills.join(', ') : emp.skills) : '',
                slackMemberId: emp.slackMemberId || '',
                probationEndDate: emp.probationEndDate ? new Date(emp.probationEndDate).toISOString().split('T')[0] : '',
                noticePeriodStartDate: emp.noticePeriodStartDate ? new Date(emp.noticePeriodStartDate).toISOString().split('T')[0] : '',
                noticePeriodEndDate: emp.noticePeriodEndDate ? new Date(emp.noticePeriodEndDate).toISOString().split('T')[0] : '',
                exitDate: emp.exitDate ? new Date(emp.exitDate).toISOString().split('T')[0] : '',
                createAccount: !!emp.userId,
                portalActive: emp.user?.isActive ?? true,
                roleId: emp.user?.roles?.[0]?.roleId || '',
                password: '',
            });
            setStatutoryRows(objectToKeyValueRows(emp.statutoryIdentifiers, { masked: true }));

            if (emp.departmentId) {
                await loadPositions(emp.departmentId);
            }
        } catch (error) {
            console.error('Failed to load employee data:', error);
        } finally {
            setLoading(false);
        }
    };

    const loadPositions = async (deptId: string) => {
        try {
            const pos = await positionsApi.getAll(deptId);
            setPositions(pos);
        } catch (error) {
            console.error('Failed to load positions:', error);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setSaving(true);
            const statutoryIdentifiers = keyValueRowsToRecord(statutoryRows);
            const payload: any = { ...formData };
            if (Object.keys(statutoryIdentifiers).length > 0) {
                payload.statutoryIdentifiers = statutoryIdentifiers;
            } else {
                delete payload.statutoryIdentifiers;
            }
            await employeesApi.update(params.id, payload);
            setIsEditing(false);
            loadData();
            toast.success('Employee updated successfully');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to update employee');
        } finally {
            setSaving(false);
        }
    };

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        if (!e.target.files || e.target.files.length === 0) return;

        try {
            setUploading(true);
            const file = e.target.files[0];
            const uploadData = new FormData();
            uploadData.append('file', file);
            uploadData.append('name', file.name);
            uploadData.append('type', uploadCategory);
            uploadData.append('employeeId', params.id);

            await employeesApi.uploadDocument(params.id, uploadData);
            loadData();
            toast.success('Document uploaded successfully');
        } catch (error: any) {
            console.error('Upload failed:', error);
            toast.error(error.response?.data?.error || 'Failed to upload document');
        } finally {
            setUploading(false);
            e.target.value = '';
        }
    };

    const openDocModal = async () => {
        try {
            const res = await api.get('/document-templates');
            setTemplates(res.data);
            setShowDocModal(true);
        } catch (error) {
            console.error(error);
            toast.error('Failed to load templates');
        }
    };

    const handleProceedToPreview = () => {
        if (!selectedTemplate) {
            toast.warning('Please select a template');
            return;
        }
        setShowDocModal(false);
        setShowPreviewModal(true);
    };

    const skillTags = useMemo(() => {
        if (!employee?.skills) return [];
        const raw = Array.isArray(employee.skills) ? employee.skills : String(employee.skills).split(',');
        return raw.map((s) => s.trim()).filter(Boolean);
    }, [employee?.skills]);

    const assignedRoleName = useMemo(() => {
        const currentRoleId = employee?.user?.roles?.[0]?.roleId;
        if (!currentRoleId) return null;
        return roles.find((r) => r.id === currentRoleId)?.name || 'Custom Role';
    }, [employee, roles]);

    if (loading) {
        return (
            <div className="flex flex-col items-center justify-center min-h-[60vh]">
                <LoadingSpinner size="lg" className="mb-4" />
                <p className="text-[12.5px] font-medium text-[#64748b]">Loading employee profile…</p>
            </div>
        );
    }

    if (!employee) {
        return (
            <div className="flex flex-col items-center justify-center min-h-[60vh] text-center">
                <div className="h-16 w-16 bg-white/90 rounded-full flex items-center justify-center mb-4 shadow-[var(--shadow-pill)] border border-white">
                    <User size={26} className="text-[#64748b]" />
                </div>
                <h3 className="text-[16px] font-semibold text-[#0f172a] mb-1.5">Employee not found</h3>
                <p className="text-[#64748b] text-[12.5px] max-w-xs mx-auto mb-6 leading-relaxed">
                    The employee profile you requested could not be found in the directory.
                </p>
                <Link href="/hrms/employees" className="btn-primary gap-1.5">
                    <ChevronLeft size={14} /> Back to directory
                </Link>
            </div>
        );
    }

    const docs = employee.documents || [];
    const approvedDocsCount = docs.filter((d) => d.status === 'approved').length;
    const docsProgress = docs.length > 0 ? Math.round((approvedDocsCount / docs.length) * 100) : 0;
    const tenure = formatTenure(employee.dateOfJoining);
    const countryName = countries.find((c) => c.code === employee.nationality)?.name || employee.nationality;

    return (
        <div className="animate-fade-in pb-16">
            <Dialog isOpen={showDocModal} onClose={() => setShowDocModal(false)} title="Select template" maxWidth="sm">
                <div className="space-y-4">
                    <div className="ent-form-group">
                        <label className="ent-label">Document template</label>
                        <CustomSelect
                            options={[
                                { label: 'Choose template…', value: '' },
                                ...templates.map((t) => ({ label: `${t.name} (${t.type})`, value: t.id })),
                            ]}
                            value={selectedTemplate}
                            onChange={(val) => setSelectedTemplate(val)}
                        />
                    </div>
                </div>
                <div className="mt-6 pt-4 border-t border-slate-900/[0.06] flex justify-end gap-2">
                    <button type="button" onClick={() => setShowDocModal(false)} className="btn-secondary">
                        Cancel
                    </button>
                    <button type="button" onClick={handleProceedToPreview} className="btn-primary gap-1.5">
                        <FileText size={14} aria-hidden="true" />
                        Preview document
                    </button>
                </div>
            </Dialog>

            {showPreviewModal && (
                <DocumentPreviewModal
                    templateId={selectedTemplate}
                    employeeId={params.id}
                    onClose={() => setShowPreviewModal(false)}
                    onPublished={() => {
                        setShowPreviewModal(false);
                        loadData();
                    }}
                />
            )}

            <input
                type="file"
                id="signed-upload-input"
                className="hidden"
                accept=".pdf"
                onChange={async (e) => {
                    const file = e.target.files?.[0];
                    const docId = e.target.getAttribute('data-doc-id');
                    if (file && docId) {
                        try {
                            setUploading(true);
                            await documentsApi.uploadSigned(docId, file);
                            toast.success('Signed document submitted successfully');
                            loadData();
                        } catch (error) {
                            console.error(error);
                            toast.error('Failed to upload signed copy');
                        } finally {
                            setUploading(false);
                            e.target.value = '';
                        }
                    }
                }}
            />

            <ReviewDocumentModal
                isOpen={reviewModal.isOpen}
                onClose={() => setReviewModal({ isOpen: false, docId: null, docName: '' })}
                documentName={reviewModal.docName}
                onReview={async (status: 'approved' | 'rejected', remarks?: string) => {
                    if (!reviewModal.docId) return;
                    try {
                        if (status === 'approved') {
                            await documentsApi.review(reviewModal.docId, 'approved');
                        } else {
                            await documentsApi.review(reviewModal.docId, 'rejected', remarks || '');
                        }
                        toast.success(`Document ${status}`);
                        loadData();
                    } catch (error: any) {
                        toast.error(error.response?.data?.error || `Failed to ${status} document`);
                        throw error;
                    }
                }}
            />

            <ConfirmDialog
                isOpen={deleteDialog.isOpen}
                onClose={() => setDeleteDialog({ isOpen: false, docId: null })}
                onConfirm={async () => {
                    if (deleteDialog.docId) {
                        try {
                            await documentsApi.delete(deleteDialog.docId);
                            toast.success('Document deleted');
                            loadData();
                        } catch {
                            toast.error('Failed to delete document');
                        }
                        setDeleteDialog({ isOpen: false, docId: null });
                    }
                }}
                title="Delete document"
                message="Are you sure you want to delete this document? This action cannot be undone."
                type="danger"
            />

            <div className="max-w-7xl mx-auto space-y-5">
                {/* Top Header */}
                <div className="ent-page-header-container">
                    <div className="flex flex-col gap-1.5 min-w-0">
                        <Link
                            href={hasOwnedAccess ? '/dashboard' : '/hrms/employees'}
                            className="text-[12px] font-medium text-[#64748b] hover:text-[#0f172a] inline-flex items-center gap-1 transition-colors w-fit"
                        >
                            <ChevronLeft size={13} aria-hidden="true" />
                            {hasOwnedAccess ? 'Dashboard' : 'Back to directory'}
                        </Link>
                        <div className="flex flex-wrap items-center gap-2.5">
                            <h1 className="ent-page-title truncate">
                                {employee.firstName} {employee.lastName}
                            </h1>
                            <span className={`ent-badge capitalize ${employee.status === 'active' ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                                <span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden="true" />
                                {employee.status}
                            </span>
                            {isEditing && (
                                <span className="ent-badge ent-badge-warning">Editing profile</span>
                            )}
                        </div>
                        <p className="ent-page-subtitle">
                            {employee.position?.title || 'No role assigned'} · {employee.department?.name || 'No department'} ·{' '}
                            <span className="font-mono">{employee.employeeId}</span>
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        {!hasOwnedAccess && (
                            <button type="button" onClick={openDocModal} className="btn-secondary gap-1.5 whitespace-nowrap">
                                <FileText size={14} aria-hidden="true" /> Generate doc
                            </button>
                        )}
                        {canEditThisEmployee && !isEditing && (
                            <button
                                type="button"
                                onClick={() => {
                                    if (activeTab === 'documents') setActiveTab('overview');
                                    setIsEditing(true);
                                }}
                                className="btn-primary gap-1.5 whitespace-nowrap"
                            >
                                <Edit size={14} aria-hidden="true" /> Edit details
                            </button>
                        )}
                        {isEditing && (
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setIsEditing(false);
                                        loadData();
                                    }}
                                    className="btn-secondary whitespace-nowrap"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={handleSubmit}
                                    disabled={saving}
                                    className="btn-primary gap-1.5 whitespace-nowrap"
                                >
                                    {saving ? <LoadingSpinner size="sm" /> : <Save size={14} aria-hidden="true" />}
                                    {saving ? 'Saving…' : 'Save profile'}
                                </button>
                            </div>
                        )}
                    </div>
                </div>

                {/* Horizontal Segmented Navigation (Slide 06 — replaces vertical sidebar box) */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="ent-seg-tabs overflow-x-auto max-w-full" role="tablist" aria-label="Employee profile sections">
                        {[
                            { id: 'overview', label: 'Overview', icon: User },
                            { id: 'details', label: 'Financial & Statutory', icon: CreditCard },
                            { id: 'other', label: 'Employment & Skills', icon: Activity },
                            { id: 'documents', label: `Documents (${docs.length})`, icon: Shield },
                        ].map((tab) => {
                            const TabIcon = tab.icon;
                            return (
                                <button
                                    key={tab.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={activeTab === tab.id}
                                    data-active={activeTab === tab.id}
                                    onClick={() => setActiveTab(tab.id as any)}
                                    className="ent-seg-tab inline-flex items-center gap-1.5"
                                >
                                    <TabIcon size={13} aria-hidden="true" />
                                    {tab.label}
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* Slide 06 Profile Layout: Narrow Profile Card + Main Bento Workspace */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                    {/* Left Profile Identity Card (Slide 06 Contact Card) */}
                    <aside className="lg:col-span-4 xl:col-span-3 space-y-4">
                        <div className="ent-card p-5 bg-white/90">
                            <div className="flex flex-col items-center text-center">
                                <div className="h-14 w-14 rounded-full bg-[#111827] text-white flex items-center justify-center text-[17px] font-semibold shadow-[var(--shadow-jet)]">
                                    {employee.firstName.charAt(0)}
                                    {employee.lastName.charAt(0)}
                                </div>
                                <h2 className="text-[15.5px] font-semibold text-[#0f172a] mt-3 leading-snug">
                                    {employee.firstName} {employee.lastName}
                                </h2>
                                <p className="text-[12px] text-[#64748b] mt-0.5">
                                    {employee.position?.title || 'Team Member'}
                                </p>
                                <div className="mt-2.5 flex flex-wrap justify-center gap-1.5">
                                    <span className={`ent-badge capitalize ${employee.status === 'active' ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                                        {employee.status}
                                    </span>
                                    {employee.employmentType && (
                                        <span className="ent-badge ent-badge-neutral">{employee.employmentType}</span>
                                    )}
                                </div>

                                {/* 4 Quick Action Buttons Row */}
                                <div className="mt-4 pt-4 pb-1 border-t border-slate-900/[0.06] w-full flex items-center justify-center gap-2">
                                    {employee.email && (
                                        <a
                                            href={`mailto:${employee.email}`}
                                            className="w-9 h-9 rounded-lg border border-slate-900/[0.08] bg-white hover:bg-[#f8fafc] flex items-center justify-center text-[#334155] hover:text-[#0f172a] transition-colors"
                                            title={`Email ${employee.email}`}
                                            aria-label="Send email"
                                        >
                                            <Mail size={14} aria-hidden="true" />
                                        </a>
                                    )}
                                    {employee.phone && (
                                        <a
                                            href={`tel:${employee.phone}`}
                                            className="w-9 h-9 rounded-lg border border-slate-900/[0.08] bg-white hover:bg-[#f8fafc] flex items-center justify-center text-[#334155] hover:text-[#0f172a] transition-colors"
                                            title={`Call ${employee.phone}`}
                                            aria-label="Call employee"
                                        >
                                            <Phone size={14} aria-hidden="true" />
                                        </a>
                                    )}
                                    {!hasOwnedAccess && (
                                        <button
                                            type="button"
                                            onClick={openDocModal}
                                            className="w-9 h-9 rounded-lg border border-slate-900/[0.08] bg-white hover:bg-[#f8fafc] flex items-center justify-center text-[#334155] hover:text-[#0f172a] transition-colors"
                                            title="Generate document"
                                            aria-label="Generate document"
                                        >
                                            <FileText size={14} aria-hidden="true" />
                                        </button>
                                    )}
                                    {canEditThisEmployee && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (activeTab === 'documents') setActiveTab('overview');
                                                setIsEditing((v) => !v);
                                            }}
                                            className={`w-9 h-9 rounded-lg border flex items-center justify-center transition-colors ${
                                                isEditing
                                                    ? 'border-[#111827] bg-[#111827] text-white'
                                                    : 'border-slate-900/[0.08] bg-white hover:bg-[#f8fafc] text-[#334155] hover:text-[#0f172a]'
                                            }`}
                                            title={isEditing ? 'Exit edit mode' : 'Edit details'}
                                            aria-label="Toggle edit mode"
                                        >
                                            <Edit size={14} aria-hidden="true" />
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* Clean Hairline About Metadata */}
                            <div className="mt-4 pt-4 border-t border-slate-900/[0.06] space-y-2.5 text-[12px]">
                                <div className="text-[11px] font-semibold text-[#64748b]">About</div>
                                <div className="flex items-center gap-2.5 text-[#334155] min-w-0">
                                    <Hash size={13} className="text-[#94a3b8] shrink-0" aria-hidden="true" />
                                    <span className="font-mono font-medium text-[#0f172a] truncate">{employee.employeeId}</span>
                                </div>
                                <div className="flex items-center gap-2.5 text-[#334155] min-w-0">
                                    <Mail size={13} className="text-[#94a3b8] shrink-0" aria-hidden="true" />
                                    <span className="truncate" title={employee.email}>
                                        {employee.email || 'No email'}
                                    </span>
                                </div>
                                {employee.phone && (
                                    <div className="flex items-center gap-2.5 text-[#334155] min-w-0">
                                        <Phone size={13} className="text-[#94a3b8] shrink-0" aria-hidden="true" />
                                        <span className="tabular-nums truncate">{employee.phone}</span>
                                    </div>
                                )}
                                <div className="flex items-center gap-2.5 text-[#334155] min-w-0">
                                    <Building2 size={13} className="text-[#94a3b8] shrink-0" aria-hidden="true" />
                                    <span className="truncate">{employee.department?.name || 'Unassigned'}</span>
                                </div>
                                <div className="flex items-center gap-2.5 text-[#334155] min-w-0">
                                    <MapPin size={13} className="text-[#94a3b8] shrink-0" aria-hidden="true" />
                                    <span className="truncate">{employee.workLocation || 'Head Office'}</span>
                                </div>
                                <div className="flex items-center gap-2.5 text-[#334155] min-w-0">
                                    <Calendar size={13} className="text-[#94a3b8] shrink-0" aria-hidden="true" />
                                    <span className="tabular-nums truncate">
                                        {employee.dateOfJoining ? `Joined ${formatDate(employee.dateOfJoining)}` : 'Joining date not set'}
                                    </span>
                                </div>
                            </div>

                            {/* Tags / Skills strip */}
                            <div className="mt-4 pt-4 border-t border-slate-900/[0.06] flex flex-wrap gap-1.5">
                                {employee.userId && (
                                    <span className={`ent-badge ${employee.user?.isActive !== false ? 'ent-badge-info' : 'ent-badge-danger'}`}>
                                        {employee.user?.isActive !== false ? 'Portal active' : 'Portal disabled'}
                                    </span>
                                )}
                                {skillTags.slice(0, 4).map((tag) => (
                                    <span key={tag} className="ent-badge ent-badge-neutral">
                                        {tag}
                                    </span>
                                ))}
                            </div>
                        </div>
                    </aside>

                    {/* Right Main Bento Workspace */}
                    <div className="lg:col-span-8 xl:col-span-9 space-y-5 min-w-0">
                        {activeTab === 'documents' ? (
                            <div className="ent-card p-6 space-y-5 animate-fade-in">
                                <div className="flex flex-wrap justify-between items-center gap-4">
                                    <div className="flex items-center gap-3">
                                        <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                            <Shield size={17} aria-hidden="true" />
                                        </div>
                                        <div>
                                            <h3 className="text-[15px] font-semibold text-[#0f172a]">Employee documents</h3>
                                            <p className="text-[12px] text-[#64748b]">Upload, review, and track signed copies</p>
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2.5">
                                        <div className="w-48">
                                            <CustomSelect
                                                options={[
                                                    { label: 'General document', value: 'General' },
                                                    { label: 'Employee info form', value: 'Employee Information Form' },
                                                    { label: 'Doc submission form', value: 'Document Submission Form' },
                                                    { label: 'KYC / ID proof', value: 'KYC' },
                                                    { label: 'Offer / contract', value: 'Contract' },
                                                ]}
                                                value={uploadCategory}
                                                onChange={setUploadCategory}
                                            />
                                        </div>
                                        <div className="relative">
                                            <input type="file" onChange={handleFileUpload} className="sr-only" id="file-upload" disabled={uploading} />
                                            <label htmlFor="file-upload" className={`btn-primary h-9 cursor-pointer gap-1.5 ${uploading ? 'opacity-50' : ''}`}>
                                                {uploading ? <LoadingSpinner size="sm" /> : <UploadCloud size={14} aria-hidden="true" />}
                                                {uploading ? 'Uploading…' : 'Upload document'}
                                            </label>
                                        </div>
                                    </div>
                                </div>

                                {docs.length > 0 ? (
                                    <div className="rounded-xl border border-slate-900/[0.06] overflow-hidden bg-white/60">
                                        <div className="ent-table-container">
                                            <table className="ent-table">
                                                <thead>
                                                    <tr>
                                                        <th className="text-left">Document</th>
                                                        <th className="text-left">Category &amp; date</th>
                                                        <th className="text-left">Status</th>
                                                        <th className="text-left">File</th>
                                                        <th className="text-left">Signed copy</th>
                                                        <th className="text-right">Actions</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {docs.map((doc: Document) => (
                                                        <tr key={doc.id}>
                                                            <td>
                                                                <div className="flex items-center gap-2.5">
                                                                    <div className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                                                        <FileText size={14} aria-hidden="true" />
                                                                    </div>
                                                                    <span className="text-[13px] font-medium text-[#0f172a]">{doc.name}</span>
                                                                </div>
                                                            </td>
                                                            <td>
                                                                <div className="flex flex-col">
                                                                    <span className="text-[12.5px] font-medium text-[#334155]">{doc.type}</span>
                                                                    <span className="text-[11px] text-[#64748b]">{formatDate(doc.createdAt)}</span>
                                                                </div>
                                                            </td>
                                                            <td>
                                                                <span
                                                                    className={`ent-badge capitalize ${
                                                                        doc.status === 'approved'
                                                                            ? 'ent-badge-success'
                                                                            : doc.status === 'rejected'
                                                                                ? 'ent-badge-danger'
                                                                                : doc.status === 'submitted'
                                                                                    ? 'ent-badge-info'
                                                                                    : doc.status === 'pending_signature'
                                                                                        ? 'ent-badge-warning'
                                                                                        : 'ent-badge-neutral'
                                                                    }`}
                                                                >
                                                                    {doc.status === 'approved' && <CheckCircle2 size={11} />}
                                                                    {doc.status === 'rejected' && <XCircle size={11} />}
                                                                    {doc.status === 'pending_signature' && <FileSignature size={11} />}
                                                                    {doc.status === 'submitted' && <Clock size={11} />}
                                                                    {doc.status?.replace('_', ' ') || 'Draft'}
                                                                </span>
                                                                {doc.rejectionReason && (
                                                                    <p className="text-[11px] text-[#be123c] mt-1 max-w-[160px] leading-snug">
                                                                        Reason: {doc.rejectionReason}
                                                                    </p>
                                                                )}
                                                            </td>
                                                            <td>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => window.open(resolveUrl(doc.filePath), '_blank')}
                                                                    className="w-8 h-8 rounded-full flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-white transition-colors"
                                                                    title="Download"
                                                                >
                                                                    <Download size={14} />
                                                                </button>
                                                            </td>
                                                            <td>
                                                                {doc.workflowType === 'signature_required' ? (
                                                                    doc.signedFilePath ? (
                                                                        <div className="flex items-center gap-2">
                                                                            <a
                                                                                href={
                                                                                    doc.signedFilePath?.startsWith('data:')
                                                                                        ? doc.signedFilePath
                                                                                        : resolveUrl(doc.signedFilePath)
                                                                                }
                                                                                target="_blank"
                                                                                rel="noopener noreferrer"
                                                                                className="text-[#1d4ed8] hover:underline text-[12px] font-medium flex items-center gap-1"
                                                                            >
                                                                                <FileSignature size={12} /> View signed
                                                                            </a>
                                                                            {(doc.status === 'rejected' || doc.status === 'pending_signature') && isOwnProfile && (
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => {
                                                                                        const input = document.getElementById('signed-upload-input');
                                                                                        if (input) {
                                                                                            input.setAttribute('data-doc-id', doc.id);
                                                                                            input.click();
                                                                                        }
                                                                                    }}
                                                                                    className="w-7 h-7 rounded-full flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-white"
                                                                                    title="Re-upload"
                                                                                >
                                                                                    <UploadCloud size={14} />
                                                                                </button>
                                                                            )}
                                                                        </div>
                                                                    ) : ((doc.status === 'pending_signature' || doc.status === 'rejected') && (isOwnProfile || canManageDocs)) ||
                                                                      (doc.status === 'approved' && canManageDocs) ? (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                const input = document.getElementById('signed-upload-input');
                                                                                if (input) {
                                                                                    input.setAttribute('data-doc-id', doc.id);
                                                                                    input.click();
                                                                                }
                                                                            }}
                                                                            className="btn-primary h-7 px-3 text-[11px] gap-1"
                                                                        >
                                                                            <UploadCloud size={11} /> Upload signed
                                                                        </button>
                                                                    ) : (
                                                                        <span className="text-[#94a3b8] text-[12px]">Not uploaded</span>
                                                                    )
                                                                ) : (
                                                                    <span className="text-[#94a3b8] text-[12px]">Direct review</span>
                                                                )}
                                                            </td>
                                                            <td className="text-right">
                                                                <div className="flex justify-end gap-1">
                                                                    {(doc.status === 'draft' ||
                                                                        (doc.status === 'submitted' && doc.workflowType === 'signature_required')) &&
                                                                        !isOwnProfile &&
                                                                        canManageDocs && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => handlePublishDocument(doc.id)}
                                                                                className="w-8 h-8 rounded-full flex items-center justify-center text-[#1d4ed8] hover:bg-[#e8f2ff] transition-colors"
                                                                                title={doc.status === 'draft' ? 'Publish to employee' : 'Send for signature'}
                                                                            >
                                                                                <Send size={14} />
                                                                            </button>
                                                                        )}
                                                                    {!isOwnProfile &&
                                                                        canEdit &&
                                                                        doc.status !== 'draft' &&
                                                                        doc.status !== 'pending_signature' &&
                                                                        !(doc.status === 'submitted' && doc.workflowType === 'signature_required') && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={(e) => {
                                                                                    e.preventDefault();
                                                                                    e.stopPropagation();
                                                                                    setReviewModal({ isOpen: true, docId: doc.id, docName: doc.name });
                                                                                }}
                                                                                className="w-8 h-8 rounded-full flex items-center justify-center text-[#15803d] hover:bg-[#e6f7ee] transition-colors"
                                                                                title="Review"
                                                                            >
                                                                                <CheckCircle2 size={14} />
                                                                            </button>
                                                                        )}
                                                                    {!isOwnProfile && canManageDocs && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={async () => {
                                                                                try {
                                                                                    const newType =
                                                                                        doc.workflowType === 'signature_required'
                                                                                            ? 'standard'
                                                                                            : 'signature_required';
                                                                                    await api.patch(`/documents/${doc.id}`, { workflowType: newType });
                                                                                    toast.success(
                                                                                        `Workflow changed to ${
                                                                                            newType === 'signature_required'
                                                                                                ? 'Signature Required'
                                                                                                : 'Direct Review'
                                                                                        }`
                                                                                    );
                                                                                    loadData();
                                                                                } catch (err: any) {
                                                                                    toast.error(err.response?.data?.error || 'Failed to update');
                                                                                }
                                                                            }}
                                                                            className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                                                                                doc.workflowType === 'signature_required'
                                                                                    ? 'text-[#c2410c] hover:bg-[#fff2e5]'
                                                                                    : 'text-[#64748b] hover:bg-white'
                                                                            }`}
                                                                            title={
                                                                                doc.workflowType === 'signature_required'
                                                                                    ? 'Switch to direct review'
                                                                                    : 'Require signed copy'
                                                                            }
                                                                        >
                                                                            <FileSignature size={14} />
                                                                        </button>
                                                                    )}
                                                                    {(canEdit || (isOwnProfile && ['draft', 'rejected', 'submitted'].includes(doc.status || ''))) && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={(e) => {
                                                                                e.preventDefault();
                                                                                e.stopPropagation();
                                                                                setDeleteDialog({ isOpen: true, docId: doc.id });
                                                                            }}
                                                                            className="w-8 h-8 rounded-full flex items-center justify-center text-[#94a3b8] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                                                            title="Delete"
                                                                        >
                                                                            <Trash2 size={14} />
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="text-center py-14 border border-dashed border-slate-900/[0.12] rounded-xl bg-[#f8fafc]/60">
                                        <Shield size={30} className="mx-auto text-[#cbd5e1] mb-2.5" aria-hidden="true" />
                                        <p className="text-[13px] font-medium text-[#0f172a]">No documents uploaded yet</p>
                                        <p className="text-[12px] text-[#64748b] mt-1">Upload an employee file above or generate a template document.</p>
                                    </div>
                                )}
                            </div>
                        ) : (
                            <form onSubmit={handleSubmit} className="space-y-5">
                                {activeTab === 'overview' && (
                                    <>
                                        {/* Top 4 Micro-Chart KPI Bento Strip (Slide 06) */}
                                        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
                                            <MicroBentoCard
                                                label="Employee code"
                                                value={<span className="font-mono">{employee.employeeId}</span>}
                                                sublabel={employee.employmentType || 'Full time'}
                                                badge={employee.status}
                                                badgeTone={employee.status === 'active' ? 'success' : 'neutral'}
                                                highlight
                                            />
                                            <MicroBentoCard
                                                label="Service tenure"
                                                value={tenure.value}
                                                sublabel={tenure.sublabel}
                                                visual="bars"
                                            />
                                            <MicroBentoCard
                                                label="Portal access"
                                                value={employee.userId ? (employee.user?.isActive !== false ? 'Active' : 'Disabled') : 'Not linked'}
                                                sublabel={assignedRoleName || 'No portal role'}
                                                visual="ring"
                                                progress={employee.userId && employee.user?.isActive !== false ? 100 : 15}
                                            />
                                            <MicroBentoCard
                                                label="Documents"
                                                value={`${docs.length} ${docs.length === 1 ? 'file' : 'files'}`}
                                                sublabel={`${approvedDocsCount} approved`}
                                                visual="progress"
                                                progress={docsProgress}
                                            />
                                        </div>

                                        {!isEditing ? (
                                            /* READ VIEW: Clean hairline Key-Value grids — ZERO disabled inputs */
                                            <div className="space-y-5 animate-fade-in">
                                                <div className="ent-card p-5 space-y-4">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <h3 className="text-[14.5px] font-semibold text-[#0f172a]">Personal information</h3>
                                                        <span className="text-[11.5px] text-[#64748b]">Identity &amp; contact</span>
                                                    </div>
                                                    <InfoGrid columns={2}>
                                                        <InfoField label="Full name" value={`${employee.firstName} ${employee.lastName}`} />
                                                        <InfoField label="Work email" value={employee.email} />
                                                        <InfoField label="Phone" value={employee.phone} valueClassName="tabular-nums" />
                                                        <InfoField label="Gender" value={employee.gender} />
                                                        <InfoField
                                                            label="Date of birth"
                                                            value={employee.dateOfBirth ? formatDate(employee.dateOfBirth) : null}
                                                            valueClassName="tabular-nums"
                                                        />
                                                        <InfoField label="Blood group" value={employee.bloodGroup} />
                                                    </InfoGrid>
                                                </div>

                                                <div className="ent-card p-5 space-y-4">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <h3 className="text-[14.5px] font-semibold text-[#0f172a]">Organization &amp; role details</h3>
                                                        <span className="text-[11.5px] text-[#64748b]">Assignment &amp; timeline</span>
                                                    </div>
                                                    <InfoGrid columns={2}>
                                                        <InfoField label="Department" value={employee.department?.name || 'Unassigned'} />
                                                        <InfoField label="Role / designation" value={employee.position?.title || 'Unassigned'} />
                                                        <InfoField
                                                            label="Joining date"
                                                            value={employee.dateOfJoining ? formatDate(employee.dateOfJoining) : null}
                                                            valueClassName="tabular-nums"
                                                        />
                                                        <InfoField
                                                            label="Exit date"
                                                            value={employee.exitDate ? formatDate(employee.exitDate) : 'Active service'}
                                                            valueClassName="tabular-nums"
                                                        />
                                                        <InfoField label="Work location" value={employee.workLocation || 'Head Office'} />
                                                        <InfoField label="Professional tax state" value={employee.ptState} />
                                                    </InfoGrid>
                                                </div>

                                                <div className="ent-card p-5 flex flex-wrap items-center justify-between gap-4">
                                                    <div className="flex items-center gap-3.5 min-w-0">
                                                        <div
                                                            className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                                                                employee.userId ? 'bg-[#111827] text-white' : 'bg-[#eef2f6] text-[#64748b]'
                                                            }`}
                                                        >
                                                            <Shield size={17} aria-hidden="true" />
                                                        </div>
                                                        <div className="min-w-0">
                                                            <div className="flex flex-wrap items-center gap-2">
                                                                <h3 className="text-[14px] font-semibold text-[#0f172a]">Portal &amp; ERP login access</h3>
                                                                {employee.userId ? (
                                                                    <span
                                                                        className={`ent-badge ${
                                                                            employee.user?.isActive !== false ? 'ent-badge-success' : 'ent-badge-danger'
                                                                        }`}
                                                                    >
                                                                        {employee.user?.isActive !== false ? 'Account active' : 'Account disabled'}
                                                                    </span>
                                                                ) : (
                                                                    <span className="ent-badge ent-badge-neutral">Not provisioned</span>
                                                                )}
                                                            </div>
                                                            <p className="text-[12px] text-[#64748b] mt-0.5 truncate">
                                                                {employee.userId
                                                                    ? `Login: ${employee.email} · Role: ${assignedRoleName || 'Standard'}`
                                                                    : 'Enable Edit details to provision portal login access for this employee.'}
                                                            </p>
                                                        </div>
                                                    </div>
                                                    {canEditThisEmployee && (
                                                        <button
                                                            type="button"
                                                            onClick={() => setIsEditing(true)}
                                                            className="btn-secondary h-8 px-3 text-[12px] whitespace-nowrap"
                                                        >
                                                            Manage access
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        ) : (
                                            /* EDIT VIEW: Clean form controls when actively editing */
                                            <div className="ent-card p-6 space-y-6 animate-fade-in">
                                                <div>
                                                    <h3 className="text-[15px] font-semibold text-[#0f172a] border-b border-slate-900/[0.06] pb-2.5 mb-4">
                                                        Personal information
                                                    </h3>
                                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                        <div className="ent-form-group">
                                                            <label className="ent-label">First name</label>
                                                            <input
                                                                type="text"
                                                                value={formData.firstName}
                                                                onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                                                                className="ent-input h-10"
                                                            />
                                                        </div>
                                                        <div className="ent-form-group">
                                                            <label className="ent-label">Last name</label>
                                                            <input
                                                                type="text"
                                                                value={formData.lastName}
                                                                onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                                                                className="ent-input h-10"
                                                            />
                                                        </div>
                                                        <div className="ent-form-group">
                                                            <label className="ent-label">Work email</label>
                                                            <div className="relative">
                                                                <Mail size={14} className="absolute left-3.5 top-3 text-[#64748b]" />
                                                                <input
                                                                    type="email"
                                                                    value={formData.email}
                                                                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                                                                    className="ent-input h-10 pl-10"
                                                                />
                                                            </div>
                                                        </div>
                                                        <div className="ent-form-group">
                                                            <label className="ent-label">Phone</label>
                                                            <div className="relative">
                                                                <Phone size={14} className="absolute left-3.5 top-3 text-[#64748b]" />
                                                                <input
                                                                    type="tel"
                                                                    value={formData.phone}
                                                                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                                                                    className="ent-input h-10 pl-10"
                                                                />
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>

                                                <div>
                                                    <h3 className="text-[15px] font-semibold text-[#0f172a] border-b border-slate-900/[0.06] pb-2.5 mb-4">
                                                        Role &amp; personal details
                                                    </h3>
                                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                        <div className="ent-form-group">
                                                            <label className="ent-label">Joining date</label>
                                                            <input
                                                                type="date"
                                                                value={formData.dateOfJoining}
                                                                onChange={(e) => setFormData({ ...formData, dateOfJoining: e.target.value })}
                                                                className="ent-input h-10"
                                                            />
                                                        </div>
                                                        <div className="ent-form-group">
                                                            <label className="ent-label">Department</label>
                                                            <CustomSelect
                                                                options={[
                                                                    { label: 'Select department', value: '' },
                                                                    ...departments.map((dept) => ({ label: dept.name, value: dept.id })),
                                                                ]}
                                                                value={formData.departmentId}
                                                                onChange={(val) => setFormData({ ...formData, departmentId: val })}
                                                                className="w-full"
                                                            />
                                                        </div>
                                                        <div className="ent-form-group">
                                                            <label className="ent-label">Role</label>
                                                            <CustomSelect
                                                                disabled={!formData.departmentId}
                                                                options={[
                                                                    { label: 'Select role', value: '' },
                                                                    ...positions.map((pos) => ({ label: pos.title, value: pos.id })),
                                                                ]}
                                                                value={formData.positionId}
                                                                onChange={(val) => setFormData({ ...formData, positionId: val })}
                                                                className="w-full"
                                                            />
                                                        </div>
                                                        <div className="ent-form-group">
                                                            <label className="ent-label">Status</label>
                                                            <CustomSelect
                                                                options={[
                                                                    { label: 'Active', value: 'active' },
                                                                    { label: 'Inactive', value: 'inactive' },
                                                                    { label: 'On leave', value: 'on-leave' },
                                                                    { label: 'Terminated', value: 'terminated' },
                                                                ]}
                                                                value={formData.status}
                                                                onChange={(val) => setFormData({ ...formData, status: val })}
                                                                className="w-full"
                                                            />
                                                        </div>
                                                        <div className="ent-form-group">
                                                            <label className="ent-label">Exit date</label>
                                                            <input
                                                                type="date"
                                                                value={formData.exitDate || ''}
                                                                onChange={(e) => setFormData({ ...formData, exitDate: e.target.value })}
                                                                className="ent-input h-10"
                                                            />
                                                        </div>
                                                        <div className="ent-form-group">
                                                            <label className="ent-label">Gender</label>
                                                            <CustomSelect
                                                                options={[
                                                                    { label: 'Select gender', value: '' },
                                                                    { label: 'Male', value: 'Male' },
                                                                    { label: 'Female', value: 'Female' },
                                                                    { label: 'Other', value: 'Other' },
                                                                ]}
                                                                value={formData.gender}
                                                                onChange={(val) => setFormData({ ...formData, gender: val })}
                                                                className="w-full"
                                                            />
                                                        </div>
                                                        <div className="ent-form-group">
                                                            <label className="ent-label">Date of birth</label>
                                                            <input
                                                                type="date"
                                                                value={formData.dateOfBirth}
                                                                onChange={(e) => setFormData({ ...formData, dateOfBirth: e.target.value })}
                                                                className="ent-input h-10"
                                                            />
                                                        </div>
                                                    </div>

                                                    <div className="pt-5 mt-5 border-t border-slate-900/[0.06] space-y-4">
                                                        <div className="flex items-center justify-between gap-3">
                                                            <div>
                                                                <h4 className="text-[14px] font-semibold text-[#0f172a]">Portal access</h4>
                                                                <p className="text-[12px] text-[#64748b]">
                                                                    {employee.userId ? 'Update credentials or login role' : 'Provision login credentials'}
                                                                </p>
                                                            </div>
                                                            {!employee.userId && (
                                                                <Switch
                                                                    checked={Boolean(formData.createAccount)}
                                                                    onCheckedChange={(checked) => setFormData({ ...formData, createAccount: checked })}
                                                                />
                                                            )}
                                                        </div>

                                                        {(formData.createAccount || employee.userId) && (
                                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                                <div className="ent-form-group">
                                                                    <label className="ent-label">
                                                                        {employee.userId ? 'Reset password' : 'Password'}
                                                                        {!employee.userId && <span className="text-[#e11d48]"> *</span>}
                                                                    </label>
                                                                    <input
                                                                        type="text"
                                                                        value={formData.password}
                                                                        onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                                                                        className="ent-input h-10"
                                                                        placeholder={employee.userId ? 'Leave blank to keep current' : 'Set initial password'}
                                                                    />
                                                                </div>
                                                                <div className="ent-form-group">
                                                                    <label className="ent-label">
                                                                        Authorization role <span className="text-[#e11d48]">*</span>
                                                                    </label>
                                                                    <CustomSelect
                                                                        value={formData.roleId}
                                                                        onChange={(val) => setFormData({ ...formData, roleId: val })}
                                                                        options={[
                                                                            { label: 'Select role', value: '' },
                                                                            ...roles.map((role) => ({ label: role.name, value: role.id })),
                                                                        ]}
                                                                        placeholder="Select role"
                                                                        className="w-full"
                                                                    />
                                                                </div>
                                                                {employee.userId && (
                                                                    <div className="ent-form-group">
                                                                        <label className="ent-label">Account status</label>
                                                                        <CustomSelect
                                                                            value={formData.portalActive ? 'true' : 'false'}
                                                                            onChange={(val) => setFormData({ ...formData, portalActive: val === 'true' })}
                                                                            options={[
                                                                                { label: 'Enabled / Active', value: 'true' },
                                                                                { label: 'Disabled / Locked', value: 'false' },
                                                                            ]}
                                                                            className="w-full"
                                                                        />
                                                                    </div>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                    </>
                                )}

                                {activeTab === 'details' && (
                                    !isEditing ? (
                                        <div className="space-y-5 animate-fade-in">
                                            <div className="ent-card p-5 space-y-4">
                                                <h3 className="text-[14.5px] font-semibold text-[#0f172a]">Banking &amp; tax details</h3>
                                                <InfoGrid columns={2}>
                                                    <InfoField label="Bank name" value={employee.bankName} />
                                                    <InfoField label="Account number" value={employee.accountNumber} valueClassName="font-mono tabular-nums" />
                                                    <InfoField label="IFSC code" value={employee.ifscCode} valueClassName="font-mono uppercase" />
                                                    <InfoField label="PAN number" value={employee.panNumber} valueClassName="font-mono uppercase" />
                                                    <InfoField label="Aadhaar number" value={employee.aadhaarNumber} valueClassName="font-mono tabular-nums" />
                                                    <InfoField label="Professional tax state" value={employee.ptState} />
                                                </InfoGrid>
                                            </div>

                                            <div className="ent-card p-5 space-y-4">
                                                <h3 className="text-[14.5px] font-semibold text-[#0f172a]">Addresses</h3>
                                                <InfoGrid columns={2}>
                                                    <InfoField label="Current address" value={employee.currentAddress} />
                                                    <InfoField label="Permanent address" value={employee.permanentAddress} />
                                                </InfoGrid>
                                            </div>

                                            <div className="ent-card p-5 space-y-4">
                                                <h3 className="text-[14.5px] font-semibold text-[#0f172a]">Statutory &amp; residency</h3>
                                                <InfoGrid columns={3}>
                                                    <InfoField label="Nationality" value={countryName} />
                                                    <InfoField label="Residency status" value={employee.residencyStatus} valueClassName="capitalize" />
                                                    <InfoField
                                                        label="Residency start"
                                                        value={employee.residencyStartDate ? formatDate(employee.residencyStartDate) : null}
                                                        valueClassName="tabular-nums"
                                                    />
                                                </InfoGrid>
                                                {statutoryRows.length > 0 && (
                                                    <InfoGrid columns={2}>
                                                        {statutoryRows.map((row, idx) => (
                                                            <InfoField
                                                                key={`${row.key}-${idx}`}
                                                                label={row.key || 'Identifier'}
                                                                value={row.value}
                                                                valueClassName="font-mono"
                                                            />
                                                        ))}
                                                    </InfoGrid>
                                                )}
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="ent-card p-6 animate-fade-in space-y-7">
                                            <section>
                                                <h3 className="text-[15px] font-semibold text-[#0f172a] border-b border-slate-900/[0.06] pb-2.5 mb-4">
                                                    Banking &amp; tax details
                                                </h3>
                                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                    <div className="ent-form-group">
                                                        <label className="ent-label">Bank name</label>
                                                        <input type="text" value={formData.bankName} onChange={(e) => setFormData({ ...formData, bankName: e.target.value })} className="ent-input h-10" />
                                                    </div>
                                                    <div className="ent-form-group">
                                                        <label className="ent-label">Account number</label>
                                                        <input type="text" value={formData.accountNumber} onChange={(e) => setFormData({ ...formData, accountNumber: e.target.value })} className="ent-input h-10" />
                                                    </div>
                                                    <div className="ent-form-group">
                                                        <label className="ent-label">IFSC code</label>
                                                        <input type="text" value={formData.ifscCode} onChange={(e) => setFormData({ ...formData, ifscCode: e.target.value })} className="ent-input h-10 font-mono" />
                                                    </div>
                                                    <div className="ent-form-group">
                                                        <label className="ent-label">PAN number</label>
                                                        <input type="text" value={formData.panNumber} onChange={(e) => setFormData({ ...formData, panNumber: e.target.value })} className="ent-input h-10 font-mono" />
                                                    </div>
                                                    <div className="ent-form-group">
                                                        <label className="ent-label">Aadhaar number</label>
                                                        <input type="text" value={formData.aadhaarNumber} onChange={(e) => setFormData({ ...formData, aadhaarNumber: e.target.value })} className="ent-input h-10 font-mono" />
                                                    </div>
                                                    <div className="ent-form-group">
                                                        <label className="ent-label">Professional tax state</label>
                                                        <CustomSelect
                                                            options={[
                                                                { label: 'Maharashtra', value: 'Maharashtra' },
                                                                { label: 'Madhya Pradesh', value: 'Madhya Pradesh' },
                                                                { label: 'Karnataka', value: 'Karnataka' },
                                                                { label: 'Gujarat', value: 'Gujarat' },
                                                                { label: 'Tamil Nadu', value: 'Tamil Nadu' },
                                                                { label: 'West Bengal', value: 'West Bengal' },
                                                                { label: 'Telangana', value: 'Telangana' },
                                                                { label: 'Andhra Pradesh', value: 'Andhra Pradesh' },
                                                                { label: 'Delhi', value: 'Delhi' },
                                                                { label: 'Other', value: 'Other' },
                                                            ]}
                                                            value={formData.ptState}
                                                            onChange={(val) => setFormData({ ...formData, ptState: val })}
                                                            className="w-full"
                                                        />
                                                    </div>
                                                </div>
                                            </section>

                                            <section>
                                                <h3 className="text-[15px] font-semibold text-[#0f172a] border-b border-slate-900/[0.06] pb-2.5 mb-4">Addresses</h3>
                                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                    <div className="ent-form-group">
                                                        <label className="ent-label">Current address</label>
                                                        <textarea rows={2} value={formData.currentAddress} onChange={(e) => setFormData({ ...formData, currentAddress: e.target.value })} className="ent-textarea resize-none" />
                                                    </div>
                                                    <div className="ent-form-group">
                                                        <label className="ent-label">Permanent address</label>
                                                        <textarea rows={2} value={formData.permanentAddress} onChange={(e) => setFormData({ ...formData, permanentAddress: e.target.value })} className="ent-textarea resize-none" />
                                                    </div>
                                                </div>
                                            </section>

                                            <section>
                                                <h3 className="text-[15px] font-semibold text-[#0f172a] border-b border-slate-900/[0.06] pb-2.5 mb-4">
                                                    Statutory &amp; residency
                                                </h3>
                                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-5">
                                                    <div className="ent-form-group">
                                                        <label className="ent-label">Nationality</label>
                                                        <CustomSelect
                                                            value={formData.nationality}
                                                            onChange={(val) => setFormData({ ...formData, nationality: val })}
                                                            options={countries.map((c) => ({ label: `${c.name} (${c.code})`, value: c.code }))}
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
                                                                { label: 'Foreign national', value: 'foreign' },
                                                            ]}
                                                            placeholder="Select residency status"
                                                            ariaLabel="Residency status"
                                                            className="w-full"
                                                        />
                                                    </div>
                                                    <div className="ent-form-group">
                                                        <label className="ent-label" htmlFor="residency-start-date">
                                                            Residency start date
                                                        </label>
                                                        <input
                                                            id="residency-start-date"
                                                            type="date"
                                                            value={formData.residencyStartDate}
                                                            onChange={(e) => setFormData({ ...formData, residencyStartDate: e.target.value })}
                                                            className="ent-input h-10"
                                                        />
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
                                                    helperText="Masked values are kept unless replaced"
                                                />
                                            </section>
                                        </div>
                                    )
                                )}

                                {activeTab === 'other' && (
                                    !isEditing ? (
                                        <div className="ent-card p-5 space-y-5 animate-fade-in">
                                            <h3 className="text-[14.5px] font-semibold text-[#0f172a]">Employment &amp; skills</h3>
                                            <InfoGrid columns={2}>
                                                <InfoField label="Employment type" value={employee.employmentType} />
                                                <InfoField
                                                    label="Hourly rate"
                                                    value={employee.hourlyRate ? String(employee.hourlyRate) : null}
                                                    valueClassName="tabular-nums"
                                                />
                                                <InfoField
                                                    label="Probation end date"
                                                    value={employee.probationEndDate ? formatDate(employee.probationEndDate) : null}
                                                    valueClassName="tabular-nums"
                                                />
                                                <InfoField label="Slack member ID" value={employee.slackMemberId} valueClassName="font-mono" />
                                            </InfoGrid>
                                            <div>
                                                <div className="text-[12px] font-medium text-[#64748b] mb-2">Skills</div>
                                                {skillTags.length > 0 ? (
                                                    <div className="flex flex-wrap gap-1.5">
                                                        {skillTags.map((tag) => (
                                                            <span key={tag} className="ent-badge ent-badge-info">
                                                                {tag}
                                                            </span>
                                                        ))}
                                                    </div>
                                                ) : (
                                                    <p className="text-[12.5px] text-[#94a3b8]">No skills recorded yet.</p>
                                                )}
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="ent-card p-6 animate-fade-in grid grid-cols-1 md:grid-cols-2 gap-4">
                                            <div className="ent-form-group">
                                                <label className="ent-label">Employment type</label>
                                                <CustomSelect
                                                    options={[
                                                        { label: 'Select type', value: '' },
                                                        { label: 'Full time', value: 'Full Time' },
                                                        { label: 'Part time', value: 'Part Time' },
                                                        { label: 'Contract', value: 'Contract' },
                                                        { label: 'Internship', value: 'Internship' },
                                                    ]}
                                                    value={formData.employmentType}
                                                    onChange={(val) => setFormData({ ...formData, employmentType: val })}
                                                    className="w-full"
                                                />
                                            </div>
                                            <div className="ent-form-group">
                                                <label className="ent-label">Hourly rate</label>
                                                <input
                                                    type="number"
                                                    value={formData.hourlyRate}
                                                    onChange={(e) => setFormData({ ...formData, hourlyRate: e.target.value })}
                                                    className="ent-input h-10"
                                                />
                                            </div>
                                            <div className="md:col-span-2 ent-form-group">
                                                <label className="ent-label">Skills</label>
                                                <input
                                                    type="text"
                                                    value={formData.skills}
                                                    onChange={(e) => setFormData({ ...formData, skills: e.target.value })}
                                                    className="ent-input h-10"
                                                    placeholder="e.g. React, Python, Cloud Architecture"
                                                />
                                            </div>
                                            <div className="ent-form-group">
                                                <label className="ent-label">Probation end date</label>
                                                <input
                                                    type="date"
                                                    value={formData.probationEndDate}
                                                    onChange={(e) => setFormData({ ...formData, probationEndDate: e.target.value })}
                                                    className="ent-input h-10"
                                                />
                                            </div>
                                            <div className="ent-form-group">
                                                <label className="ent-label">Slack member ID</label>
                                                <input
                                                    type="text"
                                                    value={formData.slackMemberId}
                                                    onChange={(e) => setFormData({ ...formData, slackMemberId: e.target.value })}
                                                    className="ent-input h-10 font-mono"
                                                />
                                            </div>
                                        </div>
                                    )
                                )}
                            </form>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
