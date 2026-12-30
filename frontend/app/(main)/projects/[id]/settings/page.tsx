'use client';

import { Fragment, useCallback, useState, useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import {
    Save, AlertTriangle, Shield, Archive, Trash2, Bell, Briefcase, Calendar, CalendarDays, DollarSign,
    RefreshCw, Zap, ArrowDown, ArrowUp, Check, Download, Eye, EyeOff, List, Pencil, Plus, X,
    FolderOpen, Link2, FolderPlus, Unplug,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import { PermissionGuard } from '@/components/PermissionGuard';
import { MicrosoftLogo } from '@/components/ui/MicrosoftLogo';
import { SharePointFolderPickerDialog, type SelectedSharePointFolder } from '@/components/projects/SharePointFolderPickerDialog';
import { discoveryApi, projectSharePointApi, type ProjectSharePointConfigData } from '@/lib/api/microsoft-workspace';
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
    backlog: { label: 'Backlog', className: 'ent-badge-neutral' },
    todo: { label: 'To Do', className: 'ent-badge-neutral' },
    in_progress: { label: 'In Progress', className: 'ent-badge-info' },
    blocked: { label: 'Blocked', className: 'ent-badge-danger' },
    review: { label: 'Review', className: 'ent-badge-lavender' },
    done: { label: 'Done', className: 'ent-badge-success' },
    cancelled: { label: 'Cancelled', className: 'ent-badge-warning' },
};

const sortStatuses = (list: ProjectStatusRecord[]): ProjectStatusRecord[] =>
    [...list].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));

const apiErrorMessage = (error: any, fallback: string): string =>
    error?.response?.data?.error || fallback;

