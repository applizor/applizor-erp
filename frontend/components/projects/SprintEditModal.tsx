import React, { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { Calendar, Target, Type } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { Dialog } from '@/components/ui/Dialog';

interface SprintEditModalProps {
    isOpen: boolean;
    onClose: () => void;
    sprint: {
        id: string;
        name: string;
        goal?: string | null;
        startDate?: string | null;
        endDate?: string | null;
    } | null;
    onUpdate: () => void;
}

export default function SprintEditModal({ isOpen, onClose, sprint, onUpdate }: SprintEditModalProps) {
    const { register, handleSubmit, reset, setValue } = useForm();
    const toast = useToast();

    useEffect(() => {
        if (sprint) {
            setValue('name', sprint.name);
            setValue('goal', sprint.goal || '');
            setValue('startDate', sprint.startDate ? new Date(sprint.startDate).toISOString().split('T')[0] : '');
            setValue('endDate', sprint.endDate ? new Date(sprint.endDate).toISOString().split('T')[0] : '');
        }
    }, [sprint, setValue]);

    const onSubmit = async (data: any) => {
        if (!sprint) return;
        try {
            await api.put(`/projects/sprints/${sprint.id}`, {
                name: data.name,
                goal: data.goal,
                startDate: data.startDate || null,
                endDate: data.endDate || null
            });
            toast.success('Sprint updated');
            onUpdate();
            onClose();
        } catch (error) {
            toast.error('Failed to update sprint');
        }
    };

    if (!isOpen || !sprint) return null;

    return (
        <Dialog isOpen={isOpen} onClose={onClose} title="Edit Sprint" maxWidth="md">
                    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                        {/* Name */}
                        <div className="ent-form-group">
                            <label className="ent-label flex items-center gap-2 mb-1.5">
                                <Type size={12} /> Sprint Name
                            </label>
                            <input
                                {...register('name', { required: true })}
                                className="ent-input w-full"
                                placeholder="e.g. Sprint 24"
                            />
                        </div>

                        {/* Goal */}
                        <div className="ent-form-group">
                            <label className="ent-label flex items-center gap-2 mb-1.5">
                                <Target size={12} /> Sprint Goal
                            </label>
                            <textarea
                                {...register('goal')}
                                className="ent-input w-full min-h-[80px]"
                                placeholder="What is the main objective of this sprint?"
                            />
                        </div>

                        {/* Dates */}
                        <div className="grid grid-cols-2 gap-4">
                            <div className="ent-form-group">
                                <label className="ent-label flex items-center gap-2 mb-1.5">
                                    <Calendar size={12} /> Start Date
                                </label>
                                <input
                                    type="date"
                                    {...register('startDate')}
                                    className="ent-input w-full"
                                />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label flex items-center gap-2 mb-1.5">
                                    <Calendar size={12} /> End Date
                                </label>
                                <input
                                    type="date"
                                    {...register('endDate')}
                                    className="ent-input w-full"
                                />
                            </div>
                        </div>

                        <div className="pt-4 flex justify-end gap-3">
                            <button
                                type="button"
                                onClick={onClose}
                                className="px-4 py-2 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-100 uppercase tracking-wide transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                className="btn-primary"
                            >
                                Save Changes
                            </button>
                        </div>
                    </form>
        </Dialog>
    );
}
