'use client';

import { Fragment, useCallback, useState, useEffect } from 'react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import {
    Save, AlertTriangle, Shield, Archive, Trash2, Bell, Briefcase, Calendar, CalendarDays, DollarSign,
    RefreshCw, Zap, ArrowDown, ArrowUp, Check, Download, Eye, EyeOff, List, Pencil, Plus, X,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import { PermissionGuard } from '@/components/PermissionGuard';
import { MicrosoftLogo } from '@/components/ui/MicrosoftLogo';
import {
    PROJECT_PERMISSION_MODULES,
    PROJECT_ROLES,
    mergeProjectPermissions,
    type ProjectPermissionAction,
    type ProjectPermissionMatrix,
    type ProjectPermissionModule,
    type ProjectRole,
} from '@/lib/project-permissions';
import {
    PROJECT_STATUS_CATEGORIES,
    projectStatusesApi,
    type ProjectStatusCategory,
    type ProjectStatusRecord,
} from '@/lib/api/project-statuses';
import { apiWorkspaceApi } from '@/lib/api/api-workspace';
import { ApiAccessMatrix } from '@/components/api-workspace/ApiAccessMatrix';
import AccessDenied from '@/components/AccessDenied';

const STATUS_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** Native color inputs only accept 6-digit hex. */
const colorPickerValue = (value: string): string =>
    /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#64748b';

const CATEGORY_BADGE: Record<string, { label: string; className: string }> = {
    todo: { label: 'To Do', className: 'bg-slate-100 text-slate-600 border-slate-200' },
    in_progress: { label: 'In Progress', className: 'bg-blue-50 text-blue-700 border-blue-200' },
    review: { label: 'Review', className: 'bg-purple-50 text-purple-700 border-purple-200' },
    done: { label: 'Done', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
};

const sortStatuses = (list: ProjectStatusRecord[]): ProjectStatusRecord[] =>
    [...list].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));

const apiErrorMessage = (error: any, fallback: string): string =>
    error?.response?.data?.error || fallback;

