'use client';

import React, { useEffect, useState } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { X, Paperclip, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import api from '@/lib/api';
import Portal from '@/components/ui/Portal';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { getProjectTeamRoles, type ProjectClientMember } from '@/lib/api/portal-team';
import { isMainClient } from '@/lib/portal-access';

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
}

export default function PortalCreateIssueModal({ projectId, onClose, onSuccess }: PortalCreateIssueModalProps) {
    const [files, setFiles] = useState<File[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [clientMembers, setClientMembers] = useState<ProjectClientMember[]>([]);
    const [clientAssigneeIds, setClientAssigneeIds] = useState<string[]>([]);
    const toast = useToast();
    const { register, control, handleSubmit, formState: { errors } } = useForm();

    // Client assignee options: project team endpoint sirf main client ke liye khula hai,
    // isliye member session me field chup rehti hai (backend create member ke liye
    // clientAssigneeIds tabhi accept karta hai jab manage-tasks flag ho).
    useEffect(() => {
        if (!isMainClient()) return;
        getProjectTeamRoles(projectId)
            .then(setClientMembers)
            .catch(() => setClientMembers([]));
    }, [projectId]);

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
        if (e.target.files) {
            setFiles(Array.from(e.target.files));
        }
    };

    return (
        <Portal>
            <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-[100] flex justify-center items-center p-4 animate-fade-in">
                <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden animate-zoom-in">

                    {/* Header */}
                    <div className="px-6 py-5 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                        <div>
                            <h3 className="text-lg font-black text-slate-900 tracking-tight">Report New Issue</h3>
                            <p className="text-xs text-slate-500 font-medium">Submit a bug report or feature request for this project.</p>
                        </div>
                        <button
                            onClick={onClose}
                            className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-200 rounded-full transition-colors"
                        >
                            <X size={20} />
                        </button>
                    </div>

                    {/* Form */}
                    <div className="flex-1 overflow-y-auto p-6 md:p-8">
                        <form id="issue-form" onSubmit={handleSubmit(onSubmit)} className="space-y-6">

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

                            <div className="grid grid-cols-2 gap-6">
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
                                    <label className="ent-label">Client Assignees</label>
                                    <MultiSelect
                                        value={clientAssigneeIds}
                                        onChange={setClientAssigneeIds}
                                        options={clientMembers.map(member => ({
                                            label: member.clientTeamMember?.name || 'Client member',
                                            value: member.clientTeamMemberId,
                                            description: member.clientTeamMember?.email
                                        }))}
                                        placeholder="Select client team members"
                                    />
                                </div>
                            )}

                            {/* Description */}
                            <div className="ent-form-group">
                                <label className="ent-label">Description</label>
                                <div className="rounded-md border border-slate-200 overflow-hidden focus-within:ring-2 focus-within:ring-primary-500/10 focus-within:border-primary-500/50 transition-all">
                                    <Controller
                                        name="description"
                                        control={control}
                                        defaultValue=""
                                        render={({ field }) => (
                                            <RichTextEditor
                                                value={field.value}
                                                onChange={field.onChange}
                                                placeholder="Provide detailed steps to reproduce, expected behavior, or specific requirements..."
                                                className="min-h-[150px] border-none"
                                            />
                                        )}
                                    />
                                </div>
                            </div>

                            {/* Attachments */}
                            <div className="ent-form-group">
                                <label className="ent-label">Attachments</label>
                                <div className="border-2 border-dashed border-slate-200 rounded-xl p-6 text-center hover:bg-slate-50 hover:border-slate-300 transition-all cursor-pointer group relative">
                                    <input
                                        type="file"
                                        multiple
                                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                                        onChange={handleFileChange}
                                    />
                                    <div className="flex flex-col items-center gap-3 pointer-events-none">
                                        <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center group-hover:bg-white group-hover:shadow-sm transition-all text-slate-400 group-hover:text-primary-500">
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

                        </form>
                    </div>

                    {/* Footer */}
                    <div className="px-6 py-4 border-t border-slate-100 flex justify-end gap-3 bg-slate-50">
                        <button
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
            </div>
        </Portal>
    );
}
