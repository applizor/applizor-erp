'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import { usePlan } from '@/hooks/usePlan';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import api from '@/lib/api';
import { Users, Plus, X, Shield, Loader2, AlertTriangle, RefreshCw, Lock, ArrowUpRight } from 'lucide-react';

// Backend contract (verified):
//   GET  /api/auth        → [{ id, email, name, isActive, createdAt }]
//   PUT  /api/auth/:id    → { isActive }  (User:update)
//   POST /api/auth/invite → { email, role?, firstName?, lastName? }  (User:create)
//                         403 on seat/plan limits (services/seat-limit.service.ts)
//   GET  /api/roles       → company + system roles (Role:read)
//   GET  /api/platform/tenants/:companyId → tenantSubscription.plan (seat + modules)
interface CompanyUser {
    id: string;
    email: string;
    name: string;
    isActive: boolean;
    createdAt?: string;
}

interface RoleOption {
    id: string;
    name: string;
    isSystem?: boolean;
}

interface InviteError {
    message: string;
    /** True when the failure is a plan/seat limit → show the upgrade CTA. */
    showUpgrade: boolean;
    /** Field to mark aria-invalid, when the error is field-specific. */
    field?: 'email' | 'role';
}

const PLAN_LIMIT_HINT = /limit reached|subscription|trial expired|upgrade|plan/i;

function mapInviteError(error: any): InviteError {
    const response = error?.response;
    const serverMessage: string | undefined = response?.data?.error;

    if (!response) {
        return { message: 'Network error — check your connection and try again.', showUpgrade: false };
    }

    switch (response.status) {
        case 400:
            return {
                message: serverMessage || 'Please check the email and role, then try again.',
                showUpgrade: false,
                field: serverMessage && /role/i.test(serverMessage) ? 'role' : 'email',
            };
        case 403:
            return {
                message: serverMessage || 'You do not have permission to invite users.',
                showUpgrade: PLAN_LIMIT_HINT.test(serverMessage || ''),
            };
        case 409:
            return {
                message: 'A user with this email already exists. Use a different email or manage the existing account below.',
                showUpgrade: false,
                field: 'email',
            };
        default:
            return { message: serverMessage || 'Failed to invite user. Please try again.', showUpgrade: false };
    }
}

