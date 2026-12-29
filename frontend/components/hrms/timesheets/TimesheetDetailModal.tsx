'use client';

import { useState, useEffect } from 'react';
import { format } from 'date-fns';
import { Dialog } from '@/components/ui/Dialog';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import api from '@/lib/api';
import { Clock, CalendarDays, User, Briefcase, FileText, AlertCircle, Loader2, Pencil } from 'lucide-react';
import { MicroBentoCard, InfoGrid, InfoField } from '@/components/ui/DetailBentoPrimitives';

interface TimesheetDetailModalProps {
    isOpen: boolean;
    onClose: () => void;
    entry: any;
    onUpdated?: () => void;
}

export default function TimesheetDetailModal({ isOpen, onClose, entry, onUpdated }: TimesheetDetailModalProps) {
    const { getScope, can } = usePermission();
    const { success, error: showError } = useToast();
    const canSeeBillable = getScope('Timesheet', 'update') === 'all' || getScope('Timesheet', 'read') === 'all';
    const canEdit =
        !!entry &&
        can('Timesheet', 'update') &&
        (entry.status === 'draft' || entry.status === 'rejected' || getScope('Timesheet', 'update') === 'all');

    const [editing, setEditing] = useState(false);
    const [saving, setSaving] = useState(false);
    const [hours, setHours] = useState('');
    const [description, setDescription] = useState('');
    const [isBillable, setIsBillable] = useState(true);
    const [date, setDate] = useState('');

    useEffect(() => {
        if (entry) {
            setHours(String(Number(entry.hours)));
            setDescription(entry.description || '');
            setIsBillable(entry.isBillable !== false);
            setDate(entry.date ? format(new Date(entry.date), 'yyyy-MM-dd') : '');
            setEditing(false);
        }
    }, [entry]);

    if (!entry) return null;

    const statusVariant = entry.status === 'approved' ? 'success' :
        entry.status === 'rejected' ? 'destructive' : 'secondary';

    const handleSave = async () => {
        try {
            setSaving(true);
            const payload: any = {
                hours: Number(hours),
                description,
                date,
            };
            if (getScope('Timesheet', 'update') === 'all') {
                payload.isBillable = isBillable;
            }
            await api.patch(`/timesheets/${entry.id}`, payload);
            success('Timesheet updated');
            setEditing(false);
            onUpdated?.();
            onClose();
        } catch (err: any) {
            showError(err.response?.data?.error || 'Failed to update timesheet');
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog isOpen={isOpen} onClose={onClose} title="Timesheet details" maxWidth="lg">
            <div className="space-y-5">
                {editing ? (
                    <div className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                                <label className="ent-label">Date</label>
                                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-9" />
                            </div>
                            <div className="space-y-1.5">
                                <label className="ent-label">Hours logged</label>
                                <div className="relative">
                                    <Input
                                        type="number"
                                        step="0.25"
                                        min="0.25"
                                        value={hours}
                                        onChange={(e) => setHours(e.target.value)}
                                        className="h-9 pr-7 font-semibold tabular-nums"
                                    />
                                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[12px] font-medium text-[#64748b]">h</span>
                                </div>
                            </div>
                        </div>

                        <div className="space-y-1.5">
                            <label className="ent-label">Description</label>
                            <textarea
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                className="ent-textarea min-h-[88px]"
                                placeholder="What did you work on?"
                            />
                        </div>

                        {canSeeBillable && getScope('Timesheet', 'update') === 'all' && (
                            <label className="inline-flex items-center gap-2 text-[12.5px] font-medium text-[#334155] cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={isBillable}
                                    onChange={(e) => setIsBillable(e.target.checked)}
                                    className="h-3.5 w-3.5 rounded border-slate-300 text-[#111827] focus:ring-slate-900/20"
                                />
                                Mark hours as billable
                            </label>
                        )}
                    </div>
                ) : (
                    <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            <MicroBentoCard
                                label="Logged hours"
                                value={`${Number(entry.hours).toFixed(2)}h`}
                                sublabel={
                                    entry.startTime || entry.endTime
                                        ? `${entry.startTime ? format(new Date(entry.startTime), 'h:mm a') : '…'} – ${entry.endTime ? format(new Date(entry.endTime), 'h:mm a') : '…'}`
                                        : format(new Date(entry.date), 'EEEE, MMM d, yyyy')
                                }
                                badge={entry.status}
                                badgeTone={entry.status === 'approved' ? 'success' : entry.status === 'rejected' ? 'danger' : 'neutral'}
                                highlight
                            />
                            <div className="ent-card p-4 flex flex-col justify-between gap-2">
                                <div className="text-[11.5px] font-medium text-[#64748b] flex items-center gap-1.5">
                                    <User size={13} aria-hidden="true" />
                                    Submitted by
                                </div>
                                <div>
                                    <p className="text-[14px] font-semibold text-[#0f172a]">
                                        {entry.employee?.firstName} {entry.employee?.lastName}
                                    </p>
                                    {entry.employee?.email && (
                                        <p className="text-[12px] text-[#64748b] truncate">{entry.employee.email}</p>
                                    )}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <Badge variant={statusVariant} className="capitalize">
                                        {entry.status}
                                    </Badge>
                                    {canSeeBillable && (
                                        <span className={`ent-badge ${entry.isBillable !== false ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                                            {entry.isBillable !== false ? 'Billable' : 'Non-billable'}
                                        </span>
                                    )}
                                </div>
                            </div>
                        </div>

                        <InfoGrid columns={2}>
                            <InfoField
                                label="Date"
                                icon={<CalendarDays size={12} aria-hidden="true" />}
                                value={format(new Date(entry.date), 'EEEE, MMMM d, yyyy')}
                                hint={entry.createdAt ? `Logged ${format(new Date(entry.createdAt), 'MMM d, yyyy h:mm a')}` : undefined}
                            />
                            <InfoField
                                label="Project & task"
                                icon={<Briefcase size={12} aria-hidden="true" />}
                                value={entry.project?.name || 'No project'}
                                hint={entry.task?.title || (entry.taskId ? '(Task unavailable)' : 'General work')}
                            />
                            <InfoField
                                label="Work summary"
                                icon={<FileText size={12} aria-hidden="true" />}
                                className="sm:col-span-2"
                                value={
                                    <span className="font-normal text-[#334155] whitespace-pre-wrap break-words leading-relaxed">
                                        {entry.description || 'No description provided'}
                                    </span>
                                }
                            />
                        </InfoGrid>

                        {entry.rejectionReason && (
                            <div className="p-3.5 bg-[#fdecec] rounded-xl flex items-start gap-2.5">
                                <AlertCircle size={15} className="text-[#be123c] mt-0.5 shrink-0" aria-hidden="true" />
                                <div>
                                    <p className="text-[11.5px] font-semibold text-[#be123c]">Rejection reason</p>
                                    <p className="text-[12.5px] text-[#be123c] mt-0.5">{entry.rejectionReason}</p>
                                </div>
                            </div>
                        )}

                        {entry.approvedAt && (
                            <p className="text-[12px] text-[#64748b]">
                                {entry.status === 'rejected' ? 'Rejected' : 'Approved'} on {format(new Date(entry.approvedAt), 'MMM d, yyyy h:mm a')}
                            </p>
                        )}
                    </>
                )}

                <div className="flex flex-wrap items-center justify-between border-t border-slate-900/[0.06] pt-4 gap-3">
                    <p className="text-[11.5px] text-[#64748b]">
                        Created: {entry.createdAt ? format(new Date(entry.createdAt), 'MMM d, yyyy h:mm a') : '—'}
                        {entry.updatedAt && ` · Updated: ${format(new Date(entry.updatedAt), 'MMM d, yyyy h:mm a')}`}
                        {entry.submittedAt && ` · Submitted: ${format(new Date(entry.submittedAt), 'MMM d, yyyy h:mm a')}`}
                    </p>
                    <div className="flex gap-2 shrink-0">
                        {canEdit && !editing && (
                            <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(true)}>
                                <Pencil size={12} className="mr-1.5" aria-hidden="true" /> Edit
                            </Button>
                        )}
                        {editing && (
                            <>
                                <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(false)} disabled={saving}>
                                    Cancel
                                </Button>
                                <Button type="button" size="sm" onClick={handleSave} disabled={saving || !hours || Number(hours) <= 0}>
                                    {saving && <Loader2 size={12} className="mr-1.5 animate-spin" aria-hidden="true" />}
                                    Save
                                </Button>
                            </>
                        )}
                        {!editing && (
                            <Button type="button" variant="secondary" size="sm" onClick={onClose}>Close</Button>
                        )}
                    </div>
                </div>
            </div>
        </Dialog>
    );
}