export default function ProjectSettingsPage({ params }: { params: { id: string } }) {
    const toast = useToast();
    const router = useRouter();
    const queryClient = useQueryClient();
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

    // --- SharePoint folder lock & guided Teams selector --------------------
    const [spConfig, setSpConfig] = useState<ProjectSharePointConfigData>({ configured: false, config: null });
    const [spLoading, setSpLoading] = useState(true);
    const [spSaving, setSpSaving] = useState(false);
    const [spPickerOpen, setSpPickerOpen] = useState(false);
    const [spLinkUrl, setSpLinkUrl] = useState('');
    const [spAccessMode, setSpAccessMode] = useState<'company' | 'user_delegated'>('company');
    const [teamsList, setTeamsList] = useState<Array<{ id: string; name: string }>>([]);
    const [teamChannels, setTeamChannels] = useState<Array<{ id: string; name: string }>>([]);
    const [selectedTeamId, setSelectedTeamId] = useState('');
    const [selectedTeamsChannelId, setSelectedTeamsChannelId] = useState('');

    // --- Workflow statuses (custom per-project task columns) ---------------
    const [workflowStatuses, setWorkflowStatuses] = useState<ProjectStatusRecord[]>([]);
    const [workflowLoading, setWorkflowLoading] = useState(true);
    const [workflowError, setWorkflowError] = useState('');
    const [newStatus, setNewStatus] = useState<{ name: string; category: ProjectStatusCategory; color: string; portalVisible: boolean }>({
        name: '',
        category: 'todo',
        color: '#64748b',
        portalVisible: true,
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
    // Internal projects (no linked client) must not show client-portal options.
    const isInternalProject = !project?.clientId && !project?.client;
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
    const [showDeliveryTeamInPortal, setShowDeliveryTeamInPortal] = useState(false);
    const [savingPortalVisibility, setSavingPortalVisibility] = useState(false);

    useEffect(() => {
        fetchSettings();
        fetchIntegrations();
        void fetchSharePointConfig();
        void loadTeamsPicker();
    }, [params.id]);

    const fetchSharePointConfig = async () => {
        setSpLoading(true);
        try {
            const res = await projectSharePointApi.getConfig(params.id);
            setSpConfig(res);
            if (res.config?.accessMode) setSpAccessMode(res.config.accessMode);
        } catch {
            // Leave unconfigured safely
        } finally {
            setSpLoading(false);
        }
    };

    const loadTeamsPicker = async () => {
        try {
            const list = await discoveryApi.listTeams();
            setTeamsList(list);
        } catch {
            // Teams discovery unavailable until Microsoft 365 is connected
        }
    };

    useEffect(() => {
        if (!selectedTeamId) {
            setTeamChannels([]);
            return;
        }
        discoveryApi
            .listTeamChannels(selectedTeamId)
            .then(setTeamChannels)
            .catch(() => setTeamChannels([]));
    }, [selectedTeamId]);

    const fetchIntegrations = async () => {
        try {
            const res = await api.get(`/projects/${params.id}/integrations`);
            const list = res.data || [];
            setIntegrations(list);
            const teamsInt = list.find((i: any) => i.provider === 'MICROSOFT_TEAMS');
            if (teamsInt) {
                setSelectedTeamsChannelId(teamsInt.externalChannelId || '');
                if (teamsInt.settings?.teamId) setSelectedTeamId(teamsInt.settings.teamId);
            }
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
            setShowDeliveryTeamInPortal(res.data?.settings?.portal?.showDeliveryTeam === true);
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

    const handleToggleDeliveryTeamInPortal = async (nextValue: boolean) => {
        if (!canEditSettings || savingPortalVisibility) return;
        const previous = showDeliveryTeamInPortal;
        setShowDeliveryTeamInPortal(nextValue);
        setSavingPortalVisibility(true);
        try {
            const nextSettings = {
                ...(project?.settings || {}),
                portal: {
                    ...((project?.settings && project.settings.portal) || {}),
                    showDeliveryTeam: nextValue,
                },
            };
            await api.put(`/projects/${params.id}`, {
                settings: nextSettings,
            });
            setProject((prev: any) => (prev ? { ...prev, settings: nextSettings } : prev));
            toast.success(
                nextValue
                    ? 'Delivery team will be shown in Client Portal'
                    : 'Delivery team hidden from Client Portal'
            );
        } catch (error: any) {
            setShowDeliveryTeamInPortal(previous);
            toast.error(error?.response?.data?.error || 'Failed to update Client Portal setting');
        } finally {
            setSavingPortalVisibility(false);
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
                portalVisible: newStatus.portalVisible,
            });
            setWorkflowStatuses((prev) => sortStatuses([...prev, created]));
            setNewStatus({ name: '', category: 'todo', color: '#64748b', portalVisible: true });
            void queryClient.invalidateQueries({ queryKey: ['project-statuses', params.id] });
            void queryClient.invalidateQueries({ queryKey: ['project', params.id] });
            toast.success('Workflow status added');
        } catch (error) {
            setNewStatusErrors({ general: apiErrorMessage(error, 'Failed to create status') });
        } finally {
            setCreatingStatus(false);
        }
    };

    const handleTogglePortalVisible = async (status: ProjectStatusRecord) => {
        if (!canEditSettings || savingStatusId === status.id) return;
        setSavingStatusId(status.id);
        setEditStatusError('');
        try {
            const updated = await projectStatusesApi.update(status.id, {
                portalVisible: !status.portalVisible,
            });
            setWorkflowStatuses((prev) =>
                sortStatuses(prev.map((row) => (row.id === status.id ? updated : row)))
            );
            void queryClient.invalidateQueries({ queryKey: ['project-statuses', params.id] });
            void queryClient.invalidateQueries({ queryKey: ['project', params.id] });
            toast.success(
                updated.portalVisible
                    ? `"${updated.name}" is now visible in Client Portal`
                    : `"${updated.name}" hidden from Client Portal`
            );
        } catch (error) {
            toast.error(apiErrorMessage(error, 'Failed to toggle portal visibility'));
        } finally {
            setSavingStatusId(null);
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
            void queryClient.invalidateQueries({ queryKey: ['project-statuses', params.id] });
            void queryClient.invalidateQueries({ queryKey: ['project', params.id] });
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
            void queryClient.invalidateQueries({ queryKey: ['project-statuses', params.id] });
            void queryClient.invalidateQueries({ queryKey: ['project', params.id] });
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
            void queryClient.invalidateQueries({ queryKey: ['project-statuses', params.id] });
            void queryClient.invalidateQueries({ queryKey: ['project', params.id] });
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
            const teamsChannelId =
                selectedTeamsChannelId.trim() ||
                (document.getElementById('teams-channel') as HTMLInputElement | null)?.value?.trim() ||
                '';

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
                    externalChannelId: teamsChannelId,
                    ...(selectedTeamId ? { settings: { teamId: selectedTeamId, channelId: teamsChannelId } } : {}),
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

    const handleSaveSharePointPicker = async (selection: SelectedSharePointFolder) => {
        setSpSaving(true);
        try {
            const res = await projectSharePointApi.saveConfig(params.id, {
                mode: 'picker',
                siteId: selection.siteId,
                siteName: selection.siteName,
                driveId: selection.driveId,
                driveName: selection.driveName,
                itemId: selection.itemId,
                accessMode: spAccessMode,
            });
            setSpConfig(res);
            toast.success(`Linked SharePoint folder: ${res.config?.rootFolderPath}`);
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to link SharePoint folder');
        } finally {
            setSpSaving(false);
        }
    };

    const handleLinkSharePointUrl = async () => {
        if (!spLinkUrl.trim()) {
            toast.error('Paste a SharePoint folder link first');
            return;
        }
        setSpSaving(true);
        try {
            const res = await projectSharePointApi.saveConfig(params.id, {
                mode: 'link',
                folderUrl: spLinkUrl.trim(),
                accessMode: spAccessMode,
            });
            setSpConfig(res);
            setSpLinkUrl('');
            toast.success(`Linked SharePoint folder: ${res.config?.rootFolderPath}`);
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Could not resolve SharePoint folder link');
        } finally {
            setSpSaving(false);
        }
    };

    const handleCreateSharePointFolder = async () => {
        setSpSaving(true);
        try {
            const res = await projectSharePointApi.saveConfig(params.id, {
                mode: 'create',
                newFolderName: project?.name || formData.name,
                accessMode: spAccessMode,
            });
            setSpConfig(res);
            toast.success(`Created & linked SharePoint folder: ${res.config?.rootFolderPath}`);
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to create project SharePoint folder');
        } finally {
            setSpSaving(false);
        }
    };

    const handleUnlinkSharePoint = async () => {
        setSpSaving(true);
        try {
            await projectSharePointApi.unlinkConfig(params.id);
            setSpConfig({ configured: false, config: null });
            toast.success('SharePoint folder unlinked');
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to unlink SharePoint folder');
        } finally {
            setSpSaving(false);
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
        <div className="space-y-6 pb-12">

            {/* 1. General Configuration */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Form Section */}
                <div className="lg:col-span-2 ent-card p-0 overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-900/[0.06] bg-slate-50/70 flex justify-between items-center">
                        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                            <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 inline-flex items-center justify-center">
                                <Briefcase size={13} aria-hidden="true" />
                            </span>
                            General configuration
                        </h3>
                    </div>

                    <form onSubmit={handleSaveGeneral} className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div className="md:col-span-2 ent-form-group">
                            <label className="ent-label">Project name</label>
                            <input
                                type="text"
                                className="ent-input font-medium"
                                value={formData.name}
                                onChange={e => setFormData({ ...formData, name: e.target.value })}
                                required
                            />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Status</label>
                            <CustomSelect
                                searchable={false}
                                ariaLabel="Project status"
                                value={formData.status}
                                onChange={val => setFormData({ ...formData, status: val })}
                                options={[
                                    { label: 'Planning', value: 'planning' },
                                    { label: 'Active', value: 'active' },
                                    { label: 'On hold', value: 'on-hold' },
                                    { label: 'Completed', value: 'completed' },
                                    { label: 'Cancelled', value: 'cancelled' },
                                ]}
                            />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Budget</label>
                            <div className="relative">
                                <DollarSign className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 w-3.5 h-3.5" aria-hidden="true" />
                                <input
                                    type="number"
                                    className="ent-input pl-9 tabular-nums"
                                    value={formData.budget}
                                    onChange={e => setFormData({ ...formData, budget: e.target.value })}
                                />
                            </div>
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">Start date</label>
                            <input
                                type="date"
                                className="ent-input"
                                value={formData.startDate}
                                onChange={e => setFormData({ ...formData, startDate: e.target.value })}
                            />
                        </div>

                        <div className="ent-form-group">
                            <label className="ent-label">End date</label>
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
                                className="ent-textarea h-24 resize-none"
                                value={formData.description}
                                onChange={e => setFormData({ ...formData, description: e.target.value })}
                            />
                        </div>

                        <div className="md:col-span-2 flex justify-end">
                            <button type="submit" disabled={generalSaving} className="btn-primary gap-1.5 whitespace-nowrap">
                                {generalSaving ? <LoadingSpinner size="sm" /> : <Save size={14} aria-hidden="true" />}
                                Save changes
                            </button>
                        </div>
                    </form>
                </div>

                {/* Notifications & Danger Zone */}
                <div className="space-y-5">
                    <div className="ent-card p-5 space-y-3.5">
                        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                            <span className="w-7 h-7 rounded-lg bg-sky-50 text-sky-700 inline-flex items-center justify-center">
                                <Bell size={13} aria-hidden="true" />
                            </span>
                            Notifications
                        </h3>
                        <div className="space-y-2.5">
                            <label className="flex items-center justify-between p-3 bg-white/70 rounded-xl border border-slate-900/[0.08] cursor-pointer hover:bg-white transition-colors">
                                <span className="text-xs font-medium text-slate-900">Task updates</span>
                                <input type="checkbox" className="rounded border-slate-300 text-[#111827] h-4 w-4" defaultChecked />
                            </label>
                            <label className="flex items-center justify-between p-3 bg-white/70 rounded-xl border border-slate-900/[0.08] cursor-pointer hover:bg-white transition-colors">
                                <span className="text-xs font-medium text-slate-900">Deadlines</span>
                                <input type="checkbox" className="rounded border-slate-300 text-[#111827] h-4 w-4" defaultChecked />
                            </label>
                        </div>
                    </div>

                    {!isInternalProject && (
                    <div className="ent-card p-5 space-y-3.5">
                        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                            <span className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 inline-flex items-center justify-center">
                                <Eye size={13} aria-hidden="true" />
                            </span>
                            Client portal visibility
                        </h3>
                        <label
                            className={`flex items-start justify-between gap-3 p-3 bg-white/70 rounded-xl border border-slate-900/[0.08] transition-colors ${
                                canEditSettings && !savingPortalVisibility
                                    ? 'cursor-pointer hover:bg-white'
                                    : 'opacity-70 cursor-not-allowed'
                            }`}
                        >
                            <div className="min-w-0">
                                <span className="block text-xs font-medium text-slate-900">
                                    Show delivery team to client
                                </span>
                                <span className="block text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                                    Display assigned internal staff under the Client Portal Team tab. Off by default.
                                </span>
                            </div>
                            <input
                                type="checkbox"
                                className="rounded border-slate-300 text-[#111827] h-4 w-4 mt-0.5 shrink-0"
                                checked={showDeliveryTeamInPortal}
                                disabled={!canEditSettings || savingPortalVisibility}
                                onChange={(e) => void handleToggleDeliveryTeamInPortal(e.target.checked)}
                            />
                        </label>
                    </div>
                    )}

                    <div className="ent-card p-5 bg-rose-50/35 border-rose-200/70 space-y-3.5">
                        <h3 className="text-sm font-semibold text-rose-700 flex items-center gap-2">
                            <span className="w-7 h-7 rounded-full bg-rose-100 text-rose-700 inline-flex items-center justify-center">
                                <AlertTriangle size={13} aria-hidden="true" />
                            </span>
                            Danger zone
                        </h3>
                        <button type="button" onClick={handleDelete} className="ent-button-danger w-full gap-1.5 whitespace-nowrap">
                            <Trash2 size={13} aria-hidden="true" /> Delete project
                        </button>
                    </div>

                    {/* Automation & Integrations */}
                    <div className="ent-card p-5 space-y-4">
                        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                            <span className="w-7 h-7 rounded-full bg-violet-50 text-violet-700 inline-flex items-center justify-center">
                                <Zap size={13} aria-hidden="true" />
                            </span>
                            Automation &amp; integrations
                        </h3>
                        <p className="text-xs text-slate-600 leading-relaxed">
                            Teams webhooks, email alerts, and user mentions are managed through <strong>Automation rules</strong> for better flexibility and control.
                        </p>

                        <div className="space-y-3.5">
                            <div className="flex items-center gap-3 p-3 bg-violet-50/60 rounded-xl border border-violet-200/50">
                                <div className="w-8 h-8 rounded-full bg-violet-100 text-violet-700 flex items-center justify-center shrink-0">
                                    <Bell size={14} aria-hidden="true" />
                                </div>
                                <div className="min-w-0">
                                    <h4 className="text-xs font-semibold text-violet-900">Rule-based alerts</h4>
                                    <p className="text-[11px] text-violet-700/80">Configure who gets notified and when</p>
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={() => router.push(`/projects/${params.id}/automation`)}
                                className="btn-primary w-full gap-1.5 whitespace-nowrap"
                            >
                                <Zap size={14} aria-hidden="true" /> Configure automations
                            </button>

                            <div className="pt-3 border-t border-slate-900/[0.06]">
                                {loadingIntegrations ? <LoadingSpinner /> : (
                                    <div className="space-y-3">
                                        <div className="p-3.5 bg-white/70 rounded-xl border border-slate-900/[0.08] space-y-2">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="text-xs font-semibold text-slate-900">Slack</span>
                                                {integrations?.find((i: any) => i.provider === 'SLACK') && (
                                                    <span className="ent-badge ent-badge-success">Connected</span>
                                                )}
                                            </div>
                                            <input
                                                type="text"
                                                placeholder="Slack channel ID (e.g., C0123ABC456)"
                                                className="ent-input w-full"
                                                defaultValue={integrations?.find((i: any) => i.provider === 'SLACK')?.externalChannelId || ''}
                                                id="slack-channel"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => handleConnectSlack()}
                                                className="btn-secondary w-full whitespace-nowrap"
                                            >
                                                Connect Slack
                                            </button>
                                        </div>
                                        <div className="p-3.5 bg-white/70 rounded-xl border border-slate-900/[0.08] space-y-2">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="text-xs font-semibold text-slate-900">Microsoft Teams</span>
                                                {integrations?.find((i: any) => i.provider === 'MICROSOFT_TEAMS') && (
                                                    <span className="ent-badge ent-badge-success">Connected</span>
                                                )}
                                            </div>
                                            {teamsList.length > 0 && (
                                                <div className="space-y-2">
                                                    <CustomSelect
                                                        searchable
                                                        ariaLabel="Select Microsoft Team"
                                                        value={selectedTeamId}
                                                        onChange={(val) => {
                                                            setSelectedTeamId(val);
                                                            setSelectedTeamsChannelId('');
                                                        }}
                                                        options={[
                                                            { label: 'Select a Team…', value: '' },
                                                            ...teamsList.map((t) => ({ label: t.name, value: t.id })),
                                                        ]}
                                                    />
                                                    {selectedTeamId && teamChannels.length > 0 && (
                                                        <CustomSelect
                                                            searchable
                                                            ariaLabel="Select Teams channel"
                                                            value={selectedTeamsChannelId}
                                                            onChange={setSelectedTeamsChannelId}
                                                            options={[
                                                                { label: 'Select a Channel…', value: '' },
                                                                ...teamChannels.map((ch) => ({ label: `# ${ch.name}`, value: ch.id })),
                                                            ]}
                                                        />
                                                    )}
                                                </div>
                                            )}
                                            <input
                                                type="text"
                                                placeholder="Teams channel ID"
                                                className="ent-input w-full font-mono text-xs"
                                                value={selectedTeamsChannelId}
                                                onChange={(e) => setSelectedTeamsChannelId(e.target.value)}
                                                id="teams-channel"
                                            />
                                        </div>
                                        <button type="button" onClick={handleSaveIntegration} className="btn-primary w-full whitespace-nowrap">Save integration</button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Microsoft 365 calendar sync */}
                    <div className="ent-card p-5 space-y-3">
                        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                            <MicrosoftLogo className="w-4 h-4" />
                            Microsoft 365
                        </h3>
                        <p className="text-xs text-slate-500 leading-relaxed">
                            Push task due dates and milestones from this project to the connected Outlook calendar.
                        </p>
                        <PermissionGuard
                            module="Project"
                            action="update"
                            fallback={
                                <p className="text-xs text-slate-500">
                                    Project update permission required to sync calendars.
                                </p>
                            }
                        >
                            <button
                                type="button"
                                onClick={handleSyncCalendar}
                                disabled={calendarSyncing}
                                className="btn-primary w-full gap-2 whitespace-nowrap"
                            >
                                {calendarSyncing ? <LoadingSpinner size="sm" /> : <CalendarDays size={14} aria-hidden="true" />}
                                {calendarSyncing ? 'Syncing…' : 'Sync tasks to Outlook'}
                            </button>
                        </PermissionGuard>
                        <button
                            type="button"
                            onClick={handleDownloadCalendar}
                            disabled={calendarDownloading}
                            className="btn-secondary w-full gap-2 whitespace-nowrap"
                        >
                            {calendarDownloading ? <LoadingSpinner size="sm" /> : <Download size={14} aria-hidden="true" />}
                            {calendarDownloading ? 'Preparing…' : 'Download calendar (.ics)'}
                        </button>
                        {calendarSummary && (
                            <p
                                role="status"
                                aria-live="polite"
                                className="text-xs font-medium text-slate-600 flex items-center gap-1.5"
                            >
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 flex-shrink-0" aria-hidden="true" />
                                <RefreshCw size={11} aria-hidden="true" />
                                {calendarSummary}
                            </p>
                        )}
                        {calendarSyncError && (
                            <p
                                role="alert"
                                className="rounded-xl border border-rose-200 bg-rose-50/80 px-3.5 py-2.5 text-xs font-medium text-rose-700 leading-relaxed"
                            >
                                {calendarSyncError}
                            </p>
                        )}
                    </div>

                    {/* SharePoint Folder Lock & Sync */}
                    <div className="ent-card p-5 space-y-3.5">
                        <div className="flex items-center justify-between gap-2">
                            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                                <FolderOpen size={15} className="text-amber-600" />
                                SharePoint folder sync
                            </h3>
                            <span className={`ent-badge ${spConfig.configured ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                                {spConfig.configured ? 'Linked' : 'Not set'}
                            </span>
                        </div>
                        <p className="text-xs text-slate-500 leading-relaxed">
                            Lock this project&apos;s Files tab to one exact SharePoint folder. Nothing appears until linked.
                        </p>

                        {spLoading ? (
                            <LoadingSpinner size="sm" />
                        ) : (
                            <PermissionGuard
                                module="Project"
                                action="update"
                                fallback={
                                    <p className="text-xs text-slate-500 font-mono truncate">
                                        {spConfig.configured ? spConfig.config?.rootFolderPath : 'Project update permission required to link folders.'}
                                    </p>
                                }
                            >
                                <div className="space-y-3">
                                    {spConfig.configured && spConfig.config && (
                                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-1">
                                            <p className="text-[11px] font-semibold text-emerald-900">Active SharePoint path</p>
                                            <p className="text-xs font-mono text-emerald-800 break-all">
                                                {spConfig.config.rootFolderPath}
                                            </p>
                                            <p className="text-[11px] text-emerald-700">
                                                {spConfig.config.driveName || 'SharePoint'} · {spConfig.config.accessMode === 'user_delegated' ? 'Employee Microsoft ACL' : 'Company shared'}
                                            </p>
                                        </div>
                                    )}

                                    <div className="ent-form-group">
                                        <label className="ent-label">Access mode</label>
                                        <CustomSelect
                                            searchable={false}
                                            ariaLabel="SharePoint access mode"
                                            value={spAccessMode}
                                            onChange={(val) => setSpAccessMode(val as 'company' | 'user_delegated')}
                                            options={[
                                                { label: 'Company Microsoft 365 (all project members)', value: 'company' },
                                                { label: 'Personal Microsoft Login (SharePoint ACL)', value: 'user_delegated' },
                                            ]}
                                        />
                                    </div>

                                    <button
                                        type="button"
                                        disabled={spSaving}
                                        onClick={() => setSpPickerOpen(true)}
                                        className="btn-primary w-full gap-1.5 whitespace-nowrap"
                                    >
                                        <FolderOpen size={14} />
                                        Browse &amp; pick folder
                                    </button>

                                    <div className="flex gap-1.5">
                                        <input
                                            type="url"
                                            value={spLinkUrl}
                                            onChange={(e) => setSpLinkUrl(e.target.value)}
                                            placeholder="Or paste SharePoint folder URL…"
                                            className="ent-input flex-1 text-xs"
                                        />
                                        <button
                                            type="button"
                                            disabled={spSaving || !spLinkUrl.trim()}
                                            onClick={handleLinkSharePointUrl}
                                            aria-label="Link pasted SharePoint URL"
                                            className="btn-secondary !px-3 shrink-0"
                                        >
                                            <Link2 size={14} />
                                        </button>
                                    </div>

                                    <button
                                        type="button"
                                        disabled={spSaving}
                                        onClick={handleCreateSharePointFolder}
                                        className="btn-secondary w-full gap-1.5 whitespace-nowrap text-xs"
                                    >
                                        <FolderPlus size={14} />
                                        Create folder &amp; link automatically
                                    </button>

                                    {spConfig.configured && (
                                        <button
                                            type="button"
                                            disabled={spSaving}
                                            onClick={handleUnlinkSharePoint}
                                            className="ent-button-danger w-full gap-1.5 whitespace-nowrap text-xs"
                                        >
                                            <Unplug size={13} />
                                            Unlink SharePoint folder
                                        </button>
                                    )}
                                </div>
                            </PermissionGuard>
                        )}
                    </div>
                </div>
            </div>

            <SharePointFolderPickerDialog
                isOpen={spPickerOpen}
                onClose={() => setSpPickerOpen(false)}
                onSelect={handleSaveSharePointPicker}
            />

            {/* 2. Workflow Statuses (custom task columns) */}
            <div className="ent-card p-0 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-900/[0.06] flex flex-wrap justify-between items-center gap-4 bg-slate-50/70">
                    <div>
                        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                            <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 inline-flex items-center justify-center">
                                <List size={13} aria-hidden="true" />
                            </span>
                            Workflow statuses
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                            Board columns, task statuses, and portal visibility for this project
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => void fetchStatuses()}
                        disabled={workflowLoading}
                        className="btn-secondary gap-1.5 whitespace-nowrap"
                    >
                        <RefreshCw size={14} className={workflowLoading ? 'animate-spin' : undefined} aria-hidden="true" />
                        Refresh
                    </button>
                </div>

                <div className="p-5 sm:p-6 space-y-5">
                    {!canEditSettings && (
                        <p className="text-xs text-slate-500">
                            Project settings edit permission is required to change workflow statuses.
                        </p>
                    )}

                    {/* Add status */}
                    <form onSubmit={handleCreateStatus} className="rounded-xl border border-slate-900/[0.08] bg-white/70 p-4" aria-label="Add workflow status">
                        <h4 className="text-xs font-semibold text-slate-700 mb-3">Add status</h4>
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
                                    <p id="new-status-name-error" role="alert" className="mt-1 text-xs font-medium text-rose-600">
                                        {newStatusErrors.name}
                                    </p>
                                )}
                            </div>
                            <div className="md:col-span-3">
                                <label className="ent-label">Category</label>
                                <CustomSelect
                                    searchable={false}
                                    ariaLabel="Workflow status category"
                                    value={newStatus.category}
                                    onChange={(val) => setNewStatus((prev) => ({ ...prev, category: val as ProjectStatusCategory }))}
                                    disabled={!canEditSettings || creatingStatus}
                                    options={PROJECT_STATUS_CATEGORIES.map((category) => ({
                                        label: category.label,
                                        value: category.value,
                                    }))}
                                />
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
                                        className="h-9 w-10 shrink-0 rounded-xl border border-slate-200 bg-white p-0.5"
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
                                    <p id="new-status-color-error" role="alert" className="mt-1 text-xs font-medium text-rose-600">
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
                                    className="btn-primary w-full justify-center"
                                >
                                    {creatingStatus ? <LoadingSpinner size="sm" /> : <Plus size={14} aria-hidden="true" />}
                                </button>
                            </div>
                        </div>
                        <div className="mt-3 pt-3 border-t border-slate-900/[0.06] flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={newStatus.portalVisible}
                                    onChange={(e) => setNewStatus((prev) => ({ ...prev, portalVisible: e.target.checked }))}
                                    disabled={!canEditSettings || creatingStatus}
                                    className="rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                                />
                                Visible in Client Portal
                            </label>
                            <span className="text-[11px] text-slate-500">
                                Portal-visible statuses become columns &amp; status filters on the client project board (Review-category stages populate Ready for Review).
                            </span>
                        </div>
                        {newStatusErrors.general && (
                            <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700">
                                {newStatusErrors.general}
                            </p>
                        )}
                    </form>

                    {/* Status list */}
                    {workflowLoading ? (
                        <div className="space-y-2" aria-busy="true" aria-label="Loading workflow statuses">
                            {Array.from({ length: 4 }).map((_, index) => (
                                <div key={index} className="h-10 w-full shimmer rounded-xl" aria-hidden="true" />
                            ))}
                        </div>
                    ) : workflowError ? (
                        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
                            <p className="text-xs font-medium text-rose-700">{workflowError}</p>
                            <button
                                type="button"
                                onClick={() => void fetchStatuses()}
                                className="text-xs font-medium text-rose-700 underline"
                            >
                                Retry
                            </button>
                        </div>
                    ) : workflowStatuses.length === 0 ? (
                        <div className="py-10 text-center rounded-xl border border-dashed border-slate-900/[0.12] bg-white/50">
                            <List className="mx-auto h-7 w-7 text-slate-300" aria-hidden="true" />
                            <p className="mt-2 text-sm font-semibold text-slate-900">No workflow statuses yet</p>
                            <p className="mt-1 text-xs text-slate-500 max-w-sm mx-auto">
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
                                        <th scope="col" className="text-left">Status</th>
                                        <th scope="col" className="text-left">Category</th>
                                        <th scope="col" className="text-left">Color</th>
                                        <th scope="col" className="text-left">Portal</th>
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
                                                    <td className="text-right tabular-nums text-xs font-medium text-slate-400">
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
                                                                <span className="text-[13px] font-semibold text-slate-900 truncate">{status.name}</span>
                                                                <span className="font-mono text-[11px] text-slate-400">{status.key}</span>
                                                                {status.isDefault && (
                                                                    <span className="ent-badge ent-badge-lavender">Default</span>
                                                                )}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td>
                                                        {isEditing ? (
                                                            <CustomSelect
                                                                searchable={false}
                                                                portal
                                                                value={editDraft.category}
                                                                ariaLabel={`Category for ${status.name}`}
                                                                onChange={(val) => setEditDraft((prev) => ({ ...prev, category: val as ProjectStatusCategory }))}
                                                                disabled={savingStatusId === status.id}
                                                                options={PROJECT_STATUS_CATEGORIES.map((option) => ({
                                                                    label: option.label,
                                                                    value: option.value,
                                                                }))}
                                                            />
                                                        ) : (
                                                            <span className={`ent-badge ${category?.className || 'ent-badge-neutral'}`}>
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
                                                                        className="h-7 w-8 rounded-lg border border-slate-200 bg-white p-0.5"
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
                                                                <span className="font-mono text-xs text-slate-500">{status.color}</span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td>
                                                        {isEditing ? (
                                                            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={editDraft.portalVisible}
                                                                    onChange={(e) => setEditDraft((prev) => ({ ...prev, portalVisible: e.target.checked }))}
                                                                    disabled={savingStatusId === status.id}
                                                                />
                                                                Visible
                                                            </label>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                onClick={() => void handleTogglePortalVisible(status)}
                                                                disabled={!canEditSettings || savingStatusId === status.id}
                                                                title={
                                                                    canEditSettings
                                                                        ? status.portalVisible
                                                                            ? 'Click to hide from Client Portal'
                                                                            : 'Click to show in Client Portal'
                                                                        : undefined
                                                                }
                                                                className={`ent-badge inline-flex items-center gap-1 transition-opacity ${
                                                                    status.portalVisible ? 'ent-badge-success' : 'ent-badge-neutral'
                                                                } ${canEditSettings ? 'cursor-pointer hover:opacity-80' : 'cursor-default'} disabled:opacity-50`}
                                                            >
                                                                {status.portalVisible ? (
                                                                    <>
                                                                        <Eye size={10} aria-hidden="true" /> Portal
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                        <EyeOff size={10} aria-hidden="true" /> Hidden
                                                                    </>
                                                                )}
                                                            </button>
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
                                                                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-emerald-700 hover:bg-emerald-50 disabled:opacity-40"
                                                                    >
                                                                        {savingStatusId === status.id ? <LoadingSpinner size="sm" /> : <Check size={14} aria-hidden="true" />}
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={cancelEditStatus}
                                                                        aria-label={`Cancel editing ${status.name}`}
                                                                        title="Cancel"
                                                                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:bg-slate-100"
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
                                                                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none"
                                                                    >
                                                                        <ArrowUp size={14} aria-hidden="true" />
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => void handleMoveStatus(status.id, 1)}
                                                                        disabled={!canEditSettings || reorderingStatuses || index === workflowStatuses.length - 1}
                                                                        aria-label={`Move ${status.name} down`}
                                                                        title="Move down"
                                                                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none"
                                                                    >
                                                                        <ArrowDown size={14} aria-hidden="true" />
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => startEditStatus(status)}
                                                                        disabled={!canEditSettings}
                                                                        aria-label={`Edit ${status.name}`}
                                                                        title="Edit"
                                                                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none"
                                                                    >
                                                                        <Pencil size={14} aria-hidden="true" />
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => void handleDeleteStatus(status)}
                                                                        disabled={!canEditSettings || status.isDefault || deletingStatusId === status.id}
                                                                        aria-label={`Delete ${status.name}`}
                                                                        title={status.isDefault ? 'Default status cannot be deleted' : 'Delete'}
                                                                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-30 disabled:pointer-events-none"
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
                                                                <p role="alert" className="text-xs font-medium text-rose-600">{statusRowErrors[status.id]}</p>
                                                            )}
                                                            {isEditing && editStatusError && (
                                                                <p role="alert" className="text-xs font-medium text-rose-600">{editStatusError}</p>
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
                        <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="Workflow statuses">
                            {workflowStatuses.map((status, index) => {
                                const isEditing = editingStatusId === status.id;
                                const category = CATEGORY_BADGE[status.category];
                                return (
                                    <li key={status.id} className="p-4 space-y-2.5">
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="min-w-0">
                                                <p className="text-xs font-semibold text-slate-900 truncate">
                                                    <span className="text-slate-400 mr-1 tabular-nums">{index + 1}.</span>
                                                    {status.name}
                                                    <span className="ml-1.5 font-mono text-[11px] text-slate-400">{status.key}</span>
                                                    {status.isDefault && (
                                                        <span className="ml-1.5 ent-badge ent-badge-lavender">Default</span>
                                                    )}
                                                </p>
                                                <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                                                    <span className={`ent-badge ${category?.className || 'ent-badge-neutral'}`}>
                                                        {category?.label || status.category}
                                                    </span>
                                                    <span className="flex items-center gap-1 font-mono text-[11px] text-slate-500">
                                                        <span className="h-3 w-3 rounded-full border border-black/10" style={{ backgroundColor: status.color }} aria-hidden="true" />
                                                        {status.color}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => void handleTogglePortalVisible(status)}
                                                        disabled={!canEditSettings || savingStatusId === status.id}
                                                        className={`ent-badge inline-flex items-center gap-1 transition-opacity ${
                                                            status.portalVisible ? 'ent-badge-success' : 'ent-badge-neutral'
                                                        } ${canEditSettings ? 'cursor-pointer hover:opacity-80' : 'cursor-default'} disabled:opacity-50`}
                                                    >
                                                        {status.portalVisible ? (
                                                            <>
                                                                <Eye size={10} aria-hidden="true" /> Portal
                                                            </>
                                                        ) : (
                                                            <>
                                                                <EyeOff size={10} aria-hidden="true" /> Hidden
                                                            </>
                                                        )}
                                                    </button>
                                                </div>
                                            </div>
                                        </div>

                                        {isEditing ? (
                                            <div className="space-y-2.5 pt-2 border-t border-slate-900/[0.06]">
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
                                                <CustomSelect
                                                    searchable={false}
                                                    portal
                                                    value={editDraft.category}
                                                    ariaLabel={`Category for ${status.name}`}
                                                    onChange={(val) => setEditDraft((prev) => ({ ...prev, category: val as ProjectStatusCategory }))}
                                                    disabled={savingStatusId === status.id}
                                                    options={PROJECT_STATUS_CATEGORIES.map((option) => ({
                                                        label: option.label,
                                                        value: option.value,
                                                    }))}
                                                />
                                                <div className="flex items-center gap-2">
                                                    <input
                                                        type="color"
                                                        aria-label={`Pick status color for ${status.name}`}
                                                        value={colorPickerValue(editDraft.color)}
                                                        onChange={(e) => setEditDraft((prev) => ({ ...prev, color: e.target.value }))}
                                                        disabled={savingStatusId === status.id}
                                                        className="h-8 w-10 rounded-lg border border-slate-200 bg-white p-0.5"
                                                    />
                                                    <input
                                                        className="ent-input flex-1 font-mono"
                                                        value={editDraft.color}
                                                        aria-label={`Hex color for ${status.name}`}
                                                        onChange={(e) => setEditDraft((prev) => ({ ...prev, color: e.target.value }))}
                                                        disabled={savingStatusId === status.id}
                                                    />
                                                </div>
                                                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600">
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
                                                        className="btn-primary !py-1.5 !px-3 text-xs"
                                                    >
                                                        {savingStatusId === status.id ? 'Saving…' : 'Save'}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={cancelEditStatus}
                                                        className="btn-secondary !py-1.5 !px-3 text-xs"
                                                    >
                                                        Cancel
                                                    </button>
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="flex flex-wrap justify-end gap-1.5 pt-2 border-t border-slate-900/[0.06]">
                                                <button
                                                    type="button"
                                                    onClick={() => void handleMoveStatus(status.id, -1)}
                                                    disabled={!canEditSettings || reorderingStatuses || index === 0}
                                                    aria-label={`Move ${status.name} up`}
                                                    className="btn-secondary !py-1 !px-2.5 text-xs"
                                                >
                                                    Up
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => void handleMoveStatus(status.id, 1)}
                                                    disabled={!canEditSettings || reorderingStatuses || index === workflowStatuses.length - 1}
                                                    aria-label={`Move ${status.name} down`}
                                                    className="btn-secondary !py-1 !px-2.5 text-xs"
                                                >
                                                    Down
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => startEditStatus(status)}
                                                    disabled={!canEditSettings}
                                                    aria-label={`Edit ${status.name}`}
                                                    className="btn-secondary !py-1 !px-2.5 text-xs"
                                                >
                                                    Edit
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => void handleDeleteStatus(status)}
                                                    disabled={!canEditSettings || status.isDefault || deletingStatusId === status.id}
                                                    aria-label={`Delete ${status.name}`}
                                                    className="ent-button-danger !py-1 !px-2.5 text-xs"
                                                >
                                                    {deletingStatusId === status.id ? 'Deleting…' : 'Delete'}
                                                </button>
                                            </div>
                                        )}

                                        {(statusRowErrors[status.id] || (isEditing && editStatusError)) && (
                                            <div className="bg-rose-50/70 rounded-xl p-2.5 space-y-1">
                                                {statusRowErrors[status.id] && (
                                                    <p role="alert" className="text-xs font-medium text-rose-600">{statusRowErrors[status.id]}</p>
                                                )}
                                                {isEditing && editStatusError && (
                                                    <p role="alert" className="text-xs font-medium text-rose-600">{editStatusError}</p>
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

            {/* 3. Role Permissions */}
            <div className="ent-card p-0 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-900/[0.06] flex flex-wrap justify-between items-center gap-3 bg-slate-50/70">
                    <div>
                        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                            <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 inline-flex items-center justify-center">
                                <Shield size={13} aria-hidden="true" />
                            </span>
                            Role permissions
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                            Define granular access controls for project roles
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={handleSavePermissions}
                        disabled={saving}
                        className="btn-secondary gap-1.5 whitespace-nowrap"
                    >
                        {saving ? <LoadingSpinner size="sm" /> : <Save size={14} aria-hidden="true" />}
                        Update permissions
                    </button>
                </div>

                <div className="overflow-x-auto hidden md:block">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th className="text-left w-[22%]">Module</th>
                                {PROJECT_ROLES.map(role => (
                                    <th key={role.id} className="text-center">
                                        {role.label}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {PROJECT_PERMISSION_MODULES.map(module => (
                                <tr key={module.id}>
                                    <td>
                                        <div className="font-semibold text-slate-900">{module.label}</div>
                                        <p className="text-xs text-slate-500 mt-0.5">{module.description}</p>
                                    </td>
                                    {PROJECT_ROLES.map(role => (
                                        <td key={role.id}>
                                            <div className="flex flex-col gap-2 items-center">
                                                {module.actions.map(action => (
                                                    <label key={action} className="flex items-center gap-2 cursor-pointer">
                                                        <input
                                                            type="checkbox"
                                                            checked={permissions[role.id]?.[module.id]?.[action] ?? false}
                                                            onChange={() => togglePermission(role.id, module.id, action)}
                                                            className="rounded border-slate-300 text-[#111827] w-3.5 h-3.5"
                                                        />
                                                        <span className="text-xs capitalize text-slate-700">{action}</span>
                                                    </label>
                                                ))}
                                            </div>
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                {/* Mobile card layout (< md): same permission checkboxes */}
                <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="Project permissions">
                    {PROJECT_PERMISSION_MODULES.map(module => (
                        <li key={module.id} className="p-4 space-y-3">
                            <div>
                                <p className="font-semibold text-slate-900 text-xs">{module.label}</p>
                                <p className="text-xs text-slate-500 mt-0.5">{module.description}</p>
                            </div>
                            {PROJECT_ROLES.map(role => (
                                <fieldset key={role.id}>
                                    <legend className="text-xs font-medium text-slate-600 mb-1.5">
                                        {role.label}
                                    </legend>
                                    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                                        {module.actions.map(action => (
                                            <label key={action} className="flex items-center gap-1.5 text-xs capitalize font-medium text-slate-700">
                                                <input
                                                    type="checkbox"
                                                    checked={permissions[role.id]?.[module.id]?.[action] ?? false}
                                                    onChange={() => togglePermission(role.id, module.id, action)}
                                                    className="rounded border-slate-300 text-[#111827] w-3.5 h-3.5"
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
                <div className="px-5 py-4 border-b border-slate-900/[0.06] bg-slate-50/70">
                    <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                        <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-700 inline-flex items-center justify-center">
                            <Shield size={13} aria-hidden="true" />
                        </span>
                        API access
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                        Configure Client Portal API visibility (main client defaults &amp; member grants) and internal collection/folder/doc permissions
                    </p>
                </div>
                <div className="p-5 sm:p-6">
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
