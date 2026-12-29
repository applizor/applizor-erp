'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter, useParams } from 'next/navigation';
import Link from 'next/link';
import {
    Trash2, Edit, Calendar, Phone, Mail, Clock, ArrowLeft,
    CheckCircle, Plus, UserPlus, Globe, FileText, Tag, Activity, Briefcase, Building2, Send, MessageSquare
} from 'lucide-react';
import { useConfirm } from '@/context/ConfirmationContext';
import api from '@/lib/api';
import { dealsApi } from '@/lib/api/deals';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import { PermissionGuard } from '@/components/PermissionGuard';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useCurrency } from '@/context/CurrencyContext';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import {
    StageStepper,
    MicroBentoCard,
    NextBestStepCard,
    InfoGrid,
    InfoField,
    type StageStep,
} from '@/components/ui/DetailBentoPrimitives';
import { formatDate, formatDateTime } from '@/lib/format';

const LEAD_STAGES: StageStep[] = [
    { key: 'new', label: 'New' },
    { key: 'contacted', label: 'Contacted' },
    { key: 'qualified', label: 'Qualified' },
    { key: 'proposal', label: 'Proposal' },
    { key: 'negotiation', label: 'Negotiation' },
    { key: 'won', label: 'Won' },
];

type FeedFilter = 'all' | 'call_meeting' | 'email' | 'note';

