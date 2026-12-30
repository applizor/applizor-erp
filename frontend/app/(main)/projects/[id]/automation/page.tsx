'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Zap, Trash2, ArrowRight, Mail, Bell, History } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Dialog } from '@/components/ui/Dialog';
import ProjectAutomationRuleModal from '@/components/projects/ProjectAutomationRuleModal';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import AccessDenied from '@/components/AccessDenied';
import { Edit2 } from 'lucide-react';
import { formatDateTime } from '@/lib/format';
import { fallbackStatusLabel, projectStatusesApi, type ProjectStatusRecord } from '@/lib/api/project-statuses';

export default function ProjectAutomationPage({ params }: { params: { id: string } }) {
    const [project, setProject] = useState<any>(null);
    const projectPerms = useProjectPermissions(project);
    const [rules, setRules] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [selectedRule, setSelectedRule] = useState<any>(null);
    const toast = useToast();

    // Logs dialog state
    const [selectedRuleForLogs, setSelectedRuleForLogs] = useState<any>(null);
    const [logs, setLogs] = useState<any[]>([]);
    const [loadingLogs, setLoadingLogs] = useState(false);

    useEffect(() => {
        fetchRules();
    }, [params.id]);

    const { data: workflowStatuses = [] } = useQuery<ProjectStatusRecord[]>({
        queryKey: ['project-statuses', params.id],
        queryFn: () => projectStatusesApi.list(params.id).then((list) => (Array.isArray(list) ? list : [])).catch(() => []),
        enabled: Boolean(params.id),
    });

    const statusMetaByKey = useMemo(() => {
        const map = new Map<string, ProjectStatusRecord>();
        for (const s of workflowStatuses) {
            map.set(s.key, s);
            map.set(s.key.toLowerCase(), s);
        }
        return map;
    }, [workflowStatuses]);

    const renderStatusLabel = (rawKey?: string | null) => {
        if (!rawKey || rawKey === '*') return <span className="font-medium text-slate-700">Any</span>;
        const meta = statusMetaByKey.get(rawKey) || statusMetaByKey.get(rawKey.toLowerCase());
        return (
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                {meta?.color && (
                    <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: meta.color }} aria-hidden="true" />
                )}
                {meta?.name || fallbackStatusLabel(rawKey)}
            </span>
        );
    };

    const fetchRules = async () => {
        try {
            const [rulesRes, projectRes] = await Promise.all([
                api.get(`/projects/${params.id}/automation`),
                api.get(`/projects/${params.id}`)
            ]);
            setRules(rulesRes.data);
            setProject(projectRes.data);
        } catch (error) {
            console.error(error);
        } finally {
            setLoading(false);
        }
    };

    const fetchLogs = async (ruleId: string) => {
        try {
            setLoadingLogs(true);
            const res = await api.get(`/projects/automation/${ruleId}/logs`);
            setLogs(res.data || []);
        } catch (error) {
            toast.error('Failed to load execution logs');
        } finally {
            setLoadingLogs(false);
        }
    };

    const handleDelete = async (ruleId: string) => {
        if (!confirm('Are you sure you want to delete this rule?')) return;
        try {
            await api.delete(`/projects/automation/${ruleId}`);
            setRules(rules.filter(r => r.id !== ruleId));
            toast.success('Rule deleted');
        } catch (error) {
            toast.error('Failed to delete rule');
        }
    };

    const getTriggerLabel = (type: string) => {
        switch (type) {
            case 'TASK_CREATED': return 'Task Created';
            case 'TASK_STATUS_CHANGE': return 'Status Change';
            case 'TASK_ASSIGNED': return 'Assignment';
            case 'COMMENT_ADDED': return 'New Comment';
            case 'MENTION_FOUND': return 'Mention (@)';
            case 'TASK_REMINDER': return 'Task Reminder';
            default: return type;
        }
    };

    const getActionIcon = (type: string) => {
        switch (type) {
            case 'SEND_EMAIL': return <Mail size={11} aria-hidden="true" />;
            case 'IN_APP_NOTIFICATION': return <Bell size={11} aria-hidden="true" />;
            case 'TEAMS_NOTIFICATION': return <span className="text-[10px] font-semibold">TM</span>;
            case 'SLACK_NOTIFICATION': return <span className="text-[10px] font-semibold">SL</span>;
            default: return <Mail size={11} aria-hidden="true" />;
        }
    };

    const getActionLabel = (type: string) => {
        switch (type) {
            case 'SEND_EMAIL': return 'Email';
            case 'IN_APP_NOTIFICATION': return 'In-app';
            case 'TEAMS_NOTIFICATION': return 'Teams';
            case 'SLACK_NOTIFICATION': return 'Slack';
            default: return type.replace('_NOTIFICATION', '');
        }
    };

    if (loading) return <div className="p-12 flex justify-center"><LoadingSpinner /></div>;

    if (!projectPerms.can('automation', 'edit')) {
        return <AccessDenied />;
    }

    return (
        <div className="space-y-5 pb-12">
            <div className="flex flex-wrap justify-between items-center gap-4">
                <div className="flex items-start sm:items-center gap-3">
                    <span className="w-9 h-9 rounded-full bg-violet-50 text-violet-700 inline-flex items-center justify-center shrink-0">
                        <Zap size={17} aria-hidden="true" />
                    </span>
                    <div>
                        <h2 className="text-lg font-semibold text-slate-900 tracking-tight">
                            Automation rules
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5 max-w-xl">
                            Automated notifications and workflows across email, Teams, Slack, and in-app channels.
                        </p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={() => {
                        setSelectedRule(null);
                        setIsModalOpen(true);
                    }}
                    className="btn-primary gap-1.5 whitespace-nowrap"
                >
                    <Plus size={15} aria-hidden="true" /> New rule
                </button>
            </div>

            {rules.length === 0 ? (
                <div className="ent-card border-dashed py-14 px-6 text-center">
                    <div className="w-12 h-12 rounded-full bg-violet-50 text-violet-700 flex items-center justify-center mx-auto mb-3.5">
                        <Zap size={22} aria-hidden="true" />
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 mb-1">No automation rules yet</h3>
                    <p className="text-slate-500 text-xs max-w-xs mx-auto mb-5">
                        Create your first rule to automate alerts and reduce manual updates.
                    </p>
                    <button
                        type="button"
                        onClick={() => {
                            setSelectedRule(null);
                            setIsModalOpen(true);
                        }}
                        className="btn-primary whitespace-nowrap"
                    >
                        Create your first rule
                    </button>
                </div>
            ) : (
                <div className="grid grid-cols-1 gap-3">
                    {rules.map(rule => (
                        <div key={rule.id} className="ent-card ent-card-interactive p-4 sm:px-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 group">
                            <div className="flex items-start gap-3.5 min-w-0 flex-1 w-full">
                                <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${rule.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                                    <Zap size={18} aria-hidden="true" />
                                </div>
                                <div className="min-w-0">
                                    <h4 className="font-semibold text-slate-900 text-sm mb-1.5 truncate">{rule.name}</h4>
                                    <div className="flex flex-wrap items-center gap-2 text-xs">
                                        <span className="ent-badge ent-badge-neutral">
                                            {getTriggerLabel(rule.triggerType)}
                                        </span>
                                        <ArrowRight size={12} className="text-slate-400" aria-hidden="true" />
                                        <span className="ent-badge ent-badge-lavender">
                                            {getActionIcon(rule.actionType)}
                                            {getActionLabel(rule.actionType)}
                                        </span>
                                    </div>

                                    {/* Description */}
                                    <div className="mt-2.5 text-xs text-slate-500 flex flex-wrap items-center gap-2">
                                        {rule.triggerType === 'TASK_STATUS_CHANGE' ? (
                                            <span className="inline-flex items-center gap-1.5">
                                                Status: {renderStatusLabel(rule.triggerConfig?.from)}
                                                <ArrowRight size={11} aria-hidden="true" />
                                                {renderStatusLabel(rule.triggerConfig?.to)}
                                            </span>
                                        ) : rule.triggerType === 'MENTION_FOUND' ? (
                                            <span>Triggers on @mention in comments</span>
                                        ) : rule.triggerType === 'TASK_ASSIGNED' ? (
                                            <span>Triggers on task assignment</span>
                                        ) : rule.triggerType === 'TASK_REMINDER' ? (
                                            <span>Notify {rule.triggerConfig?.daysBefore || 1} day(s) before due date</span>
                                        ) : (
                                            <span>Triggers on task creation</span>
                                        )}

                                        {/* Optional Priority & Type Indicators */}
                                        {rule.triggerConfig?.priority && rule.triggerConfig.priority !== '*' && (
                                            <span className="ent-badge ent-badge-neutral">
                                                Priority: {rule.triggerConfig.priority}
                                            </span>
                                        )}
                                        {rule.triggerConfig?.type && rule.triggerConfig.type !== '*' && (
                                            <span className="ent-badge ent-badge-neutral">
                                                Type: {rule.triggerConfig.type}
                                            </span>
                                        )}
                                    </div>
                                </div>
                            </div>

                            <div className="flex items-center justify-between md:justify-end gap-3 w-full md:w-auto pt-3 md:pt-0 border-t md:border-t-0 border-slate-100 shrink-0">
                                <span className={`ent-badge ${rule.isActive ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                                    {rule.isActive ? 'Active' : 'Inactive'}
                                </span>
                                <div className="flex items-center gap-1">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSelectedRuleForLogs(rule);
                                            fetchLogs(rule.id);
                                        }}
                                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-500 hover:text-violet-700 hover:bg-violet-50 transition-colors"
                                        title="Execution history"
                                        aria-label={`Execution history for ${rule.name}`}
                                    >
                                        <History size={15} aria-hidden="true" />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSelectedRule(rule);
                                            setIsModalOpen(true);
                                        }}
                                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                                        title="Edit rule"
                                        aria-label={`Edit ${rule.name}`}
                                    >
                                        <Edit2 size={15} aria-hidden="true" />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleDelete(rule.id)}
                                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                                        title="Delete rule"
                                        aria-label={`Delete ${rule.name}`}
                                    >
                                        <Trash2 size={15} aria-hidden="true" />
                                    </button>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {isModalOpen && (
                <ProjectAutomationRuleModal
                    projectId={params.id}
                    statuses={workflowStatuses}
                    rule={selectedRule}
                    onClose={() => {
                        setIsModalOpen(false);
                        setSelectedRule(null);
                    }}
                    onSuccess={fetchRules}
                />
            )}

            {/* Execution logs popup */}
            {selectedRuleForLogs && (
                <Dialog
                    isOpen={true}
                    onClose={() => setSelectedRuleForLogs(null)}
                    title="Execution history"
                    subtitle={`Rule: ${selectedRuleForLogs.name}`}
                    maxWidth="lg"
                >
                    <div className="max-h-[50vh] overflow-y-auto custom-scrollbar space-y-2.5">
                        {loadingLogs ? (
                            <div className="py-8 text-center"><LoadingSpinner /></div>
                        ) : logs.length === 0 ? (
                            <div className="text-center py-8 text-slate-500 text-xs">No executions recorded yet.</div>
                        ) : (
                            <div className="space-y-2.5">
                                {logs.map((log) => (
                                    <div key={log.id} className="bg-white/75 p-4 rounded-xl border border-slate-900/[0.08]">
                                        <div className="flex justify-between items-center mb-2 gap-2">
                                            <span className={`ent-badge capitalize ${log.status === 'success' ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                                                {log.status}
                                            </span>
                                            <span className="text-[11px] text-slate-500 tabular-nums">
                                                {formatDateTime(log.executedAt)}
                                            </span>
                                        </div>
                                        <p className="text-xs text-slate-700 font-medium mb-1">{log.message}</p>
                                        {log.details && (
                                            <pre className="text-[11px] bg-white p-3 rounded-xl border border-slate-200/60 overflow-x-auto text-slate-600 font-mono mt-2 select-all max-h-32">
                                                {JSON.stringify(log.details, null, 2)}
                                            </pre>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                    <div className="pt-4 mt-4 border-t border-slate-900/[0.06] flex justify-end">
                        <button
                            type="button"
                            onClick={() => setSelectedRuleForLogs(null)}
                            className="btn-secondary"
                        >
                            Close
                        </button>
                    </div>
                </Dialog>
            )}
        </div>
    );
}