export default function UsersPage() {
    const toast = useToast();
    const { can } = usePermission();
    const { data: planInfo, loading: planLoading, error: planError, refresh: refreshPlan, inviteBlockReason } = usePlan();
    const canInvite = can('User', 'create');
    const canUpdate = can('User', 'update');

    const [users, setUsers] = useState<CompanyUser[]>([]);
    const [roles, setRoles] = useState<RoleOption[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [showInvite, setShowInvite] = useState(false);
    const [inviteForm, setInviteForm] = useState({ email: '', role: '' });
    const [inviting, setInviting] = useState(false);
    const [inviteError, setInviteError] = useState<InviteError | null>(null);

    const loadUsers = useCallback(async () => {
        setLoading(true);
        setLoadError('');
        try {
            const res = await api.get('/auth');
            setUsers(Array.isArray(res.data) ? res.data : res.data?.data || []);
        } catch (error: any) {
            setLoadError(error?.response?.data?.error || 'Failed to load users');
        } finally {
            setLoading(false);
        }
    }, []);

    // Only non-system company roles can be assigned through invite.
    const loadRoles = useCallback(async () => {
        try {
            const res = await api.get('/roles');
            const list: RoleOption[] = Array.isArray(res.data) ? res.data : [];
            setRoles(list.filter((role) => !role.isSystem));
        } catch {
            setRoles([]);
        }
    }, []);

    useEffect(() => {
        loadUsers();
        loadRoles();
    }, [loadUsers, loadRoles]);

    const handleInvite = async () => {
        setInviteError(null);
        try {
            setInviting(true);
            await api.post('/auth/invite', {
                email: inviteForm.email.trim(),
                ...(inviteForm.role ? { role: inviteForm.role } : {}),
            });
            toast.success('User invited');
            setShowInvite(false);
            setInviteForm({ email: '', role: '' });
            // Seat usage changed server-side — refresh the shared plan cache,
            // then the list (new user row).
            refreshPlan();
            loadUsers();
        } catch (error: any) {
            // Inline, mapped error (form state is preserved so the user can fix
            // and resubmit). The server stays authoritative for the actual limit.
            setInviteError(mapInviteError(error));
        } finally {
            setInviting(false);
        }
    };

    const handleToggleStatus = async (userId: string, active: boolean) => {
        try {
            await api.put(`/auth/${userId}`, { isActive: !active });
            toast.success(`User ${active ? 'deactivated' : 'activated'}`);
            loadUsers();
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to update user');
        }
    };

    const closeInvite = () => {
        setShowInvite(false);
        setInviteError(null);
    };

    const seat = planInfo?.seat;
    // Server remains authoritative: this only explains a limit we already know
    // about from the tenant subscription payload (never blocks on unknown data).
    const inviteBlocked = !!inviteBlockReason && !planLoading;
    const inviteDisabled = inviting || !inviteForm.email.trim() || !inviteForm.role || inviteBlocked;

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap gap-3 justify-between items-center">
                <div className="flex items-center gap-4">
                    <div className="p-3 bg-primary-900 rounded-md shadow-lg"><Users className="w-6 h-6 text-white" aria-hidden="true" /></div>
                    <div>
                        <h2 className="text-lg font-black text-gray-900 uppercase tracking-tight">User Management</h2>
                        <p className="text-[10px] text-gray-500 font-bold uppercase tracking-widest">System accounts & access</p>
                    </div>
                </div>
                {canInvite && (
                    <div className="flex items-center gap-3">
                        {seat && !seat.unlimited && (
                            <span
                                className={`ent-badge text-[9px] ${seat.reached ? 'ent-badge-danger' : 'ent-badge-neutral'}`}
                                aria-live="polite"
                            >
                                Seats {seat.used}/{seat.max}
                            </span>
                        )}
                        <button onClick={() => setShowInvite(true)} className="btn-primary py-2.5 px-4 text-xs font-black uppercase tracking-widest flex items-center gap-2">
                            <Plus size={14} aria-hidden="true" /> Invite User
                        </button>
                    </div>
                )}
            </div>

            {showInvite && (
                <div className="ent-card p-5 border-primary-200">
                    <div className="flex justify-between items-center mb-4">
                        <h3 className="text-sm font-black uppercase tracking-widest">Invite New User</h3>
                        <button onClick={closeInvite} aria-label="Close invite form"><X size={16} className="text-gray-400" aria-hidden="true" /></button>
                    </div>

                    {inviteBlocked && (
                        <div
                            id="invite-seat-block"
                            role="status"
                            className="mb-4 flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5"
                        >
                            <Lock size={14} className="text-amber-600 mt-0.5 flex-shrink-0" aria-hidden="true" />
                            <div className="min-w-0">
                                <p className="text-[11px] font-bold text-amber-800">{inviteBlockReason}</p>
                                <Link
                                    href="/settings/billing"
                                    className="mt-1 inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-amber-700 hover:text-amber-900 underline underline-offset-2"
                                >
                                    View plans &amp; upgrade <ArrowUpRight size={11} aria-hidden="true" />
                                </Link>
                                {seat && !seat.unlimited && (
                                    <p className="mt-1 text-[10px] font-medium text-amber-700">
                                        Seats in use: {seat.used} of {seat.max}.
                                    </p>
                                )}
                            </div>
                        </div>
                    )}

                    {planError && !inviteBlocked && (
                        <p className="mb-4 text-[10px] font-bold text-gray-400" role="status">
                            Seat availability could not be checked ({planError}). The server will validate the invite on submit.
                        </p>
                    )}

                    {inviteError && (
                        <div id="invite-error" role="alert" className="mb-4 flex items-start gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5">
                            <AlertTriangle size={14} className="text-rose-600 mt-0.5 flex-shrink-0" aria-hidden="true" />
                            <div className="min-w-0">
                                <p className="text-[11px] font-bold text-rose-700">{inviteError.message}</p>
                                {inviteError.showUpgrade && (
                                    <Link
                                        href="/settings/billing"
                                        className="mt-1 inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-rose-700 hover:text-rose-900 underline underline-offset-2"
                                    >
                                        View plans &amp; upgrade <ArrowUpRight size={11} aria-hidden="true" />
                                    </Link>
                                )}
                            </div>
                        </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
                        <div className="ent-form-group mb-0">
                            <label htmlFor="invite-email" className="text-[9px] font-black uppercase tracking-widest text-gray-500">Email</label>
                            <input
                                id="invite-email"
                                type="email"
                                autoComplete="email"
                                className="ent-input w-full p-2.5 text-sm"
                                placeholder="user@company.com"
                                value={inviteForm.email}
                                aria-invalid={inviteError?.field === 'email' ? true : undefined}
                                aria-describedby={inviteError ? 'invite-error' : undefined}
                                onChange={e => {
                                    setInviteForm({ ...inviteForm, email: e.target.value });
                                    if (inviteError) setInviteError(null);
                                }}
                            />
                        </div>
                        <div className="ent-form-group mb-0">
                            <label htmlFor="invite-role" className="text-[9px] font-black uppercase tracking-widest text-gray-500">Role</label>
                            <select
                                id="invite-role"
                                className="ent-input w-full p-2.5 text-sm"
                                value={inviteForm.role}
                                aria-invalid={inviteError?.field === 'role' ? true : undefined}
                                aria-describedby={inviteError ? 'invite-error' : undefined}
                                onChange={e => {
                                    setInviteForm({ ...inviteForm, role: e.target.value });
                                    if (inviteError) setInviteError(null);
                                }}
                            >
                                <option value="" disabled>{roles.length > 0 ? 'Select a role' : 'No assignable roles'}</option>
                                {roles.map(role => (
                                    <option key={role.id} value={role.name}>{role.name}</option>
                                ))}
                            </select>
                            {roles.length === 0 && (
                                <span className="text-[9px] font-bold text-gray-400 mt-1 block">No assignable roles found. Manage roles under Roles &amp; Permissions.</span>
                            )}
                        </div>
                        <button
                            onClick={handleInvite}
                            disabled={inviteDisabled}
                            aria-describedby={inviteBlocked ? 'invite-seat-block' : undefined}
                            title={inviteBlocked ? inviteBlockReason || undefined : undefined}
                            className="btn-primary py-2.5 px-4 text-xs font-black uppercase tracking-widest h-10 flex items-center justify-center gap-2 disabled:opacity-50 disabled:pointer-events-none"
                        >
                            {inviting ? <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Shield size={14} aria-hidden="true" />}
                            {inviteBlocked ? 'Seat limit reached' : 'Send Invite'}
                        </button>
                    </div>
                </div>
            )}

            <div className="ent-card overflow-hidden">
                {loading ? (
                    <div className="p-12 flex flex-col items-center"><LoadingSpinner size="lg" /><p className="mt-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Loading users...</p></div>
                ) : loadError ? (
                    <div role="alert" className="p-12 flex flex-col items-center text-center gap-3">
                        <AlertTriangle size={32} className="text-amber-400" aria-hidden="true" />
                        <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">{loadError}</p>
                        <button onClick={loadUsers} className="btn-secondary flex items-center gap-2">
                            <RefreshCw size={12} aria-hidden="true" /> Retry
                        </button>
                    </div>
                ) : users.length === 0 ? (
                    <div className="p-12 flex flex-col items-center opacity-40"><Users size={40} className="text-gray-300 mb-4" aria-hidden="true" /><p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">No users found</p></div>
                ) : (
                    <table className="ent-table">
                        <thead><tr><th>Name</th><th>Email</th><th>Status</th><th className="text-right">Actions</th></tr></thead>
                        <tbody>
                            {users.map(u => (
                                <tr key={u.id}>
                                    <td><span className="font-bold text-sm">{u.name || '—'}</span></td>
                                    <td className="text-gray-600 text-sm">{u.email}</td>
                                    <td>
                                        <span className={`ent-badge ${u.isActive !== false ? 'ent-badge-success' : 'ent-badge-danger'} text-[9px]`}>
                                            {u.isActive !== false ? 'Active' : 'Inactive'}
                                        </span>
                                    </td>
                                    <td className="text-right">
                                        {canUpdate ? (
                                            <button onClick={() => handleToggleStatus(u.id, u.isActive !== false)} className="text-[10px] font-black text-gray-500 hover:text-primary-600 uppercase tracking-widest">
                                                {u.isActive !== false ? 'Deactivate' : 'Activate'}
                                            </button>
                                        ) : (
                                            <span className="text-[10px] font-black text-gray-300 uppercase tracking-widest">—</span>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        </div>
    );
}