export default function LeadDetailPage() {
    const router = useRouter();
    const params = useParams();
    const toast = useToast();
    const { can } = usePermission();
    const { formatCurrency } = useCurrency();
    const { confirm } = useConfirm();

    const [lead, setLead] = useState<any>(null);
    const [activities, setActivities] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [deleteDialog, setDeleteDialog] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [converting, setConverting] = useState(false);
    const [convertDialog, setConvertDialog] = useState(false);
    const [convertingToDeal, setConvertingToDeal] = useState(false);
    const [dealConvertDialog, setDealConvertDialog] = useState(false);
    const [updatingStage, setUpdatingStage] = useState(false);
    const [showActivityModal, setShowActivityModal] = useState(false);
    const [savingActivity, setSavingActivity] = useState(false);
    const [reengaging, setReengaging] = useState(false);
    const [editingActivity, setEditingActivity] = useState<any>(null);

    // Slide 05 interactive feed tabs & inline quick composer
    const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
    const [quickType, setQuickType] = useState<'note' | 'call' | 'email' | 'meeting'>('note');
    const [quickDraft, setQuickDraft] = useState('');
    const [postingQuick, setPostingQuick] = useState(false);

    const [activityForm, setActivityForm] = useState({
        type: 'call',
        title: '',
        description: '',
        scheduledAt: '',
        dueDate: '',
        status: 'pending',
        outcome: '',
    });

    const [outcomeModal, setOutcomeModal] = useState({
        isOpen: false,
        activityId: '',
        outcome: '',
    });

    useEffect(() => {
        if (params.id) {
            loadLead(params.id as string);
            loadActivities(params.id as string);
        }
    }, [params.id]);

    const loadLead = async (id: string) => {
        try {
            const response = await api.get(`/leads/${id}`);
            const leadData = response.data.lead || response.data;
            setLead(leadData);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to load lead');
            router.push('/leads/list');
        } finally {
            setLoading(false);
        }
    };

    const loadActivities = async (id: string) => {
        try {
            const response = await api.get(`/leads/${id}/activities`);
            setActivities(response.data.activities || []);
        } catch (error) {
            console.error('Failed to load activities', error);
        }
    };

    const handleStageChange = async (nextStage: string) => {
        if (!lead || !can('Lead', 'update') || nextStage === lead.status) return;
        setUpdatingStage(true);
        try {
            await api.put(`/leads/${lead.id}`, { status: nextStage });
            setLead((prev: any) => (prev ? { ...prev, status: nextStage } : prev));
            toast.success(`Stage updated to ${nextStage}`);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to update stage');
        } finally {
            setUpdatingStage(false);
        }
    };

    const handleDelete = async () => {
        if (!lead) return;
        setDeleting(true);
        try {
            await api.delete(`/leads/${lead.id}`);
            toast.success('Lead deleted');
            router.push('/leads/list');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete lead');
            setDeleting(false);
        }
    };

    const handleConvertToClient = async () => {
        if (!lead) return;
        setConvertDialog(false);
        setConverting(true);
        try {
            await api.post(`/leads/${lead.id}/convert-to-client`);
            toast.success('Lead converted to client');
            router.push('/clients');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Conversion failed');
        } finally {
            setConverting(false);
        }
    };

    const handleConvertToDeal = async () => {
        if (!lead) return;
        setDealConvertDialog(false);
        setConvertingToDeal(true);
        try {
            const result = await dealsApi.convertLead(lead.id);
            toast.success(result.alreadyConverted ? 'Lead already converted to deal' : 'Lead converted to deal');
            await loadLead(lead.id);
            await loadActivities(lead.id);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Deal conversion failed');
        } finally {
            setConvertingToDeal(false);
        }
    };

    const handleReengage = async () => {
        if (!lead) return;
        try {
            setReengaging(true);
            await api.post(`/leads/${lead.id}/reengage`);
            toast.success('Warmup email sent');
            await loadLead(lead.id);
            await loadActivities(lead.id);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to send email');
        } finally {
            setReengaging(false);
        }
    };

    const handleQuickPost = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!lead || !quickDraft.trim()) return;
        setPostingQuick(true);
        try {
            const titleText = quickDraft.trim().split('\n')[0].slice(0, 80);
            await api.post(`/leads/${lead.id}/activities`, {
                type: quickType,
                title: titleText,
                description: quickDraft.trim(),
                status: quickType === 'note' ? 'completed' : 'pending',
            });
            setQuickDraft('');
            toast.success('Activity logged');
            await Promise.all([loadActivities(lead.id), loadLead(lead.id)]);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to log activity');
        } finally {
            setPostingQuick(false);
        }
    };

    const handleAddActivity = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!lead || !activityForm.title.trim()) {
            toast.error('Activity title is required');
            return;
        }

        setSavingActivity(true);
        try {
            if (editingActivity) {
                await api.put(`/leads/${lead.id}/activities/${editingActivity.id}`, activityForm);
                toast.success('Activity updated');
            } else {
                await api.post(`/leads/${lead.id}/activities`, activityForm);
                toast.success('Activity added');
            }

            setShowActivityModal(false);
            setEditingActivity(null);
            setActivityForm({
                type: 'call',
                title: '',
                description: '',
                scheduledAt: '',
                dueDate: '',
                status: 'pending',
                outcome: '',
            });
            loadActivities(lead.id);
            loadLead(lead.id);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to save activity');
        } finally {
            setSavingActivity(false);
        }
    };

    const handleEditActivity = (activity: any) => {
        setEditingActivity(activity);
        setActivityForm({
            type: activity.type || 'call',
            title: activity.title || '',
            description: activity.description || '',
            scheduledAt: activity.scheduledAt ? new Date(activity.scheduledAt).toISOString().slice(0, 16) : '',
            dueDate: activity.dueDate ? new Date(activity.dueDate).toISOString().slice(0, 16) : '',
            status: activity.status || 'pending',
            outcome: activity.outcome || '',
        });
        setShowActivityModal(true);
    };

    const handleDeleteActivity = async (activityId: string) => {
        if (!(await confirm({ message: 'Are you sure you want to delete this activity?', type: 'danger' }))) return;
        try {
            await api.delete(`/leads/${lead.id}/activities/${activityId}`);
            toast.success('Activity deleted');
            loadActivities(lead.id);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete activity');
        }
    };

    const submitOutcome = async () => {
        try {
            await api.post(`/leads/${lead.id}/activities/${outcomeModal.activityId}/complete`, {
                outcome: outcomeModal.outcome,
            });
            toast.success('Activity completed');
            setOutcomeModal({ ...outcomeModal, isOpen: false });
            loadActivities(lead.id);
            loadLead(lead.id);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to complete activity');
        }
    };

    const filteredActivities = useMemo(() => {
        if (feedFilter === 'all') return activities;
        if (feedFilter === 'call_meeting') {
            return activities.filter((a) => a.type === 'call' || a.type === 'meeting');
        }
        return activities.filter((a) => a.type === feedFilter);
    }, [activities, feedFilter]);

    if (loading) {
        return (
            <div className="p-20 flex flex-col items-center justify-center">
                <LoadingSpinner size="lg" />
                <p className="mt-4 text-[12px] text-[#64748b]">Loading lead details…</p>
            </div>
        );
    }

    if (!lead) return null;

    const getStatusBadge = (status: string) => {
        const styles: Record<string, string> = {
            new: 'ent-badge-info',
            contacted: 'ent-badge-lavender',
            qualified: 'ent-badge-success',
            proposal: 'ent-badge-warning',
            negotiation: 'ent-badge-warning',
            won: 'ent-badge-success',
            lost: 'ent-badge-danger',
        };
        return styles[status] || 'ent-badge-neutral';
    };

    const nextStepText = lead.deal
        ? `Linked deal "${lead.deal.title || 'Deal'}" is active. Manage proposal pricing and milestones directly on the deal workspace.`
        : lead.temperature === 'cold' && lead.email
            ? `This lead hasn't been engaged recently. Send a warm re-engagement email or log a quick follow-up call.`
            : `Capture discovery notes or convert ${lead.name} into an active sales deal to track closing probability.`;

    const activityBadgeStyle = (type: string) => {
        switch (type) {
            case 'call':
                return { pill: 'ent-badge-success', iconBg: 'bg-[#e6f7ee] text-[#15803d]', Icon: Phone };
            case 'email':
                return { pill: 'ent-badge-info', iconBg: 'bg-[#e8f2ff] text-[#1d4ed8]', Icon: Mail };
            case 'meeting':
                return { pill: 'ent-badge-lavender', iconBg: 'bg-[#f1ebff] text-[#6d28d9]', Icon: Calendar };
            default:
                return { pill: 'ent-badge-neutral', iconBg: 'bg-[#eef2f6] text-[#475569]', Icon: MessageSquare };
        }
    };

    return (
        <div className="space-y-5 max-w-7xl mx-auto pb-16 animate-fade-in">
            {/* Top Header */}
            <div className="ent-page-header-container">
                <div className="flex items-start sm:items-center gap-3.5 min-w-0 flex-1">
                    <div className="w-12 h-12 rounded-full bg-[#111827] text-white flex items-center justify-center font-semibold text-[16px] shrink-0">
                        {lead.name?.charAt(0).toUpperCase() || 'L'}
                    </div>
                    <div className="min-w-0 flex-1">
                        <Link
                            href="/leads/list"
                            className="inline-flex items-center gap-1 text-[12px] font-medium text-[#64748b] hover:text-[#0f172a] transition-colors mb-1"
                        >
                            <ArrowLeft size={12} aria-hidden="true" />
                            Back to leads
                        </Link>
                        <div className="flex flex-wrap items-center gap-2">
                            <h1 className="ent-page-title text-[21px] truncate">{lead.name}</h1>
                            <span className={`ent-badge capitalize ${getStatusBadge(lead.status)}`}>
                                <span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden="true" />
                                {lead.status}
                            </span>
                            {lead.temperature && (
                                <span
                                    className={`ent-badge capitalize ${
                                        lead.temperature === 'hot'
                                            ? 'ent-badge-danger'
                                            : lead.temperature === 'warm'
                                                ? 'ent-badge-warning'
                                                : 'ent-badge-neutral'
                                    }`}
                                >
                                    {lead.temperature}
                                </span>
                            )}
                        </div>
                        <p className="ent-page-subtitle">
                            {lead.company || 'Individual'}
                            {lead.jobTitle ? ` · ${lead.jobTitle}` : ''}
                            {lead.industry ? ` · ${lead.industry}` : ''}
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-start lg:justify-end">
                    <PermissionGuard module="Lead" action="update">
                        <Link href={`/leads/${lead.id}/edit`} className="btn-secondary gap-1.5 whitespace-nowrap">
                            <Edit size={14} aria-hidden="true" />
                            Edit
                        </Link>
                    </PermissionGuard>
                    {lead.deal ? (
                        <Link href={`/deals/${lead.deal.id}`} className="btn-primary gap-1.5 whitespace-nowrap">
                            <Briefcase size={14} aria-hidden="true" />
                            View deal
                        </Link>
                    ) : (
                        can('Lead', 'update') &&
                        can('Deal', 'create') && (
                            <button
                                type="button"
                                onClick={() => setDealConvertDialog(true)}
                                disabled={convertingToDeal}
                                className="btn-primary gap-1.5 whitespace-nowrap"
                            >
                                <Briefcase size={14} aria-hidden="true" />
                                {convertingToDeal ? 'Converting…' : 'Convert to deal'}
                            </button>
                        )
                    )}
                    <PermissionGuard module="Lead" action="delete">
                        <button
                            type="button"
                            onClick={() => setDeleteDialog(true)}
                            className="ent-button-danger gap-1.5 whitespace-nowrap"
                        >
                            <Trash2 size={14} aria-hidden="true" />
                            Delete
                        </button>
                    </PermissionGuard>
                </div>
            </div>

            {/* Slide 05 Pipeline Stage Stepper Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <StageStepper
                    stages={LEAD_STAGES}
                    currentStage={lead.status}
                    onSelectStage={handleStageChange}
                    disabled={updatingStage || !can('Lead', 'update')}
                />
                {can('Lead', 'update') && lead.status !== 'lost' && lead.status !== 'won' && (
                    <button
                        type="button"
                        disabled={updatingStage}
                        onClick={() => handleStageChange('lost')}
                        className="btn-secondary h-8 px-3 text-[12px] text-[#be123c] hover:bg-[#fdecec] whitespace-nowrap"
                    >
                        Mark lost
                    </button>
                )}
            </div>

            {/* 4-Card Bento KPI Strip (Slide 05) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <MicroBentoCard
                    label="Estimated value"
                    value={lead.value ? formatCurrency(parseFloat(lead.value)) : formatCurrency(0)}
                    sublabel="Expected lead valuation"
                    badge={lead.temperature ? `${lead.temperature} lead` : undefined}
                    badgeTone={lead.temperature === 'hot' ? 'danger' : lead.temperature === 'warm' ? 'warning' : 'neutral'}
                    highlight
                />
                <MicroBentoCard
                    label="Win probability"
                    value={`${lead.probability || 0}%`}
                    sublabel="Conversion confidence"
                    visual="ring"
                    progress={Number(lead.probability || 0)}
                />
                <MicroBentoCard
                    label="Priority & source"
                    value={<span className="capitalize">{lead.source ? lead.source.replace(/[-_]/g, ' ') : 'Direct'}</span>}
                    sublabel={lead.sourceDetails || `Created ${formatDate(lead.createdAt)}`}
                    badge={lead.priority || 'medium'}
                    badgeTone={
                        lead.priority === 'high' || lead.priority === 'urgent'
                            ? 'danger'
                            : lead.priority === 'medium'
                                ? 'warning'
                                : 'neutral'
                    }
                    visual="bars"
                />
                <MicroBentoCard
                    label="Engagement timeline"
                    value={`${activities.length} ${activities.length === 1 ? 'log' : 'logs'}`}
                    sublabel={lead.lastContactedAt ? `Last touch ${formatDate(lead.lastContactedAt)}` : 'No contact recorded'}
                    visual="whisker"
                />
            </div>

            {/* Slide 05/06 Asymmetric 2:1 Bento Detail Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
                {/* Left 2 Cols: Activity Stream + Inline Composer + Notes */}
                <div className="lg:col-span-2 space-y-5">
                    <div className="ent-card overflow-hidden">
                        {/* Segmented Activity Filter Header */}
                        <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex flex-wrap items-center justify-between gap-3">
                            <div className="ent-seg-tabs overflow-x-auto max-w-full">
                                {[
                                    { key: 'all', label: `All (${activities.length})` },
                                    { key: 'call_meeting', label: 'Calls & meetings' },
                                    { key: 'email', label: 'Emails' },
                                    { key: 'note', label: 'Notes' },
                                ].map((tab) => (
                                    <button
                                        key={tab.key}
                                        type="button"
                                        data-active={feedFilter === tab.key}
                                        onClick={() => setFeedFilter(tab.key as FeedFilter)}
                                        className="ent-seg-tab"
                                    >
                                        {tab.label}
                                    </button>
                                ))}
                            </div>

                            <button
                                type="button"
                                onClick={() => setShowActivityModal(true)}
                                className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                            >
                                <Plus size={13} aria-hidden="true" />
                                Schedule
                            </button>
                        </div>

                        {/* Inline Quick Composer (Slide 05) */}
                        <form
                            onSubmit={handleQuickPost}
                            className="p-4 border-b border-slate-900/[0.06] bg-white/50 space-y-2.5"
                        >
                            <div className="flex flex-wrap items-center gap-2">
                                <div className="inline-flex items-center rounded-lg border border-slate-900/[0.08] bg-white p-0.5">
                                    {(['note', 'call', 'email', 'meeting'] as const).map((t) => (
                                        <button
                                            key={t}
                                            type="button"
                                            onClick={() => setQuickType(t)}
                                            className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium capitalize transition-colors ${
                                                quickType === t ? 'bg-[#111827] text-white' : 'text-[#64748b] hover:text-[#0f172a]'
                                            }`}
                                        >
                                            {t}
                                        </button>
                                    ))}
                                </div>
                                <span className="text-[11.5px] text-[#64748b]">Quick log right into the timeline</span>
                            </div>
                            <div className="flex flex-col sm:flex-row gap-2">
                                <input
                                    type="text"
                                    value={quickDraft}
                                    onChange={(e) => setQuickDraft(e.target.value)}
                                    placeholder={`Log a ${quickType} with ${lead.name}…`}
                                    className="ent-input flex-1 h-9"
                                />
                                <button
                                    type="submit"
                                    disabled={!quickDraft.trim() || postingQuick}
                                    className="btn-primary h-9 px-4 gap-1.5 shrink-0 whitespace-nowrap"
                                >
                                    <Send size={12.5} aria-hidden="true" />
                                    {postingQuick ? 'Posting…' : 'Post'}
                                </button>
                            </div>
                        </form>

                        {/* Timeline Entries */}
                        <div className="divide-y divide-slate-900/[0.06]">
                            {filteredActivities.length === 0 ? (
                                <div className="py-12 px-6 text-center">
                                    <div className="w-10 h-10 rounded-full bg-[#f1f5f9] text-[#94a3b8] flex items-center justify-center mx-auto mb-2.5">
                                        <Activity size={18} aria-hidden="true" />
                                    </div>
                                    <p className="text-[13px] font-medium text-[#0f172a]">No {feedFilter === 'all' ? 'activities' : 'matching updates'} yet</p>
                                    <p className="text-[12px] text-[#64748b] mt-1">
                                        Use the composer above to log calls, emails, or internal notes.
                                    </p>
                                </div>
                            ) : (
                                filteredActivities.map((activity) => {
                                    const meta = activityBadgeStyle(activity.type);
                                    const TypeIcon = meta.Icon;
                                    return (
                                        <div key={activity.id} className="px-5 py-4 hover:bg-white/70 transition-colors flex items-start gap-3.5 group">
                                            <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${meta.iconBg}`}>
                                                <TypeIcon size={14} aria-hidden="true" />
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                                                        <h4 className="text-[13px] font-semibold text-[#0f172a] truncate">{activity.title}</h4>
                                                        <span className={`ent-badge capitalize ${meta.pill}`}>{activity.type}</span>
                                                        <span className={`ent-badge capitalize ${activity.status === 'completed' ? 'ent-badge-success' : 'ent-badge-warning'}`}>
                                                            {activity.status}
                                                        </span>
                                                    </div>
                                                    <span className="text-[11.5px] text-[#64748b] tabular-nums shrink-0">
                                                        {formatDateTime(activity.createdAt)}
                                                    </span>
                                                </div>
                                                {activity.description && activity.description !== activity.title && (
                                                    <p className="text-[12.5px] text-[#334155] mt-1 leading-relaxed">{activity.description}</p>
                                                )}
                                                {activity.outcome && (
                                                    <p className="text-[11.5px] text-[#15803d] mt-1.5 font-medium">
                                                        Outcome: {activity.outcome}
                                                    </p>
                                                )}
                                            </div>
                                            <div className="flex items-center gap-1 shrink-0 opacity-80 group-hover:opacity-100">
                                                {activity.status === 'pending' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setOutcomeModal({ isOpen: true, activityId: activity.id, outcome: '' })}
                                                        className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-[#15803d] bg-[#e6f7ee] hover:bg-[#d1f2e0] transition-colors"
                                                        title="Complete activity"
                                                        aria-label={`Complete ${activity.title}`}
                                                    >
                                                        <CheckCircle size={12} aria-hidden="true" />
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => handleEditActivity(activity)}
                                                    className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#1d4ed8] hover:bg-[#e8f2ff] transition-colors"
                                                    title="Edit activity"
                                                    aria-label={`Edit ${activity.title}`}
                                                >
                                                    <Edit size={12} aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDeleteActivity(activity.id)}
                                                    className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                                    title="Delete activity"
                                                    aria-label={`Delete ${activity.title}`}
                                                >
                                                    <Trash2 size={12} aria-hidden="true" />
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>

                    {/* Lead Brief & Notes (Clean InfoGrid — Zero inner boxed border!) */}
                    <div className="ent-card p-5 space-y-4">
                        <div className="flex items-center justify-between gap-2">
                            <h3 className="text-[14px] font-semibold text-[#0f172a] flex items-center gap-2">
                                <FileText size={15} className="text-[#64748b]" aria-hidden="true" />
                                Lead brief &amp; background notes
                            </h3>
                            <span className="text-[11.5px] text-[#64748b] tabular-nums">Added {formatDate(lead.createdAt)}</span>
                        </div>
                        <p className="text-[13px] text-[#334155] leading-relaxed whitespace-pre-wrap">
                            {lead.notes || 'No background notes recorded for this lead yet.'}
                        </p>
                        {lead.tags && lead.tags.length > 0 && (
                            <div className="pt-3 border-t border-slate-900/[0.06] flex flex-wrap gap-2">
                                {lead.tags.map((tag: string, i: number) => (
                                    <span key={i} className="ent-badge ent-badge-neutral gap-1.5">
                                        <Tag size={10} aria-hidden="true" />
                                        {tag}
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                {/* Right Col: Next Best Step + Clean Contact About Card + Schedule */}
                <div className="space-y-4">
                    <NextBestStepCard
                        description={nextStepText}
                        actions={
                            <>
                                {can('Lead', 'update') && lead.temperature === 'cold' && lead.email && (
                                    <button
                                        type="button"
                                        onClick={handleReengage}
                                        disabled={reengaging}
                                        className="btn-primary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                                    >
                                        <Mail size={12.5} aria-hidden="true" />
                                        {reengaging ? 'Sending…' : 'Re-engage'}
                                    </button>
                                )}
                                {can('Lead', 'update') && can('Client', 'create') && lead.status !== 'won' && (
                                    <button
                                        type="button"
                                        onClick={() => setConvertDialog(true)}
                                        disabled={converting}
                                        className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                                    >
                                        <UserPlus size={12.5} aria-hidden="true" />
                                        {converting ? 'Converting…' : 'Convert to client'}
                                    </button>
                                )}
                            </>
                        }
                    />

                    {/* Clean About / Contact Card (Zero nested inner bordered box!) */}
                    <div className="ent-card overflow-hidden">
                        <div className="px-4 py-3.5 border-b border-slate-900/[0.06] flex items-center justify-between">
                            <h3 className="text-[13.5px] font-semibold text-[#0f172a]">About this lead</h3>
                            {lead.email && (
                                <a
                                    href={`mailto:${lead.email}`}
                                    className="w-7 h-7 rounded-lg bg-white border border-slate-900/[0.08] flex items-center justify-center text-[#475569] hover:text-[#0f172a]"
                                    title="Send email"
                                >
                                    <Mail size={13} aria-hidden="true" />
                                </a>
                            )}
                        </div>
                        <InfoGrid columns={1} className="rounded-none border-0 bg-transparent">
                            <InfoField icon={<Building2 size={12} />} label="Company" value={lead.company || 'Individual'} />
                            <InfoField icon={<Briefcase size={12} />} label="Role / title" value={lead.jobTitle || 'Unspecified'} />
                            <InfoField icon={<Mail size={12} />} label="Email" value={lead.email} />
                            <InfoField icon={<Phone size={12} />} label="Phone" value={lead.phone} valueClassName="tabular-nums" />
                            {lead.website && (
                                <InfoField
                                    icon={<Globe size={12} />}
                                    label="Website"
                                    value={
                                        <a href={lead.website} target="_blank" rel="noreferrer" className="text-[#1d4ed8] hover:underline">
                                            {lead.website}
                                        </a>
                                    }
                                />
                            )}
                            <InfoField
                                icon={<Clock size={12} />}
                                label="Next follow-up"
                                value={lead.nextFollowUpAt ? formatDateTime(lead.nextFollowUpAt) : 'Not scheduled'}
                            />
                        </InfoGrid>
                    </div>
                </div>
            </div>

            {/* Activity Modal */}
            <Dialog
                isOpen={showActivityModal}
                onClose={() => setShowActivityModal(false)}
                title={editingActivity ? 'Edit activity' : 'Add activity'}
                subtitle="Log a call, email, meeting, or note"
                maxWidth="lg"
            >
                <form onSubmit={handleAddActivity} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="ent-form-group">
                            <CustomSelect
                                label="Type"
                                searchable={false}
                                options={[
                                    { label: 'Call', value: 'call' },
                                    { label: 'Email', value: 'email' },
                                    { label: 'Meeting', value: 'meeting' },
                                    { label: 'Note', value: 'note' },
                                ]}
                                value={activityForm.type}
                                onChange={(val) => setActivityForm({ ...activityForm, type: val })}
                                className="w-full"
                            />
                        </div>
                        <div className="ent-form-group">
                            <CustomSelect
                                label="Status"
                                searchable={false}
                                options={[
                                    { label: 'Pending', value: 'pending' },
                                    { label: 'Completed', value: 'completed' },
                                    { label: 'Cancelled', value: 'cancelled' },
                                ]}
                                value={activityForm.status}
                                onChange={(val) => setActivityForm({ ...activityForm, status: val })}
                                className="w-full"
                            />
                        </div>
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label">Title</label>
                        <input
                            type="text"
                            value={activityForm.title}
                            onChange={(e) => setActivityForm({ ...activityForm, title: e.target.value })}
                            className="ent-input"
                            placeholder="e.g. Intro discovery call"
                            required
                        />
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label">Description</label>
                        <textarea
                            value={activityForm.description}
                            onChange={(e) => setActivityForm({ ...activityForm, description: e.target.value })}
                            rows={3}
                            className="ent-textarea resize-none"
                            placeholder="Add details or discussion points…"
                        />
                    </div>
                    <div className="flex justify-end gap-2 pt-3 border-t border-slate-900/[0.06]">
                        <button type="button" onClick={() => setShowActivityModal(false)} className="btn-secondary">
                            Cancel
                        </button>
                        <button type="submit" disabled={savingActivity} className="btn-primary">
                            {savingActivity ? 'Saving…' : 'Save activity'}
                        </button>
                    </div>
                </form>
            </Dialog>

            <ConfirmDialog
                isOpen={convertDialog}
                onClose={() => setConvertDialog(false)}
                onConfirm={handleConvertToClient}
                title="Convert lead to client"
                message={`Create a permanent client record for "${lead?.name}" and mark this lead as won?`}
                confirmText="Convert to client"
                cancelText="Cancel"
                type="warning"
                isLoading={converting}
            />

            <ConfirmDialog
                isOpen={dealConvertDialog}
                onClose={() => setDealConvertDialog(false)}
                onConfirm={handleConvertToDeal}
                title="Convert lead to deal"
                message={`Create a deal from "${lead?.name}"? The deal starts in Qualification and you can update value and close date anytime.`}
                confirmText="Convert to deal"
                cancelText="Cancel"
                type="warning"
                isLoading={convertingToDeal}
            />

            <ConfirmDialog
                isOpen={deleteDialog}
                onClose={() => setDeleteDialog(false)}
                onConfirm={handleDelete}
                title="Delete lead"
                message={`Delete "${lead?.name}" and its activity history? This action cannot be undone.`}
                confirmText="Delete"
                cancelText="Cancel"
                type="danger"
                isLoading={deleting}
            />

            {/* Outcome Modal */}
            <Dialog
                isOpen={outcomeModal.isOpen}
                onClose={() => setOutcomeModal({ ...outcomeModal, isOpen: false })}
                title="Complete activity"
                maxWidth="md"
            >
                <div className="space-y-4">
                    <div className="ent-form-group">
                        <label className="ent-label">Outcome (optional)</label>
                        <textarea
                            value={outcomeModal.outcome}
                            onChange={(e) => setOutcomeModal({ ...outcomeModal, outcome: e.target.value })}
                            rows={3}
                            className="ent-textarea resize-none"
                            placeholder="Record the result of this activity…"
                            autoFocus
                        />
                    </div>
                    <div className="flex justify-end gap-2">
                        <button
                            type="button"
                            onClick={() => setOutcomeModal({ ...outcomeModal, isOpen: false })}
                            className="btn-secondary"
                        >
                            Cancel
                        </button>
                        <button type="button" onClick={submitOutcome} className="btn-primary">
                            Mark complete
                        </button>
                    </div>
                </div>
            </Dialog>
        </div>
    );
}
