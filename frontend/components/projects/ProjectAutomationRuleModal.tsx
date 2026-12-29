'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import api from '@/lib/api';
import { Dialog } from '@/components/ui/Dialog';
import { CustomSelect } from '@/components/ui/CustomSelect';
import {
    fallbackStatusLabel,
    projectStatusesApi,
    type ProjectStatusRecord,
} from '@/lib/api/project-statuses';

const LEGACY_AUTOMATION_STATUSES: Array<{ label: string; value: string; category: string }> = [
    { label: 'To Do', value: 'todo', category: 'todo' },
    { label: 'In Progress', value: 'in-progress', category: 'in_progress' },
    { label: 'Review', value: 'review', category: 'review' },
    { label: 'Done', value: 'done', category: 'done' },
];

interface ProjectAutomationRuleModalProps {
    projectId: string;
    statuses?: ProjectStatusRecord[];
    rule?: any; // Optional rule for editing
    onClose: () => void;
    onSuccess: () => void;
}

export default function ProjectAutomationRuleModal({ projectId, statuses: initialStatuses, rule, onClose, onSuccess }: ProjectAutomationRuleModalProps) {
    const isEditing = !!rule;
    const [step, setStep] = useState(1);
    const [loading, setLoading] = useState(false);
    const toast = useToast();

    const { data: fetchedStatuses } = useQuery({
        queryKey: ['project-statuses', projectId],
        queryFn: () => projectStatusesApi.list(projectId).then((list) => (Array.isArray(list) ? list : [])).catch(() => []),
        enabled: Boolean(projectId),
        initialData: initialStatuses,
    });

    const workflowStatuses = useMemo(() => {
        const raw = fetchedStatuses && fetchedStatuses.length > 0 ? fetchedStatuses : initialStatuses;
        if (raw && raw.length > 0) {
            return [...raw]
                .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
                .map((s) => ({ label: s.name, value: s.key, category: s.category }));
        }
        return LEGACY_AUTOMATION_STATUSES;
    }, [fetchedStatuses, initialStatuses]);

    const defaultDoneStatusKey = useMemo(
        () => workflowStatuses.find((s) => s.category === 'done')?.value || 'done',
        [workflowStatuses]
    );

    // Form State
    const [name, setName] = useState(rule?.name || '');
    const [triggerType, setTriggerType] = useState<string>(rule?.triggerType || 'TASK_STATUS_CHANGE');
    const [triggerConfig, setTriggerConfig] = useState<any>(
        rule?.triggerConfig || { from: '*', to: defaultDoneStatusKey }
    );
    const [actionType, setActionType] = useState<string>(rule?.actionType || 'SEND_EMAIL');
    const [actionConfig, setActionConfig] = useState<any>(rule?.actionConfig || { recipient: 'client', subject: '', body: '', useTemplate: 'none' });
    const [isActive, setIsActive] = useState<boolean>(rule ? rule.isActive : true);

    useEffect(() => {
        if (isEditing || triggerType !== 'TASK_STATUS_CHANGE') return;
        setTriggerConfig((prev: any) => {
            const exists = workflowStatuses.some((s) => s.value === prev?.to);
            if (prev?.to && prev.to !== '*' && exists) return prev;
            if (prev?.to === defaultDoneStatusKey) return prev;
            return { ...prev, to: defaultDoneStatusKey };
        });
    }, [isEditing, triggerType, workflowStatuses, defaultDoneStatusKey]);

    const fromStatusOptions = useMemo(() => {
        const base = [{ label: 'Any Status', value: '*' }, ...workflowStatuses.map((s) => ({ label: s.label, value: s.value }))];
        if (triggerConfig?.from && triggerConfig.from !== '*' && !base.some((o) => o.value === triggerConfig.from)) {
            base.push({ label: fallbackStatusLabel(triggerConfig.from), value: triggerConfig.from });
        }
        return base;
    }, [workflowStatuses, triggerConfig?.from]);

    const toStatusOptions = useMemo(() => {
        const base = [{ label: 'Any Status', value: '*' }, ...workflowStatuses.map((s) => ({ label: s.label, value: s.value }))];
        if (triggerConfig?.to && triggerConfig.to !== '*' && !base.some((o) => o.value === triggerConfig.to)) {
            base.push({ label: fallbackStatusLabel(triggerConfig.to), value: triggerConfig.to });
        }
        return base;
    }, [workflowStatuses, triggerConfig?.to]);

    const [showGuide, setShowGuide] = useState(false);

    const handleSubmit = async () => {
        if (!name) return toast.error('Rule name required');

        setLoading(true);
        try {
            const payload = {
                name,
                triggerType,
                triggerConfig,
                actionType,
                actionConfig,
                isActive
            };

            if (isEditing) {
                await api.put(`/projects/automation/${rule.id}`, payload);
                toast.success('Rule updated!');
            } else {
                await api.post(`/projects/${projectId}/automation`, payload);
                toast.success('Rule created!');
            }
            onSuccess();
            onClose();
        } catch (error) {
            toast.error(isEditing ? 'Failed to update rule' : 'Failed to create rule');
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog
            isOpen
            onClose={onClose}
            title={isEditing ? 'Edit rule' : 'Automation rule'}
            subtitle={isEditing ? 'Modify your project workflow trigger and action' : 'Automate notifications and follow-ups when project events happen'}
            maxWidth="lg"
        >
                    <div className="space-y-5 max-h-[70vh] overflow-y-auto custom-scrollbar pr-1">
                        {/* Name & Status */}
                        <div className="flex gap-4 items-end">
                            <div className="flex-1">
                                <label className="ent-label">Rule name</label>
                                <input
                                    type="text"
                                    value={name}
                                    onChange={e => setName(e.target.value)}
                                    placeholder="e.g. Alert lead on status change"
                                    className="ent-input font-medium"
                                    autoFocus
                                />
                            </div>
                            {isEditing && (
                                <div className="mb-1">
                                    <label className="flex items-center gap-2 cursor-pointer group">
                                        <div
                                            onClick={() => setIsActive(!isActive)}
                                            className={`relative w-10 h-5 rounded-full transition-colors ${isActive ? 'bg-[#111827]' : 'bg-slate-300'}`}
                                        >
                                            <div className={`absolute top-1 w-3 h-3 rounded-full bg-white transition-all ${isActive ? 'left-6' : 'left-1'}`} />
                                        </div>
                                        <span className="text-xs font-medium text-slate-600">Active</span>
                                    </label>
                                </div>
                            )}
                        </div>

                        {/* Trigger Section */}
                        <div className="rounded-xl bg-white/70 border border-slate-900/[0.08] p-4 sm:p-5 space-y-4">
                            <div className="flex items-center gap-2.5">
                                <span className="w-6 h-6 rounded-full bg-[#111827] text-white flex items-center justify-center text-[11px] font-semibold">1</span>
                                <span className="text-xs font-semibold text-slate-800">When this happens (trigger)</span>
                            </div>

                            <CustomSelect
                                value={triggerType}
                                onChange={(val) => {
                                    setTriggerType(val);
                                    // Auto-select sensible defaults for each trigger
                                    if (val === 'TASK_REMINDER') {
                                        setTriggerConfig({ daysBefore: 1 });
                                        setActionConfig({ ...actionConfig, recipient: 'assignee', useTemplate: 'reminder' });
                                    } else if (val === 'TASK_ASSIGNED') {
                                        setActionConfig({ ...actionConfig, recipient: 'assignee', useTemplate: 'assigned' });
                                    } else if (val === 'TASK_CREATED') {
                                        setActionConfig({ ...actionConfig, useTemplate: 'created' });
                                    } else if (val === 'TASK_STATUS_CHANGE') {
                                        setTriggerConfig({ from: '*', to: defaultDoneStatusKey });
                                        setActionConfig({ ...actionConfig, useTemplate: 'status' });
                                    } else if (val === 'MENTION_FOUND') {
                                        setActionConfig({ ...actionConfig, recipient: 'mentions', useTemplate: 'mention' });
                                    }
                                }}
                                options={[
                                    { label: 'Task Created', value: 'TASK_CREATED' },
                                    { label: 'Task Status Changed', value: 'TASK_STATUS_CHANGE' },
                                    { label: 'Task Assigned', value: 'TASK_ASSIGNED' },
                                    { label: 'New Comment Added', value: 'COMMENT_ADDED' },
                                    { label: 'User Mentioned (@user)', value: 'MENTION_FOUND' },
                                    { label: 'Task Reminder (Scheduled)', value: 'TASK_REMINDER' }
                                ]}
                                className="w-full"
                            />

                            {triggerType === 'TASK_STATUS_CHANGE' && (
                                <div className="flex items-center gap-3 animate-fade-in bg-white/80 p-3 rounded-lg border border-slate-900/[0.06]">
                                    <div className="flex-1">
                                        <label className="ent-label mb-1">From Status</label>
                                        <CustomSelect
                                            value={triggerConfig.from || '*'}
                                            onChange={(val) => setTriggerConfig({ ...triggerConfig, from: val })}
                                            options={fromStatusOptions}
                                            className="w-full"
                                        />
                                    </div>
                                    <div className="text-slate-300 mt-4">
                                        <ArrowRight size={14} />
                                    </div>
                                    <div className="flex-1">
                                        <label className="ent-label mb-1">To Status</label>
                                        <CustomSelect
                                            value={triggerConfig.to || defaultDoneStatusKey}
                                            onChange={(val) => setTriggerConfig({ ...triggerConfig, to: val })}
                                            options={toStatusOptions}
                                            className="w-full"
                                        />
                                    </div>
                                </div>
                            )}

                            {triggerType === 'TASK_REMINDER' && (
                                <div className="animate-fade-in bg-white/80 p-4 rounded-xl border border-slate-200/70 space-y-3">
                                    <label className="ent-label">Days before due date</label>
                                    <div className="flex items-center gap-3">
                                        <input
                                            type="number"
                                            min="1"
                                            max="30"
                                            className="ent-input w-24 font-semibold"
                                            value={triggerConfig.daysBefore || 1}
                                            onChange={(e) => setTriggerConfig({ ...triggerConfig, daysBefore: parseInt(e.target.value) })}
                                        />
                                        <span className="text-xs font-medium text-slate-600">days remaining</span>
                                    </div>
                                    <p className="text-xs text-slate-500 leading-relaxed">
                                        The system scans daily and notifies recipients when a task due date is this many days away.
                                    </p>
                                </div>
                            )}

                            {/* Advanced Conditional Filters (Priority & Task Type) */}
                            {triggerType !== 'TASK_REMINDER' && (
                                <div className="grid grid-cols-2 gap-3 animate-fade-in bg-white/80 p-3.5 rounded-xl border border-slate-200/70">
                                    <div>
                                        <label className="ent-label mb-1">Priority Condition</label>
                                        <CustomSelect
                                            value={triggerConfig.priority || '*'}
                                            onChange={(val) => setTriggerConfig({ ...triggerConfig, priority: val })}
                                            options={[
                                                { label: 'Any Priority', value: '*' },
                                                { label: 'Urgent', value: 'urgent' },
                                                { label: 'High', value: 'high' },
                                                { label: 'Medium', value: 'medium' },
                                                { label: 'Low', value: 'low' }
                                            ]}
                                            className="w-full"
                                        />
                                    </div>
                                    <div>
                                        <label className="ent-label mb-1">Task Type Condition</label>
                                        <CustomSelect
                                            value={triggerConfig.type || '*'}
                                            onChange={(val) => setTriggerConfig({ ...triggerConfig, type: val })}
                                            options={[
                                                { label: 'Any Type', value: '*' },
                                                { label: 'Task', value: 'task' },
                                                { label: 'Bug', value: 'bug' },
                                                { label: 'Story', value: 'story' },
                                                { label: 'Epic', value: 'epic' }
                                            ]}
                                            className="w-full"
                                        />
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Action Section */}
                        <div className="rounded-xl bg-white/70 border border-slate-900/[0.08] p-4 sm:p-5 space-y-4">
                            <div className="flex items-center gap-2.5">
                                <span className="w-6 h-6 rounded-full bg-[#111827] text-white flex items-center justify-center text-[11px] font-semibold">2</span>
                                <span className="text-xs font-semibold text-slate-800">Then do this (action &amp; channel)</span>
                            </div>

                            <CustomSelect
                                value={actionType}
                                onChange={(val) => {
                                    setActionType(val);
                                    if (['TEAMS_NOTIFICATION', 'SLACK_NOTIFICATION'].includes(val)) {
                                        setActionConfig({ ...actionConfig, recipient: 'custom' });
                                    }
                                }}
                                options={[
                                    { label: '📧 Send Email', value: 'SEND_EMAIL' },
                                    { label: '🔔 In-App Notification', value: 'IN_APP_NOTIFICATION' },
                                    { label: '💬 MS Teams Message', value: 'TEAMS_NOTIFICATION' },
                                    { label: '💼 Slack Message', value: 'SLACK_NOTIFICATION' }
                                ]}
                                className="w-full"
                            />

                            <div className="space-y-4 border-t border-slate-100 pt-4">
                                {['TEAMS_NOTIFICATION', 'SLACK_NOTIFICATION'].includes(actionType) ? (
                                    <div className="animate-fade-in space-y-3">
                                        <div className="flex justify-between items-center">
                                            <label className="ent-label">Webhook URL</label>
                                            <button
                                                type="button"
                                                onClick={() => setShowGuide(true)}
                                                className="text-[11px] font-medium text-slate-700 hover:text-slate-900 inline-flex items-center gap-1 bg-white px-2.5 py-1 rounded-lg border border-slate-200 hover:border-slate-300 transition-colors"
                                            >
                                                <Info size={12} /> Setup guide: {actionType === 'SLACK_NOTIFICATION' ? 'Slack' : 'Teams'} webhook
                                            </button>
                                        </div>
                                        <input
                                            type="url"
                                            placeholder="https://hooks.slack.com/services/..."
                                            className="ent-input"
                                            value={actionConfig.customEmail || ''}
                                            onChange={e => setActionConfig({ ...actionConfig, customEmail: e.target.value, recipient: 'custom' })}
                                        />
                                        <p className="text-xs text-slate-500">
                                            Incoming webhook URL from your {actionType === 'SLACK_NOTIFICATION' ? 'Slack' : 'Teams'} channel settings.
                                        </p>
                                    </div>
                                ) : (
                                    <>
                                        <div>
                                            <label className="ent-label">Recipient</label>
                                            <CustomSelect
                                                value={actionConfig.recipient}
                                                onChange={(val) => setActionConfig({ ...actionConfig, recipient: val, useTemplate: (val === 'mentions' || triggerType === 'MENTION_FOUND') ? 'mention' : 'none' })}
                                                options={[
                                                    { label: 'Task Assignee', value: 'assignee' },
                                                    { label: 'Mentioned Users (@)', value: 'mentions' },
                                                    { label: 'Project Client', value: 'client' },
                                                    { label: 'Project Managers', value: 'project_manager' },
                                                    { label: 'All Project Members', value: 'project_members' },
                                                    { label: 'Task Creator', value: 'task_creator' },
                                                    { label: 'Custom Email / External', value: 'custom' }
                                                ]}
                                                className="w-full"
                                            />
                                        </div>

                                        {actionConfig.recipient === 'custom' && (
                                            <div className="animate-fade-in">
                                                <label className="ent-label">Custom Email</label>
                                                <input
                                                    type="text"
                                                    placeholder="email@company.com"
                                                    className="ent-input"
                                                    value={actionConfig.customEmail || ''}
                                                    onChange={e => setActionConfig({ ...actionConfig, customEmail: e.target.value })}
                                                />
                                            </div>
                                        )}
                                    </>
                                )}

                                <div>
                                    <label className="ent-label">Template</label>
                                    <CustomSelect
                                        value={actionConfig.useTemplate}
                                        onChange={(val) => setActionConfig({ ...actionConfig, useTemplate: val })}
                                        options={[
                                            { label: 'Custom Message', value: 'none' },
                                            { label: 'Standard Mention Template', value: 'mention' },
                                            { label: 'Task Assignment Template', value: 'assigned' },
                                            { label: 'New Task Template', value: 'created' },
                                            { label: 'Status Update Template', value: 'status' },
                                            { label: '⏰ Task Reminder Template', value: 'reminder' }
                                        ]}
                                        className="w-full"
                                    />
                                </div>

                                {actionConfig.useTemplate === 'none' && (
                                    <div className="space-y-4 animate-fade-in">
                                        <div>
                                            <label className="ent-label">Subject</label>
                                                <input
                                                    type="text"
                                                    className="ent-input"
                                                    value={actionConfig.subject || ''}
                                                    onChange={e => setActionConfig({ ...actionConfig, subject: e.target.value })}
                                                    placeholder="Notification subject"
                                                />
                                        </div>
                                        <div>
                                            <div className="flex justify-between items-center mb-1">
                                                <label className="ent-label m-0">Message body</label>
                                                <span className="ent-badge ent-badge-lavender">Supports placeholders</span>
                                            </div>
                                            <textarea
                                                className="ent-textarea h-24 resize-none"
                                                value={actionConfig.body || ''}
                                                onChange={e => setActionConfig({ ...actionConfig, body: e.target.value })}
                                                placeholder="Enter your message content here..."
                                            />
                                        </div>
                                        <div className="bg-white/80 p-3.5 rounded-xl border border-slate-200/70">
                                            <span className="text-[11px] font-semibold text-slate-500 block mb-2">Available variables (click to copy)</span>
                                            <div className="flex flex-wrap gap-1.5">
                                                {[
                                                    { var: '{{taskTitle}}', label: 'Task Title' },
                                                    { var: '{{projectName}}', label: 'Project Name' },
                                                    { var: '{{assigneeName}}', label: 'Assignee Name' },
                                                    { var: '{{oldStatus}}', label: 'Old Status' },
                                                    { var: '{{newStatus}}', label: 'New Status' },
                                                    { var: '{{commenterName}}', label: 'Commenter' },
                                                    { var: '{{commentContent}}', label: 'Comment Body' },
                                                    { var: '{{creatorName}}', label: 'Task Creator' },
                                                    { var: '{{taskDescription}}', label: 'Task Desc.' }
                                                ].map(v => (
                                                    <button
                                                        key={v.var}
                                                        type="button"
                                                        onClick={() => {
                                                            navigator.clipboard.writeText(v.var);
                                                            toast.success(`Copied ${v.var}`);
                                                        }}
                                                        className="text-[11px] font-medium bg-slate-100/80 text-slate-700 hover:text-violet-700 hover:bg-violet-50 border border-slate-200/70 hover:border-violet-200 px-2.5 py-1 rounded-full transition-colors select-none"
                                                        title="Click to copy placeholder"
                                                    >
                                                        {v.var} ({v.label})
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>

                    </div>

                    <div className="mt-6 pt-4 border-t border-slate-100 flex justify-end gap-2.5">
                        <button
                            type="button"
                            onClick={onClose}
                            className="btn-secondary whitespace-nowrap"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={handleSubmit}
                            disabled={loading}
                            className="btn-primary flex items-center gap-2 whitespace-nowrap"
                        >
                            {loading && <div className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin" />}
                            {isEditing ? 'Update rule' : 'Create rule'}
                        </button>
                    </div>

                    {showGuide && (
                        <WebhookGuideModal
                            type={actionType === 'SLACK_NOTIFICATION' ? 'slack' : 'teams'}
                            onClose={() => setShowGuide(false)}
                        />
                    )}
        </Dialog>
    );
}

import { Info } from 'lucide-react';
import WebhookGuideModal from './WebhookGuideModal';