export default function ProjectSettingsPage({ params }: { params: { id: string } }) {
    const toast = useToast();
    const router = useRouter();
    const [loading, setLoading] = useState(true);
    const [project, setProject] = useState<any>(null);
    const projectPerms = useProjectPermissions(project);
    const [saving, setSaving] = useState(false);
    const [generalSaving, setGeneralSaving] = useState(false);
    const [integrations, setIntegrations] = useState<any[]>([]);
    const [loadingIntegrations, setLoadingIntegrations] = useState(true);
    const [calendarSyncing, setCalendarSyncing] = useState(false);
    const [calendarSyncError, setCalendarSyncError] = useState('');
    const [calendarSummary, setCalendarSummary] = useState<string>('');
    const [calendarDownloading, setCalendarDownloading] = useState(false);
    const { confirm: confirmAction } = useConfirm();

    // --- Workflow statuses (custom per-project task columns) ---------------
    const [workflowStatuses, setWorkflowStatuses] = useState<ProjectStatusRecord[]>([]);
    const [workflowLoading, setWorkflowLoading] = useState(true);
    const [workflowError, setWorkflowError] = useState('');
    const [newStatus, setNewStatus] = useState<{ name: string; category: ProjectStatusCategory; color: string }>({
        name: '',
        category: 'todo',
        color: '#64748b',
    });
    const [newStatusErrors, setNewStatusErrors] = useState<{ name?: string; color?: string; general?: string }>({});
    const [creatingStatus, setCreatingStatus] = useState(false);
    const [editingStatusId, setEditingStatusId] = useState<string | null>(null);
    const [editDraft, setEditDraft] = useState<{ name: string; category: ProjectStatusCategory; color: string; portalVisible: boolean }>({
        name: '',
        category: 'todo',
        color: '#64748b',
        portalVisible: true,
    });
    const [editStatusError, setEditStatusError] = useState('');
    const [savingStatusId, setSavingStatusId] = useState<string | null>(null);
    const [statusRowErrors, setStatusRowErrors] = useState<Record<string, string>>({});
    const [reorderingStatuses, setReorderingStatuses] = useState(false);
    const [deletingStatusId, setDeletingStatusId] = useState<string | null>(null);

    const projectId = project?.id as string | undefined;
    const canViewSettings = projectPerms.can('settings', 'view');
    const canEditSettings = projectPerms.can('settings', 'edit');

    // Form Data for General Config
    const [formData, setFormData] = useState({
        name: '',
        status: '',
        startDate: '',
        endDate: '',
        budget: '',
        description: ''
    });

    // Permissions matrix — schema + defaults come from lib/project-permissions.ts
    // (same source the hook uses), so the editor can never drift from the gates.
    const [permissions, setPermissions] = useState<ProjectPermissionMatrix>(() => mergeProjectPermissions());

    useEffect(() => {
        fetchSettings();
        fetchIntegrations();
    }, [params.id]);

    const fetchIntegrations = async () => {
        try {
            const res = await api.get(`/projects/${params.id}/integrations`);
            setIntegrations(res.data || []);
        } catch (error) {
            console.error(error);
        } finally {
            setLoadingIntegrations(false);
        }
    };

    const fetchSettings = async () => {
        try {
            const res = await api.get(`/projects/${params.id}`);
            setProject(res.data);
            setFormData({
                name: res.data.name || '',
                status: res.data.status || 'planning',
                startDate: res.data.startDate ? new Date(res.data.startDate).toISOString().split('T')[0] : '',
                endDate: res.data.endDate ? new Date(res.data.endDate).toISOString().split('T')[0] : '',
                budget: res.data.budget || '',
                description: res.data.description || ''
            });

            if (res.data.settings?.permissions) {
                // Merge over defaults: older projects lack team/files/wiki/automation
                // keys; merging keeps them present (and saved) instead of dropping them.
                setPermissions(mergeProjectPermissions(res.data.settings.permissions));
            }
        } catch (error) {
            console.error(error);
            toast.error('Failed to load project settings');
        } finally {
            setLoading(false);
        }
    };

    const fetchStatuses = useCallback(async () => {
        setWorkflowLoading(true);
        setWorkflowError('');
        try {
            const list = await projectStatusesApi.list(params.id);
            setWorkflowStatuses(Array.isArray(list) ? sortStatuses(list) : []);
        } catch (error) {
            setWorkflowError(apiErrorMessage(error, 'Failed to load workflow statuses'));
        } finally {
            setWorkflowLoading(false);
        }
    }, [params.id]);

    // Statuses need the project's permission matrix, so wait until it loads.
    useEffect(() => {
        if (!projectId || !canViewSettings) return;
        void fetchStatuses();
    }, [projectId, canViewSettings, fetchStatuses]);

    const handleSaveGeneral = async (e: React.FormEvent) => {
        e.preventDefault();
        setGeneralSaving(true);
        try {
            await api.put(`/projects/${params.id}`, {
                ...formData,
                budget: Number(formData.budget)
            });
            toast.success('Project configuration updated');
            // Refresh parent layout if needed, though strictly we might need a context or window reload if name changes
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to update project');
        } finally {
            setGeneralSaving(false);
        }
    };

    const handleSavePermissions = async () => {
        setSaving(true);
        try {
            // MERGE (not replace): sending the full merged matrix keeps every
            // module — including ones this screen does not render — and all
            // other project settings intact.
            const nextPermissions = mergeProjectPermissions(permissions);
            const nextSettings = {
                ...(project.settings || {}),
                permissions: nextPermissions,
            };
            await api.put(`/projects/${params.id}`, {
                settings: nextSettings
            });
            setPermissions(nextPermissions);
            setProject((prev: any) => (prev ? { ...prev, settings: nextSettings } : prev));
            toast.success('Permissions updated successfully');
        } catch (error) {
            console.error(error);
            toast.error('Failed to save permissions');
        } finally {
            setSaving(false);
        }
    };

    const togglePermission = (role: ProjectRole, module: ProjectPermissionModule, action: ProjectPermissionAction) => {
        setPermissions((prev) => ({
            ...prev,
            [role]: {
                ...prev[role],
                [module]: {
                    ...prev[role]?.[module],
                    [action]: !prev[role]?.[module]?.[action],
                },
            },
        }));
    };

    // --- Workflow status handlers -----------------------------------------
    const handleCreateStatus = async (e: React.FormEvent) => {
        e.preventDefault();
        const errors: typeof newStatusErrors = {};
        const name = newStatus.name.trim();
        if (!name) errors.name = 'Name is required';
        if (!STATUS_COLOR_PATTERN.test(newStatus.color.trim())) errors.color = 'Use a hex color like #64748b';
        if (errors.name || errors.color) {
            setNewStatusErrors(errors);
            return;
        }
        setCreatingStatus(true);
        setNewStatusErrors({});
        try {
            const created = await projectStatusesApi.create(params.id, {
                name,
                category: newStatus.category,
                color: newStatus.color.trim(),
            });
            setWorkflowStatuses((prev) => sortStatuses([...prev, created]));
            setNewStatus({ name: '', category: 'todo', color: '#64748b' });
            toast.success('Workflow status added');
        } catch (error) {
            setNewStatusErrors({ general: apiErrorMessage(error, 'Failed to create status') });
        } finally {
            setCreatingStatus(false);
        }
    };

    const startEditStatus = (status: ProjectStatusRecord) => {
        setEditingStatusId(status.id);
        setEditDraft({
            name: status.name,
            category: status.category as ProjectStatusCategory,
            color: status.color,
            portalVisible: status.portalVisible,
        });
        setEditStatusError('');
        setStatusRowErrors((prev) => {
            const next = { ...prev };
            delete next[status.id];
            return next;
        });
    };

    const cancelEditStatus = () => {
        setEditingStatusId(null);
        setEditStatusError('');
    };

    const handleSaveStatus = async (statusId: string) => {
        const name = editDraft.name.trim();
        if (!name) {
            setEditStatusError('Name is required');
            return;
        }
        if (!STATUS_COLOR_PATTERN.test(editDraft.color.trim())) {
            setEditStatusError('Use a hex color like #64748b');
            return;
        }
        setSavingStatusId(statusId);
        setEditStatusError('');
        try {
            const updated = await projectStatusesApi.update(statusId, {
                name,
                category: editDraft.category,
                color: editDraft.color.trim(),
                portalVisible: editDraft.portalVisible,
            });
            setWorkflowStatuses((prev) => sortStatuses(prev.map((status) => (status.id === statusId ? updated : status))));
            setEditingStatusId(null);
            toast.success('Workflow status updated');
        } catch (error) {
            setEditStatusError(apiErrorMessage(error, 'Failed to update status'));
        } finally {
            setSavingStatusId(null);
        }
    };

    const handleMoveStatus = async (statusId: string, direction: -1 | 1) => {
        if (reorderingStatuses) return;
        const ordered = sortStatuses(workflowStatuses);
        const index = ordered.findIndex((status) => status.id === statusId);
        const target = index + direction;
        if (index < 0 || target < 0 || target >= ordered.length) return;
        const next = [...ordered];
        const [moved] = next.splice(index, 1);
        next.splice(target, 0, moved);
        setReorderingStatuses(true);
        setStatusRowErrors((prev) => {
            const copy = { ...prev };
            delete copy[statusId];
            return copy;
        });
        try {
            const reordered = await projectStatusesApi.reorder(params.id, next.map((status) => status.id));
            setWorkflowStatuses(sortStatuses(Array.isArray(reordered) ? reordered : next));
        } catch (error) {
            setStatusRowErrors((prev) => ({ ...prev, [statusId]: apiErrorMessage(error, 'Failed to reorder statuses') }));
        } finally {
            setReorderingStatuses(false);
        }
    };

    const handleDeleteStatus = async (status: ProjectStatusRecord) => {
        const confirmed = await confirmAction({
            title: 'Delete workflow status',
            message: `Delete "${status.name}"? Tasks must not be using it, and at least one done status must remain.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!confirmed) return;
        setDeletingStatusId(status.id);
        setStatusRowErrors((prev) => {
            const next = { ...prev };
            delete next[status.id];
            return next;
        });
        try {
            await projectStatusesApi.remove(status.id);
            setWorkflowStatuses((prev) => prev.filter((row) => row.id !== status.id));
            if (editingStatusId === status.id) cancelEditStatus();
            toast.success('Workflow status deleted');
        } catch (error) {
            // e.g. 400 "Status is in use by 3 tasks" / "At least one done status is required"
            setStatusRowErrors((prev) => ({ ...prev, [status.id]: apiErrorMessage(error, 'Failed to delete status') }));
        } finally {
            setDeletingStatusId(null);
        }
    };

    // GET /projects/:id/calendar.ics → blob download (iCal feed of due dates).
    const handleDownloadCalendar = async () => {
        setCalendarDownloading(true);
        try {
            const res = await api.get(`/projects/${params.id}/calendar.ics`, { responseType: 'blob' });
            const blob = new Blob([res.data], { type: 'text/calendar;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `${(project?.name || 'project')
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '') || 'project'}-calendar.ics`;
            link.click();
            URL.revokeObjectURL(url);
            toast.success('Calendar file downloaded');
        } catch (error: any) {
            let message = apiErrorMessage(error, 'Failed to download calendar');
            const data = error?.response?.data;
            // Blob response type: the JSON error body arrives as a Blob.
            if (data instanceof Blob) {
                try {
                    const parsed = JSON.parse(await data.text());
                    if (parsed?.error) message = parsed.error;
                } catch {
                    /* keep the fallback message */
                }
            }
            toast.error(message);
        } finally {
            setCalendarDownloading(false);
        }
    };

    const handleConnectSlack = async () => {
        // Backend signed-state OAuth flow (callback unsigned state reject karta hai).
        try {
            const res = await api.get('/settings/integrations/slack/connect');
            const authUrl = res.data?.authUrl;
            if (typeof authUrl === 'string' && authUrl.startsWith('https://slack.com/')) {
                window.location.href = authUrl;
            } else {
                toast.error('Slack connect URL unavailable');
            }
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to start Slack connection');
        }
    };

    const handleSaveIntegration = async () => {
        setSaving(true);
        try {
            const slackChannelId = (document.getElementById('slack-channel') as HTMLInputElement | null)?.value?.trim() || '';
            const teamsChannelId = (document.getElementById('teams-channel') as HTMLInputElement | null)?.value?.trim() || '';

            if (!slackChannelId && !teamsChannelId) {
                toast.info('Enter a Slack or Teams Channel ID to save');
                return;
            }

            if (slackChannelId) {
                await api.post(`/projects/${params.id}/integrations`, {
                    provider: 'SLACK',
                    externalChannelId: slackChannelId
                });
            }
            if (teamsChannelId) {
                await api.post(`/projects/${params.id}/integrations`, {
                    provider: 'MICROSOFT_TEAMS',
                    externalChannelId: teamsChannelId
                });
            }

            toast.success('Integrations updated successfully');
            fetchIntegrations();
        } catch (error: any) {
            console.error(error);
            toast.error(error?.response?.data?.error || 'Failed to save integrations');
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async () => {
        if (!confirm("Are you SURE? This action CANNOT be undone and will delete all project data.")) return;
        try {
            await api.delete(`/projects/${params.id}`);
            toast.success("Project deleted");
            router.push('/projects');
        } catch (error) {
            toast.error("Failed to delete project");
        }
    }

    // POST /projects/:id/calendar/sync → { synced, updated, removed, failed }
    const handleSyncCalendar = async () => {
        setCalendarSyncing(true);
        setCalendarSyncError('');
        setCalendarSummary('');
        try {
            const res = await api.post(`/projects/${params.id}/calendar/sync`);
            const summary = res.data || {};
            const text = `${summary.synced ?? 0} created · ${summary.updated ?? 0} updated · ${summary.removed ?? 0} removed · ${summary.failed ?? 0} failed`;
            setCalendarSummary(text);
            toast.success(`Outlook Calendar sync complete: ${text}`);
        } catch (error: any) {
            const status = error.response?.status;
            const message = error.response?.data?.error;
            const friendly = status === 400
                ? `${message || 'Microsoft 365 is not connected.'} Connect Microsoft 365 in Settings → Integrations, then retry.`
                : message || 'Failed to sync project calendar';
            setCalendarSyncError(friendly);
            toast.error(friendly);
        } finally {
            setCalendarSyncing(false);
        }
    }

    if (loading) return <div className="p-12"><LoadingSpinner /></div>;

    if (!projectPerms.can('settings', 'view')) {
        return <AccessDenied />;
    }

    return (
        <div className="space-y-8 max-w-5xl mx-auto">

            {/* 1. General Configuration */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                {/* Form Section */}
                <div className="lg:col-span-2 ent-card p-0 overflow-hidden">
                    <div className="p-4 border-b border-gray-100 bg-gray-50 flex justify-between items-center">
                        <h3 className="text-sm font-black text-gray-900 uppercase tracking-widest flex items-center gap-2">
                            <Briefcase size={14} className="text-primary-600" />
                            General Configuration
                        </h3>
                    </div>

                    <form onSubmit={handleSaveGeneral} className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="md:col-span-2 ent-form-group">
                            <label className="ent-label">Project Name</label>
                            <input
                                type="text"
                                className="ent-input font-bold"
                                value={formData.name}
                                onChange={e => setFormData({ ...formData, name: e.target.value })}
                                required
                            />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Status</label>
                            <select
                                className="ent-input"
                                value={formData.status}
                                onChange={e => setFormData({ ...formData, status: e.target.value })}
                            >
                                <option value="planning">Planning</option>
                                <option value="active">Active</option>
                                <option value="on-hold">On Hold</option>
                                <option value="completed">Completed</option>
                                <option value="cancelled">Cancelled</option>
                            </select>
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Budget</label>
                            <div className="relative">
                                <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-3.5 h-3.5" />
                                <input
                                    type="number"
                                    className="ent-input pl-9"
                                    value={formData.budget}
                                    onChange={e => setFormData({ ...formData, budget: e.target.value })}
                                />
                            </div>
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Start Date</label>
                            <input
                                type="date"
                                className="ent-input"
                                value={formData.startDate}
                                onChange={e => setFormData({ ...formData, startDate: e.target.value })}
                            />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">End Date</label>
                            <input
                                type="date"
                                className="ent-input"
                                value={formData.endDate}
                                onChange={e => setFormData({ ...formData, endDate: e.target.value })}
                            />
                        </div>

                        <div className="md:col-span-2 ent-form-group">
                            <label className="ent-label">Description</label>
                            <textarea
                                className="ent-input h-24 resize-none"
                                value={formData.description}
                                onChange={e => setFormData({ ...formData, description: e.target.value })}
                            />
                        </div>

                        <div className="md:col-span-2 flex justify-end">
                            <button type="submit" disabled={generalSaving} className="btn-primary flex items-center gap-2">
                                {generalSaving ? <LoadingSpinner size="sm" /> : <Save size={14} />}
                                Save Changes
                            </button>
                        </div>
                    </form>
                </div>

                {/* Notifications & Danger Zone */}
                <div className="space-y-6">
                    <div className="ent-card p-6">
                        <h3 className="text-sm font-black text-gray-900 uppercase tracking-widest mb-4 flex items-center gap-2">
                            <Bell size={14} className="text-primary-600" />
                            Notifications
                        </h3>
                        {/* Notification Toggles (Visual) */}
                        <div className="space-y-4">
                            <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                                <div><h4 className="text-xs font-bold text-gray-900">Task Updates</h4></div>
                                <input type="checkbox" className="toggle" defaultChecked />
                            </div>
                            <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                                <div><h4 className="text-xs font-bold text-gray-900">Deadlines</h4></div>
                                <input type="checkbox" className="toggle" defaultChecked />
                            </div>
                        </div>
                    </div>

                    <div className="ent-card p-6 border-l-4 border-l-rose-500">
                        <h3 className="text-sm font-black text-rose-600 uppercase tracking-widest mb-4 flex items-center gap-2">
                            <AlertTriangle size={14} />
                            Danger Zone
                        </h3>
                        <div className="space-y-3">
                            <button onClick={handleDelete} className="w-full px-4 py-2 bg-rose-600 text-white rounded text-[10px] font-black uppercase tracking-widest hover:bg-rose-700 transition-colors flex items-center justify-center gap-2">
                                <Trash2 size={12} /> Delete Project
                            </button>
                        </div>
                    </div>

                    {/* Automation & Integrations */}
                    <div className="ent-card p-6 bg-violet-50/30 border-l-4 border-l-violet-500 overflow-hidden relative">
                        <Zap className="absolute -right-4 -top-4 w-24 h-24 text-violet-500/5 rotate-12" />

                        <h3 className="text-sm font-black text-violet-900 uppercase tracking-widest mb-4 flex items-center gap-2">
                            <Zap size={14} className="text-violet-600" />
                            Automation & Integrations
                        </h3>
                        <p className="text-xs text-violet-700/70 mb-6 leading-relaxed">
                            We've upgraded our notification system! Teams webhooks, email alerts, and user mentions are now managed through <strong>Automation Rules</strong> for better flexibility and control.
                        </p>

                        <div className="space-y-4">
                            <div className="flex items-center gap-3 p-3 bg-white/60 rounded-xl border border-violet-100 shadow-sm">
                                <div className="p-2 bg-violet-100 text-violet-600 rounded-lg">
                                    <Bell size={14} />
                                </div>
                                <div>
                                    <h4 className="text-[10px] font-black text-violet-900 uppercase tracking-widest">Rule-Based Alerts</h4>
                                    <p className="text-[9px] text-violet-600/70 uppercase font-bold tracking-wide">Configure who gets notified and when</p>
                                </div>
                            </div>

                            <button
                                onClick={() => router.push(`/projects/${params.id}/automation`)}
                                className="w-full py-3 bg-violet-600 text-white rounded-xl text-[10px] font-black uppercase tracking-widest hover:bg-violet-700 transition-all flex items-center justify-center gap-2 shadow-lg shadow-violet-200"
                            >
                                <Zap size={14} /> Configure Automations
                            </button>

                            <div className="mt-4 pt-4 border-t border-violet-200">
                                {loadingIntegrations ? <LoadingSpinner /> : (
                                    <div className="space-y-4">
                                        <div className="p-3 bg-gray-50 rounded-lg">
                                            <div className="flex items-center gap-2 mb-2">
                                                <span className="text-xs font-black text-gray-900">Slack</span>
                                                {integrations?.find((i: any) => i.provider === 'SLACK') && (
                                                    <span className="text-[9px] bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full font-bold">Connected</span>
                                                )}
                                            </div>
                                            <input
                                                type="text"
                                                placeholder="Slack Channel ID (e.g., C0123ABC456)"
                                                className="ent-input w-full"
                                                defaultValue={integrations?.find((i: any) => i.provider === 'SLACK')?.externalChannelId || ''}
                                                id="slack-channel"
                                            />
                                            <button
                                                onClick={() => handleConnectSlack()}
                                                className="btn-primary w-full mt-2"
                                            >
                                                Connect Slack
                                            </button>
                                        </div>
                                        <div className="p-3 bg-gray-50 rounded-lg">
                                            <div className="flex items-center gap-2 mb-2">
                                                <span className="text-xs font-black text-gray-900">Microsoft Teams</span>
                                                {integrations?.find((i: any) => i.provider === 'MICROSOFT_TEAMS') && (
                                                    <span className="text-[9px] bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full font-bold">Connected</span>
                                                )}
                                            </div>
                                            <input
                                                type="text"
                                                placeholder="Teams Channel ID"
                                                className="ent-input w-full"
                                                defaultValue={integrations?.find((i: any) => i.provider === 'MICROSOFT_TEAMS')?.externalChannelId || ''}
                                                id="teams-channel"
                                            />
                                        </div>
                                        <button onClick={handleSaveIntegration} className="btn-primary w-full">Save Integration</button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Microsoft 365 calendar sync */}
                    <div className="ent-card p-6">
                        <h3 className="text-sm font-black text-gray-900 uppercase tracking-widest mb-4 flex items-center gap-2">
                            <MicrosoftLogo className="w-4 h-4" />
                            Microsoft 365
                        </h3>
                        <p className="text-xs text-gray-500 mb-4 leading-relaxed">
                            Push task due dates and milestones from this project to the connected Outlook calendar.
                        </p>
                        <PermissionGuard
                            module="Project"
                            action="update"
                            fallback={
                                <p className="text-[9px] text-gray-500 font-bold uppercase tracking-widest">
                                    Project update permission required to sync calendars
                                </p>
                            }
                        >
                            <button
                                type="button"
                                onClick={handleSyncCalendar}
                                disabled={calendarSyncing}
                                className="btn-primary w-full flex items-center justify-center gap-2 disabled:opacity-50"
                            >
                                {calendarSyncing ? <LoadingSpinner size="sm" /> : <CalendarDays size={14} />}
                                {calendarSyncing ? 'Syncing…' : 'Sync tasks to Outlook Calendar'}
                            </button>
                        </PermissionGuard>
                        <button
                            type="button"
                            onClick={handleDownloadCalendar}
                            disabled={calendarDownloading}
                            className="mt-2 w-full flex items-center justify-center gap-2 rounded-md border border-gray-200 bg-white px-3 py-2 text-[10px] font-black uppercase tracking-widest text-gray-600 hover:bg-gray-50 disabled:opacity-50 transition-colors"
                        >
                            {calendarDownloading ? <LoadingSpinner size="sm" /> : <Download size={14} aria-hidden="true" />}
                            {calendarDownloading ? 'Preparing…' : 'Download calendar (.ics)'}
                        </button>
                        {calendarSummary && (
                            <p
                                role="status"
                                aria-live="polite"
                                className="mt-3 text-[10px] font-bold uppercase tracking-widest text-slate-600 flex items-center gap-1.5"
                            >
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 flex-shrink-0" aria-hidden="true" />
                                <RefreshCw size={11} aria-hidden="true" />
                                {calendarSummary}
                            </p>
                        )}
                        {calendarSyncError && (
                            <p
                                role="alert"
                                className="mt-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-bold text-rose-700 leading-relaxed"
                            >
                                {calendarSyncError}
                            </p>
                        )}
                    </div>
                </div>
            </div>

            {/* 2. Workflow Statuses (custom task columns) */}
            <div className="ent-card p-0 overflow-hidden">
                <div className="p-6 border-b border-gray-100 flex justify-between items-start gap-4 bg-gray-50/50">
                    <div>
                        <h3 className="text-sm font-black text-gray-900 uppercase tracking-widest flex items-center gap-2">
                            <List size={14} className="text-primary-600" />
                            Workflow Statuses
                        </h3>
                        <p className="text-[10px] text-gray-500 mt-1 uppercase tracking-wide">
                            Board columns, task statuses and portal visibility for this project
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => void fetchStatuses()}
                        disabled={workflowLoading}
                        className="btn-secondary flex items-center gap-2 disabled:opacity-50"
                    >
                        <RefreshCw size={14} className={workflowLoading ? 'animate-spin' : undefined} aria-hidden="true" />
                        Refresh
                    </button>
                </div>

                <div className="p-6 space-y-6">
                    {!canEditSettings && (
                        <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500">
                            Project settings edit permission is required to change workflow statuses
                        </p>
                    )}

                    {/* Add status */}
                    <form onSubmit={handleCreateStatus} className="rounded-lg border border-gray-200 bg-gray-50/60 p-4" aria-label="Add workflow status">
                        <h4 className="text-[10px] font-black uppercase tracking-widest text-gray-500 mb-3">Add status</h4>
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                            <div className="md:col-span-5">
                                <label htmlFor="new-status-name" className="ent-label">Name</label>
                                <input
                                    id="new-status-name"
                                    className="ent-input w-full"
                                    value={newStatus.name}
                                    onChange={(e) => setNewStatus((prev) => ({ ...prev, name: e.target.value }))}
                                    aria-invalid={Boolean(newStatusErrors.name)}
                                    aria-describedby={newStatusErrors.name ? 'new-status-name-error' : undefined}
                                    placeholder="e.g. QA Verification"
                                    maxLength={80}
                                    disabled={!canEditSettings || creatingStatus}
                                />
                                {newStatusErrors.name && (
                                    <p id="new-status-name-error" role="alert" className="mt-1 text-[10px] font-bold text-rose-600">
                                        {newStatusErrors.name}
                                    </p>
                                )}
                            </div>
                            <div className="md:col-span-3">
                                <label htmlFor="new-status-category" className="ent-label">Category</label>
                                <select
                                    id="new-status-category"
                                    className="ent-input w-full"
                                    value={newStatus.category}
                                    onChange={(e) => setNewStatus((prev) => ({ ...prev, category: e.target.value as ProjectStatusCategory }))}
                                    disabled={!canEditSettings || creatingStatus}
                                >
                                    {PROJECT_STATUS_CATEGORIES.map((category) => (
                                        <option key={category.value} value={category.value}>{category.label}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="md:col-span-3">
                                <label htmlFor="new-status-color" className="ent-label">Color</label>
                                <div className="flex items-center gap-2">
                                    <input
                                        type="color"
                                        aria-label="Pick status color"
                                        value={colorPickerValue(newStatus.color)}
                                        onChange={(e) => setNewStatus((prev) => ({ ...prev, color: e.target.value }))}
                                        disabled={!canEditSettings || creatingStatus}
                                        className="h-9 w-10 shrink-0 rounded border border-gray-200 bg-white p-0.5"
                                    />
                                    <input
                                        id="new-status-color"
                                        className="ent-input w-full font-mono"
                                        value={newStatus.color}
                                        onChange={(e) => setNewStatus((prev) => ({ ...prev, color: e.target.value }))}
                                        aria-invalid={Boolean(newStatusErrors.color)}
                                        aria-describedby={newStatusErrors.color ? 'new-status-color-error' : undefined}
                                        placeholder="#64748b"
                                        disabled={!canEditSettings || creatingStatus}
                                    />
                                </div>
                                {newStatusErrors.color && (
                                    <p id="new-status-color-error" role="alert" className="mt-1 text-[10px] font-bold text-rose-600">
                                        {newStatusErrors.color}
                                    </p>
                                )}
                            </div>
                            <div className="md:col-span-1 flex md:items-end md:h-full">
                                <button
                                    type="submit"
                                    disabled={!canEditSettings || creatingStatus}
                                    aria-label="Add status"
                                    title="Add status"
                                    className="btn-primary w-full flex items-center justify-center disabled:opacity-50"
                                >
                                    {creatingStatus ? <LoadingSpinner size="sm" /> : <Plus size={14} aria-hidden="true" />}
                                </button>
                            </div>
                        </div>
                        {newStatusErrors.general && (
                            <p role="alert" className="mt-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-bold text-rose-700">
                                {newStatusErrors.general}
                            </p>
                        )}
                    </form>

                    {/* Status list */}
                    {workflowLoading ? (
                        <div className="space-y-2" aria-busy="true" aria-label="Loading workflow statuses">
                            {Array.from({ length: 4 }).map((_, index) => (
                                <div key={index} className="h-10 w-full shimmer rounded" aria-hidden="true" />
                            ))}
                        </div>
                    ) : workflowError ? (
                        <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-rose-200 bg-rose-50 px-4 py-3">
                            <p className="text-[11px] font-bold text-rose-700">{workflowError}</p>
                            <button
                                type="button"
                                onClick={() => void fetchStatuses()}
                                className="text-[10px] font-black uppercase tracking-widest text-rose-700 underline"
                            >
                                Retry
                            </button>
                        </div>
                    ) : workflowStatuses.length === 0 ? (
                        <div className="py-10 text-center rounded-md border-2 border-dashed border-gray-200">
                            <List className="mx-auto h-8 w-8 text-gray-200" aria-hidden="true" />
                            <p className="mt-2 text-sm font-bold text-gray-900">No workflow statuses yet</p>
                            <p className="mt-1 text-xs text-gray-500 max-w-sm mx-auto">
                                The task board falls back to the default To Do / In Progress / Review / Done columns until you add one.
                            </p>
                        </div>
                    ) : (
                        <>
                        <div className="overflow-x-auto hidden md:block">
                            <table className="ent-table">
                                <caption className="sr-only">Workflow statuses for this project</caption>
                                <thead>
                                    <tr>
                                        <th scope="col" className="w-10 text-right">#</th>
                                        <th scope="col">Status</th>
                                        <th scope="col">Category</th>
                                        <th scope="col">Color</th>
                                        <th scope="col">Portal</th>
                                        <th scope="col" className="text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {workflowStatuses.map((status, index) => {
                                        const isEditing = editingStatusId === status.id;
                                        const category = CATEGORY_BADGE[status.category];
                                        return (
                                            <Fragment key={status.id}>
                                                <tr>
                                                    <td className="text-right tabular-nums text-[10px] font-black text-gray-400">
                                                        {index + 1}
                                                    </td>
                                                    <td>
                                                        {isEditing ? (
                                                            <input
                                                                className="ent-input w-full min-w-[10rem]"
                                                                value={editDraft.name}
                                                                aria-label={`Status name for ${status.name}`}
                                                                maxLength={80}
                                                                onChange={(e) => setEditDraft((prev) => ({ ...prev, name: e.target.value }))}
                                                                onKeyDown={(e) => {
                                                                    if (e.key === 'Enter') { e.preventDefault(); void handleSaveStatus(status.id); }
                                                                    if (e.key === 'Escape') cancelEditStatus();
                                                                }}
                                                                disabled={savingStatusId === status.id}
                                                            />
                                                        ) : (
                                                            <div className="flex items-center gap-2 min-w-0">
                                                                <span className="text-xs font-bold text-gray-900 truncate">{status.name}</span>
                                                                <span className="font-mono text-[9px] text-gray-400">{status.key}</span>
                                                                {status.isDefault && (
                                                                    <span className="ent-badge bg-purple-50 text-purple-700 border-purple-200">Default</span>
                                                                )}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td>
                                                        {isEditing ? (
                                                            <select
                                                                className="ent-input"
                                                                value={editDraft.category}
                                                                aria-label={`Category for ${status.name}`}
                                                                onChange={(e) => setEditDraft((prev) => ({ ...prev, category: e.target.value as ProjectStatusCategory }))}
                                                                disabled={savingStatusId === status.id}
                                                            >
                                                                {PROJECT_STATUS_CATEGORIES.map((option) => (
                                                                    <option key={option.value} value={option.value}>{option.label}</option>
                                                                ))}
                                                            </select>
                                                        ) : (
                                                            <span className={`ent-badge ${category?.className || 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                                                                {category?.label || status.category}
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td>
                                                        <div className="flex items-center gap-2">
                                                            <span
                                                                className="h-4 w-4 rounded-full border border-black/10 shrink-0"
                                                                style={{ backgroundColor: isEditing ? editDraft.color : status.color }}
                                                                aria-hidden="true"
                                                            />
                                                            {isEditing ? (
                                                                <span className="flex items-center gap-1">
                                                                    <input
                                                                        type="color"
                                                                        aria-label={`Pick status color for ${status.name}`}
                                                                        value={colorPickerValue(editDraft.color)}
                                                                        onChange={(e) => setEditDraft((prev) => ({ ...prev, color: e.target.value }))}
                                                                        disabled={savingStatusId === status.id}
                                                                        className="h-7 w-8 rounded border border-gray-200 bg-white p-0.5"
                                                                    />
                                                                    <input
                                                                        className="ent-input w-24 font-mono"
                                                                        value={editDraft.color}
                                                                        aria-label={`Hex color for ${status.name}`}
                                                                        onChange={(e) => setEditDraft((prev) => ({ ...prev, color: e.target.value }))}
                                                                        disabled={savingStatusId === status.id}
                                                                    />
                                                                </span>
                                                            ) : (
                                                                <span className="font-mono text-[10px] text-gray-500">{status.color}</span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td>
                                                        {isEditing ? (
                                                            <label className="inline-flex items-center gap-2 text-[10px] font-bold text-gray-600">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={editDraft.portalVisible}
                                                                    onChange={(e) => setEditDraft((prev) => ({ ...prev, portalVisible: e.target.checked }))}
                                                                    disabled={savingStatusId === status.id}
                                                                />
                                                                Visible
                                                            </label>
                                                        ) : status.portalVisible ? (
                                                            <span className="ent-badge bg-emerald-50 text-emerald-700 border-emerald-200 inline-flex items-center gap-1">
                                                                <Eye size={10} aria-hidden="true" /> Portal
                                                            </span>
                                                        ) : (
                                                            <span className="ent-badge bg-gray-100 text-gray-500 border-gray-200 inline-flex items-center gap-1">
                                                                <EyeOff size={10} aria-hidden="true" /> Hidden
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td>
                                                        <div className="flex items-center justify-end gap-1">
                                                            {isEditing ? (
                                                                <>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => void handleSaveStatus(status.id)}
                                                                        disabled={savingStatusId === status.id}
                                                                        aria-label={`Save ${status.name}`}
                                                                        title="Save"
                                                                        className="p-1.5 rounded text-emerald-600 hover:bg-emerald-50 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                                                                    >
                                                                        {savingStatusId === status.id ? <LoadingSpinner size="sm" /> : <Check size={14} aria-hidden="true" />}
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={cancelEditStatus}
                                                                        aria-label={`Cancel editing ${status.name}`}
                                                                        title="Cancel"
                                                                        className="p-1.5 rounded text-gray-400 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                                                                    >
                                                                        <X size={14} aria-hidden="true" />
                                                                    </button>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => void handleMoveStatus(status.id, -1)}
                                                                        disabled={!canEditSettings || reorderingStatuses || index === 0}
                                                                        aria-label={`Move ${status.name} up`}
                                                                        title="Move up"
                                                                        className="p-1.5 rounded text-gray-400 hover:text-primary-600 hover:bg-primary-50 disabled:opacity-30 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                                                                    >
                                                                        <ArrowUp size={14} aria-hidden="true" />
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => void handleMoveStatus(status.id, 1)}
                                                                        disabled={!canEditSettings || reorderingStatuses || index === workflowStatuses.length - 1}
                                                                        aria-label={`Move ${status.name} down`}
                                                                        title="Move down"
                                                                        className="p-1.5 rounded text-gray-400 hover:text-primary-600 hover:bg-primary-50 disabled:opacity-30 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                                                                    >
                                                                        <ArrowDown size={14} aria-hidden="true" />
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => startEditStatus(status)}
                                                                        disabled={!canEditSettings}
                                                                        aria-label={`Edit ${status.name}`}
                                                                        title="Edit"
                                                                        className="p-1.5 rounded text-gray-400 hover:text-primary-600 hover:bg-primary-50 disabled:opacity-30 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                                                                    >
                                                                        <Pencil size={14} aria-hidden="true" />
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => void handleDeleteStatus(status)}
                                                                        disabled={!canEditSettings || status.isDefault || deletingStatusId === status.id}
                                                                        aria-label={`Delete ${status.name}`}
                                                                        title={status.isDefault ? 'Default status cannot be deleted' : 'Delete'}
                                                                        className="p-1.5 rounded text-gray-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-30 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                                                                    >
                                                                        {deletingStatusId === status.id ? <LoadingSpinner size="sm" /> : <Trash2 size={14} aria-hidden="true" />}
                                                                    </button>
                                                                </>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                                {(statusRowErrors[status.id] || (isEditing && editStatusError)) && (
                                                    <tr>
                                                        <td colSpan={6} className="bg-rose-50/40">
                                                            {statusRowErrors[status.id] && (
                                                                <p role="alert" className="text-[10px] font-bold text-rose-600">{statusRowErrors[status.id]}</p>
                                                            )}
                                                            {isEditing && editStatusError && (
                                                                <p role="alert" className="text-[10px] font-bold text-rose-600">{editStatusError}</p>
                                                            )}
                                                        </td>
                                                    </tr>
                                                )}
                                            </Fragment>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile card layout (< md): same data and inline editing as the table */}
                        <ul className="md:hidden divide-y divide-gray-100" aria-label="Workflow statuses">
                            {workflowStatuses.map((status, index) => {
                                const isEditing = editingStatusId === status.id;
                                const category = CATEGORY_BADGE[status.category];
                                return (
                                    <li key={status.id} className="p-4 space-y-2">
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="min-w-0">
                                                <p className="text-xs font-bold text-gray-900 truncate">
                                                    <span className="text-gray-500 mr-1 tabular-nums">{index + 1}.</span>
                                                    {status.name}
                                                    <span className="ml-1.5 font-mono text-[9px] text-gray-500">{status.key}</span>
                                                    {status.isDefault && (
                                                        <span className="ml-1.5 ent-badge bg-purple-50 text-purple-700 border-purple-200">Default</span>
                                                    )}
                                                </p>
                                                <div className="flex items-center gap-2 mt-1 flex-wrap">
                                                    <span className={`ent-badge ${category?.className || 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                                                        {category?.label || status.category}
                                                    </span>
                                                    <span className="flex items-center gap-1 font-mono text-[9px] text-gray-500">
                                                        <span className="h-3 w-3 rounded-full border border-black/10" style={{ backgroundColor: status.color }} aria-hidden="true" />
                                                        {status.color}
                                                    </span>
                                                    {status.portalVisible ? (
                                                        <span className="ent-badge bg-emerald-50 text-emerald-700 border-emerald-200 inline-flex items-center gap-1">
                                                            <Eye size={10} aria-hidden="true" /> Portal
                                                        </span>
                                                    ) : (
                                                        <span className="ent-badge bg-gray-100 text-gray-600 border-gray-200 inline-flex items-center gap-1">
                                                            <EyeOff size={10} aria-hidden="true" /> Hidden
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        {isEditing ? (
                                            <div className="space-y-2 pt-2 border-t border-gray-100">
                                                <input
                                                    className="ent-input w-full"
                                                    value={editDraft.name}
                                                    aria-label={`Status name for ${status.name}`}
                                                    maxLength={80}
                                                    onChange={(e) => setEditDraft((prev) => ({ ...prev, name: e.target.value }))}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter') { e.preventDefault(); void handleSaveStatus(status.id); }
                                                        if (e.key === 'Escape') cancelEditStatus();
                                                    }}
                                                    disabled={savingStatusId === status.id}
                                                />
                                                <select
                                                    className="ent-input w-full"
                                                    value={editDraft.category}
                                                    aria-label={`Category for ${status.name}`}
                                                    onChange={(e) => setEditDraft((prev) => ({ ...prev, category: e.target.value as ProjectStatusCategory }))}
                                                    disabled={savingStatusId === status.id}
                                                >
                                                    {PROJECT_STATUS_CATEGORIES.map((option) => (
                                                        <option key={option.value} value={option.value}>{option.label}</option>
                                                    ))}
                                                </select>
                                                <div className="flex items-center gap-2">
                                                    <input
                                                        type="color"
                                                        aria-label={`Pick status color for ${status.name}`}
                                                        value={colorPickerValue(editDraft.color)}
                                                        onChange={(e) => setEditDraft((prev) => ({ ...prev, color: e.target.value }))}
                                                        disabled={savingStatusId === status.id}
                                                        className="h-8 w-10 rounded border border-gray-200 bg-white p-0.5"
                                                    />
                                                    <input
                                                        className="ent-input flex-1 font-mono"
                                                        value={editDraft.color}
                                                        aria-label={`Hex color for ${status.name}`}
                                                        onChange={(e) => setEditDraft((prev) => ({ ...prev, color: e.target.value }))}
                                                        disabled={savingStatusId === status.id}
                                                    />
                                                </div>
                                                <label className="inline-flex items-center gap-2 text-[10px] font-bold text-gray-600">
                                                    <input
                                                        type="checkbox"
                                                        checked={editDraft.portalVisible}
                                                        onChange={(e) => setEditDraft((prev) => ({ ...prev, portalVisible: e.target.checked }))}
                                                        disabled={savingStatusId === status.id}
                                                    />
                                                    Visible in client portal
                                                </label>
                                                <div className="flex justify-end gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() => void handleSaveStatus(status.id)}
                                                        disabled={savingStatusId === status.id}
                                                        className="px-3 py-1.5 text-[9px] font-black uppercase tracking-widest rounded border border-emerald-200 text-emerald-700 bg-emerald-50 disabled:opacity-40"
                                                    >
                                                        {savingStatusId === status.id ? 'Saving…' : 'Save'}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={cancelEditStatus}
                                                        className="px-3 py-1.5 text-[9px] font-black uppercase tracking-widest rounded border border-gray-200 text-gray-600 bg-white"
                                                    >
                                                        Cancel
                                                    </button>
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="flex justify-end gap-1.5 pt-2 border-t border-gray-100">
                                                <button
                                                    type="button"
                                                    onClick={() => void handleMoveStatus(status.id, -1)}
                                                    disabled={!canEditSettings || reorderingStatuses || index === 0}
                                                    aria-label={`Move ${status.name} up`}
                                                    className="px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest rounded border border-gray-200 text-gray-600 disabled:opacity-30 disabled:pointer-events-none"
                                                >
                                                    Up
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => void handleMoveStatus(status.id, 1)}
                                                    disabled={!canEditSettings || reorderingStatuses || index === workflowStatuses.length - 1}
                                                    aria-label={`Move ${status.name} down`}
                                                    className="px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest rounded border border-gray-200 text-gray-600 disabled:opacity-30 disabled:pointer-events-none"
                                                >
                                                    Down
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => startEditStatus(status)}
                                                    disabled={!canEditSettings}
                                                    aria-label={`Edit ${status.name}`}
                                                    className="px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest rounded border border-primary-100 text-primary-700 bg-primary-50 disabled:opacity-30 disabled:pointer-events-none"
                                                >
                                                    Edit
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => void handleDeleteStatus(status)}
                                                    disabled={!canEditSettings || status.isDefault || deletingStatusId === status.id}
                                                    aria-label={`Delete ${status.name}`}
                                                    className="px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest rounded border border-rose-100 text-rose-600 bg-rose-50 disabled:opacity-30 disabled:pointer-events-none"
                                                >
                                                    {deletingStatusId === status.id ? 'Deleting…' : 'Delete'}
                                                </button>
                                            </div>
                                        )}

                                        {(statusRowErrors[status.id] || (isEditing && editStatusError)) && (
                                            <div className="bg-rose-50/40 rounded p-2 space-y-1">
                                                {statusRowErrors[status.id] && (
                                                    <p role="alert" className="text-[10px] font-bold text-rose-600">{statusRowErrors[status.id]}</p>
                                                )}
                                                {isEditing && editStatusError && (
                                                    <p role="alert" className="text-[10px] font-bold text-rose-600">{editStatusError}</p>
                                                )}
                                            </div>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                        </>
                    )}
                </div>
            </div>

            {/* 3. Role Permissions Matrix */}
            <div className="ent-card p-0 overflow-hidden">
                <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-gray-50/50">
                    <div>
                        <h3 className="text-sm font-black text-gray-900 uppercase tracking-widest flex items-center gap-2">
                            <Shield size={14} className="text-primary-600" />
                            Role Permissions Matrix
                        </h3>
                        <p className="text-[10px] text-gray-500 mt-1 uppercase tracking-wide">
                            Define granular access controls for project roles
                        </p>
                    </div>
                    <button
                        onClick={handleSavePermissions}
                        disabled={saving}
                        className="btn-secondary flex items-center gap-2"
                    >
                        {saving ? <LoadingSpinner size="sm" /> : <Save size={14} />}
                        Update Permissions
                    </button>
                </div>

                <div className="overflow-x-auto hidden md:block">
                    <table className="w-full text-left border-collapse">
                        <thead>
                            <tr className="bg-gray-50 border-b border-gray-100">
                                <th className="p-4 text-[10px] font-black text-gray-400 uppercase tracking-widest w-[20%]">Module</th>
                                {PROJECT_ROLES.map(role => (
                                    <th key={role.id} className="p-4 text-[10px] font-black text-gray-400 uppercase tracking-widest text-center">
                                        {role.label}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50 text-xs font-bold text-gray-700">
                            {PROJECT_PERMISSION_MODULES.map(module => (
                                <tr key={module.id} className="hover:bg-gray-50/50 transition-colors">
                                    <td className="p-4">
                                        <div className="font-bold text-gray-900">{module.label}</div>
                                        <p className="text-[9px] text-gray-400 mt-0.5 font-normal">{module.description}</p>
                                    </td>
                                    {PROJECT_ROLES.map(role => (
                                        <td key={role.id} className="p-4">
                                            <div className="flex flex-col gap-2 items-center">
                                                {module.actions.map(action => (
                                                    <div key={action} className="flex items-center gap-2">
                                                        <input
                                                            type="checkbox"
                                                            checked={permissions[role.id]?.[module.id]?.[action] ?? false}
                                                            onChange={() => togglePermission(role.id, module.id, action)}
                                                            className="rounded border-gray-300 text-primary-600 focus:ring-primary-500 w-3.5 h-3.5"
                                                        />
                                                        <span className="text-[10px] uppercase tracking-wide">{action}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                {/* Mobile card layout (< md): same permission checkboxes as the matrix */}
                <ul className="md:hidden divide-y divide-gray-100" aria-label="Project permissions">
                    {PROJECT_PERMISSION_MODULES.map(module => (
                        <li key={module.id} className="p-4 space-y-3">
                            <div>
                                <p className="font-bold text-gray-900 text-[11px]">{module.label}</p>
                                <p className="text-[9px] text-gray-500 mt-0.5">{module.description}</p>
                            </div>
                            {PROJECT_ROLES.map(role => (
                                <fieldset key={role.id}>
                                    <legend className="text-[9px] font-black uppercase tracking-widest text-gray-500 mb-1.5">
                                        {role.label}
                                    </legend>
                                    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                                        {module.actions.map(action => (
                                            <label key={action} className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide font-bold text-gray-700">
                                                <input
                                                    type="checkbox"
                                                    checked={permissions[role.id]?.[module.id]?.[action] ?? false}
                                                    onChange={() => togglePermission(role.id, module.id, action)}
                                                    className="rounded border-gray-300 text-primary-600 focus:ring-primary-500 w-3.5 h-3.5"
                                                />
                                                {action}
                                            </label>
                                        ))}
                                    </div>
                                </fieldset>
                            ))}
                        </li>
                    ))}
                </ul>
            </div>

            {/* 4. API Access (collections / folders / docs × members) */}
            <div className="ent-card p-0 overflow-hidden">
                <div className="p-6 border-b border-gray-100 bg-gray-50/50">
                    <h3 className="text-sm font-black text-gray-900 uppercase tracking-widest flex items-center gap-2">
                        <Shield size={14} className="text-primary-600" />
                        API Access
                    </h3>
                    <p className="text-[10px] text-gray-500 mt-1 uppercase tracking-wide">
                        Share API collections, folders and docs with company users and client team members
                    </p>
                </div>
                <div className="p-6">
                    {canViewSettings && (
                        <ApiAccessMatrix
                            projectId={params.id}
                            surface="staff"
                            canManage={canEditSettings}
                        />
                    )}
                </div>
            </div>
        </div>
    );
}
