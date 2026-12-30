'use client';

import React, { useEffect, useState } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { Paperclip, AlertCircle } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import api from '@/lib/api';
import Portal from '@/components/ui/Portal';
import { Dialog } from '@/components/ui/Dialog';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { usePortalPermission } from '@/lib/portal-access';
import { getProjectTeamRoles, type ProjectClientMember } from '@/lib/api/portal-team';

import dynamic from 'next/dynamic';

// Heavy component — lazy-loaded client-side (bundle + first paint).
const RichTextEditor = dynamic(() => import('@/components/ui/RichTextEditor'), {
  ssr: false,
  loading: () => <div className="h-48 w-full animate-pulse rounded-md bg-slate-100" />,
});

interface PortalCreateIssueModalProps {
    projectId: string;
    onClose: () => void;
    onSuccess: () => void;
    projectClientMembers?: Array<{
        id?: string;
        clientTeamMemberId?: string;
        clientTeamMember?: { id: string; name: string; email?: string };
    }>;
}

export default function PortalCreateIssueModal({ projectId, onClose, onSuccess, projectClientMembers }: PortalCreateIssueModalProps) {
    const [files, setFiles] = useState<File[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [clientMembers, setClientMembers] = useState<ProjectClientMember[]>([]);
    const [clientAssigneeIds, setClientAssigneeIds] = useState<string[]>([]);
    const canUploadDocuments = usePortalPermission('uploadDocuments', projectId);
    const toast = useToast();
    const { register, control, handleSubmit, formState: { errors } } = useForm();

    // Use preloaded project clientMembers when available (works for both main client and
    // client_member with canManageTasks), falling back to /portal/team/projects/:id/members.
    useEffect(() => {
        if (Array.isArray(projectClientMembers) && projectClientMembers.length > 0) {
            setClientMembers(
                projectClientMembers
                    .filter((cm) => cm.clientTeamMember?.id || cm.clientTeamMemberId)
                    .map((cm) => ({
                        id: cm.id || cm.clientTeamMemberId || cm.clientTeamMember!.id,
                        projectId,
                        clientTeamMemberId: cm.clientTeamMemberId || cm.clientTeamMember!.id,
                        role: 'member',
                        joinedAt: '',
                        flags: {
                            canManageTasks: true,
                            canReviewMilestones: false,
                            canUploadDocuments: false,
                            canComment: true,
                            canViewBudget: false,
                        },
                        clientTeamMember: cm.clientTeamMember
                            ? {
                                id: cm.clientTeamMember.id,
                                name: cm.clientTeamMember.name,
                                email: cm.clientTeamMember.email || '',
                                status: 'active',
                            }
                            : undefined,
                    }))
            );
            return;
        }
        getProjectTeamRoles(projectId)
            .then(setClientMembers)
            .catch(() => setClientMembers([]));
    }, [projectId, projectClientMembers]);

    const onSubmit = async (data: any) => {
        setIsLoading(true);
        try {
            // JSON body: clientAssigneeIds array backend ko array hi milti hai (multipart
            // me ye field string ban jati hai). Files create ke baad documents endpoint se.
            const created = await api.post('/portal/tasks', {
                projectId,
                title: data.title,
                description: data.description || '',
                priority: data.priority,
                type: data.type, // 'issue' or 'bug' or 'feat'
                ...(clientAssigneeIds.length > 0 ? { clientAssigneeIds } : {}),
            });

            toast.success('Issue reported successfully');

            if (files.length > 0 && created.data?.id) {
                const formData = new FormData();
                files.forEach(file => formData.append('files', file));
                try {
                    await api.post(`/portal/tasks/${created.data.id}/documents`, formData, {
                        headers: { 'Content-Type': 'multipart/form-data' }
                    });
                } catch {
                    toast.warning('Attachments could not be uploaded');
                }
            }

            onSuccess();
            onClose();
        } catch (error) {
            console.error(error);
            toast.error('Failed to submit issue');
        } finally {
            setIsLoading(false);
        }
    };

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (!e.target.files) return;
        const selected = Array.from(e.target.files);
        const MAX_BYTES = 10 * 1024 * 1024;
        const BLOCKED_EXT = new Set(['.exe', '.bat', '.cmd', '.sh', '.js', '.mjs', '.html', '.htm', '.svg', '.php']);
        const valid: File[] = [];
        for (const f of selected) {
            const ext = f.name.includes('.') ? f.name.slice(f.name.lastIndexOf('.')).toLowerCase() : '';
            if (f.size > MAX_BYTES) {
                toast.error(`"${f.name}" exceeds the 10 MB limit`);
                continue;
            }
            if (BLOCKED_EXT.has(ext)) {
                toast.error(`"${f.name}" is not a permitted file type`);
                continue;
            }
            valid.push(f);
        }
        setFiles(valid);
    };

    return (
        <Portal>
            <Dialog isOpen={true} onClose={onClose} title="Report New Issue" subtitle="Submit a bug report or feature request for this project." maxWidth="4xl">
                <div className="p-5 sm:p-6">
                    {/* Form */}
                    <div className="max-h-[72vh] overflow-y-auto pr-1">
                        <form id="issue-form" onSubmit={handleSubmit(onSubmit)} className="space-y-5">

                             {/* Title */}
                            <div className="ent-form-group">
                                <label className="ent-label">Issue Title <span className="text-rose-500">*</span></label>

                                <input
                                    {...register('title', { required: 'Title is required' })}
                                    className="ent-input text-sm"
                                    placeholder="e.g., Login page not loading on mobile"
                                />
                                {errors.title && <span className="text-xs font-bold text-rose-500 flex items-center gap-1 mt-1"><AlertCircle size={10} /> {errors.title.message as string}</span>}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
                                {/* Type */}
                                <div className="ent-form-group">
                                    <label className="ent-label">Issue Type</label>
                                    <Controller
                                        name="type"
                                        control={control}
                                        defaultValue="issue"
                                        render={({ field }) => (
                                            <CustomSelect
                                                value={field.value}
                                                onChange={field.onChange}
                                                options={[
                                                    { label: 'General Issue', value: 'issue' },
                                                    { label: 'Bug Report', value: 'bug' },
                                                    { label: 'Feature Request', value: 'feature' }
                                                ]}
                                                className="w-full"
                                            />
                                        )}
                                    />
                                </div>

                                {/* Priority */}
                                <div className="ent-form-group">
                                    <label className="ent-label">Priority</label>
                                    <Controller
                                        name="priority"
                                        control={control}
                                        defaultValue="medium"
                                        render={({ field }) => (
                                            <CustomSelect
                                                value={field.value}
                                                onChange={field.onChange}
                                                options={[
                                                    { label: 'Medium', value: 'medium' },
                                                    { label: 'High', value: 'high' },
                                                    { label: 'Urgent', value: 'urgent' },
                                                    { label: 'Low', value: 'low' }
                                                ]}
                                                className="w-full"
                                            />
                                        )}
                                    />
                                </div>
                            </div>

                            {clientMembers.length > 0 && (
                                <div className="ent-form-group">
                                    <label className="ent-label">Assignees</label>
                                    <MultiSelect
                                        value={clientAssigneeIds}
                                        onChange={setClientAssigneeIds}
                                        options={clientMembers.map(member => ({
                                            label: member.clientTeamMember?.name || 'Team member',
                                            value: member.clientTeamMemberId,
                                            description: member.clientTeamMember?.email
                                        }))}
                                        placeholder="Select team members"
                                    />
                                </div>
                            )}

                            {/* Description */}
                            <div className="ent-form-group">
                                <label className="ent-label">Description</label>
                                <div className="rounded-lg border border-slate-900/[0.08] focus-within:ring-2 focus-within:ring-slate-900/15 focus-within:border-slate-900/30 transition-all">
                                    <Controller
                                        name="description"
                                        control={control}
                                        defaultValue=""
                                        render={({ field }) => (
                                            <RichTextEditor
                                                value={field.value}
                                                onChange={field.onChange}
                                                placeholder="Provide detailed steps to reproduce, expected behavior, or specific requirements..."
                                                className="min-h-[210px] border-none"
                                            />
                                        )}
                                    />
                                </div>
                            </div>

                            {/* Attachments */}
                            {canUploadDocuments && (
                                <div className="ent-form-group">
                                    <label className="ent-label">Attachments</label>
                                    <div className="border-2 border-dashed border-slate-900/[0.14] rounded-xl p-6 text-center bg-white/55 hover:bg-white hover:border-slate-900/25 transition-all cursor-pointer group relative">
                                        <input
                                            type="file"
                                            multiple
                                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                                            onChange={handleFileChange}
                                        />
                                        <div className="flex flex-col items-center gap-3 pointer-events-none">
                                            <div className="w-10 h-10 rounded-lg bg-white border border-slate-900/[0.08] flex items-center justify-center transition-all text-slate-500 group-hover:text-slate-900">
                                                <Paperclip size={18} />
                                            </div>
                                            <div>
                                                <p className="text-xs font-bold text-slate-600 group-hover:text-slate-900">
                                                    {files.length > 0 ? `${files.length} files selected` : 'Drop details or screenshots here'}
                                                </p>
                                                <p className="text-[10px] text-slate-400 mt-1">Supports PNG, JPG, PDF, DOCX (Max 10MB)</p>
                                            </div>
                                        </div>
                                    </div>
                                    {files.length > 0 && (
                                        <div className="flex flex-wrap gap-2 mt-2">
                                            {files.map((f, i) => (
                                                <span key={i} className="inline-flex items-center px-2 py-1 rounded bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600">
                                                    {f.name}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}

                        </form>
                    </div>

                    {/* Footer */}
                    <div className="pt-4 mt-5 border-t border-slate-100 flex justify-end gap-3">
                        <button
                            type="button"
                            onClick={onClose}
                            className="ent-button-secondary"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            form="issue-form"
                            disabled={isLoading}
                            className="btn-primary"
                        >
                            {isLoading && <div className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin mr-2" />}
                            Submit Issue
                        </button>
                    </div>
                </div>
            </Dialog>
        </Portal>
    );
}
