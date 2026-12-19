'use client';

import { FormEvent, useEffect, useState } from 'react';
import axios from 'axios';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Label } from '@/components/ui/Label';
import { Textarea } from '@/components/ui/Textarea';

/**
 * D8-F2: optional lost reason before committing a move to `lost`
 * (spec §5.1, §4.1). The parent owns the stage-move API call and passes it as
 * `onConfirm`; it must reject on failure so the server `error` can be shown
 * inline. The reason is optional - an empty field confirms with `null`.
 */

export interface DealLostReasonDialogProps {
    isOpen: boolean;
    onClose: () => void;
    /** Deal being moved to lost, shown for context. */
    dealName: string;
    /** Commits the move; `null` = no reason given. Must reject on failure. */
    onConfirm: (lostReason: string | null) => Promise<void>;
}

const MAX_LOST_REASON = 500;

/** Server `{ error }` message when present, else a fallback (spec §3.9). */
const serverErrorMessage = (err: unknown, fallback: string): string => {
    if (axios.isAxiosError(err)) {
        const data = err.response?.data as { error?: string } | undefined;
        if (data?.error) return data.error;
    }
    return fallback;
};

export function DealLostReasonDialog({
    isOpen,
    onClose,
    dealName,
    onConfirm,
}: DealLostReasonDialogProps) {
    const [reason, setReason] = useState('');
    const [error, setError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    // Fresh field every time the dialog opens (reused across several deals).
    useEffect(() => {
        if (!isOpen) return;
        setReason('');
        setError('');
        setSubmitting(false);
    }, [isOpen]);

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const trimmed = reason.trim();
        if (trimmed.length > MAX_LOST_REASON) {
            setError('Lost reason must be 500 characters or less');
            return;
        }

        setSubmitting(true);
        setError('');
        try {
            await onConfirm(trimmed || null);
        } catch (err: unknown) {
            setError(serverErrorMessage(err, 'Failed to update deal stage'));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Dialog isOpen={isOpen} onClose={onClose} title="Mark Deal as Lost" maxWidth="md">
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                <p className="text-[11px] font-medium text-slate-500">
                    <span className="font-bold text-slate-800">{dealName}</span> will be moved to
                    Lost. The reason is optional and stored on the deal.
                </p>

                <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3">
                        <Label htmlFor="deal-lost-reason">Lost reason</Label>
                        <span
                            className={`text-[10px] font-bold tabular-nums ${
                                reason.length > MAX_LOST_REASON ? 'text-rose-600' : 'text-slate-400'
                            }`}
                        >
                            {reason.length} / {MAX_LOST_REASON}
                        </span>
                    </div>
                    <Textarea
                        id="deal-lost-reason"
                        rows={3}
                        value={reason}
                        maxLength={MAX_LOST_REASON}
                        onChange={(e) => {
                            setReason(e.target.value);
                            if (error) setError('');
                        }}
                        placeholder="e.g. Budget cut, chose a competitor"
                        disabled={submitting}
                        aria-invalid={error ? true : undefined}
                        aria-describedby={error ? 'deal-lost-reason-error' : undefined}
                        className={error ? 'ent-input-error' : ''}
                    />
                    {error && (
                        <p id="deal-lost-reason-error" role="alert" className="text-[10px] font-bold text-rose-600">
                            {error}
                        </p>
                    )}
                </div>

                <div className="flex justify-end gap-2 pt-2">
                    <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
                        Cancel
                    </Button>
                    <Button type="submit" variant="danger" isLoading={submitting}>
                        Mark as Lost
                    </Button>
                </div>
            </form>
        </Dialog>
    );
}

export default DealLostReasonDialog;
