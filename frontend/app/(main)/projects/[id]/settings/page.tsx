'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Save, AlertTriangle, Shield, Archive, Trash2, Bell, Briefcase, Calendar, CalendarDays, DollarSign, RefreshCw, Zap } from 'lucide-react';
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
import AccessDenied from '@/components/AccessDenied';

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
            const slackChannelId = (document.getElementById('slack-channel') as HTMLInputElement).value;
            const teamsChannelId = (document.getElementById('teams-channel') as HTMLInputElement).value;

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
        } catch (error) {
            console.error(error);
            toast.error('Failed to save integrations');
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

            {/* 2. Role Permissions Matrix */}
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

                <div className="overflow-x-auto">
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
            </div>
        </div>
    );
}
