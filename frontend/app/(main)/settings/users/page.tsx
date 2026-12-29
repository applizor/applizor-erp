'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import { usePlan } from '@/hooks/usePlan';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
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
        <div className="space-y-5 pb-6">
            <PageHeader
                title="User management"
                subtitle="System accounts and workspace access"
                icon={Users}
                actions={
                    canInvite ? (
                        <div className="flex items-center gap-2.5">
                            {seat && !seat.unlimited && (
                                <span
                                    className={`ent-badge ${seat.reached ? 'ent-badge-danger' : 'ent-badge-neutral'} tabular-nums`}
                                    aria-live="polite"
                                >
                                    Seats {seat.used}/{seat.max}
                                </span>
                            )}
                            <button onClick={() => setShowInvite(true)} className="btn-primary gap-2 whitespace-nowrap">
                                <Plus size={14} aria-hidden="true" /> Invite user
                            </button>
                        </div>
                    ) : undefined
                }
            />

            {showInvite && (
                <div className="ent-card p-6">
                    <div className="flex justify-between items-center mb-4 pb-3 border-b border-slate-900/[0.06]">
                        <h3 className="text-[15px] font-semibold text-[#0f172a]">Invite new user</h3>
                        <button
                            onClick={closeInvite}
                            aria-label="Close invite form"
                            className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-[#64748b] hover:text-[#0f172a] transition-colors"
                        >
                            <X size={16} aria-hidden="true" />
                        </button>
                    </div>

                    {inviteBlocked && (
                        <div
                            id="invite-seat-block"
                            role="status"
                            className="mb-4 flex items-start gap-3 rounded-xl border border-amber-200/70 bg-[#fff2e5] px-4 py-3"
                        >
                            <Lock size={15} className="text-[#c2410c] mt-0.5 flex-shrink-0" aria-hidden="true" />
                            <div className="min-w-0">
                                <p className="text-[12.5px] font-semibold text-[#c2410c]">{inviteBlockReason}</p>
                                <Link
                                    href="/settings/billing"
                                    className="mt-1 inline-flex items-center gap-1 text-[12px] font-medium text-[#c2410c] hover:underline underline-offset-2"
                                >
                                    View plans &amp; upgrade <ArrowUpRight size={12} aria-hidden="true" />
                                </Link>
                                {seat && !seat.unlimited && (
                                    <p className="mt-1 text-[11.5px] font-medium text-[#c2410c]/90">
                                        Seats in use: {seat.used} of {seat.max}.
                                    </p>
                                )}
                            </div>
                        </div>
                    )}

                    {planError && !inviteBlocked && (
                        <p className="mb-4 text-[12px] font-medium text-[#64748b]" role="status">
                            Seat availability could not be checked ({planError}). The server will validate the invite on submit.
                        </p>
                    )}

                    {inviteError && (
                        <div id="invite-error" role="alert" className="mb-4 flex items-start gap-3 rounded-xl border border-rose-200/70 bg-[#fdecec] px-4 py-3">
                            <AlertTriangle size={15} className="text-[#be123c] mt-0.5 flex-shrink-0" aria-hidden="true" />
                            <div className="min-w-0">
                                <p className="text-[12.5px] font-semibold text-[#be123c]">{inviteError.message}</p>
                                {inviteError.showUpgrade && (
                                    <Link
                                        href="/settings/billing"
                                        className="mt-1 inline-flex items-center gap-1 text-[12px] font-medium text-[#be123c] hover:underline underline-offset-2"
                                    >
                                        View plans &amp; upgrade <ArrowUpRight size={12} aria-hidden="true" />
                                    </Link>
                                )}
                            </div>
                        </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
                        <div className="ent-form-group mb-0">
                            <label htmlFor="invite-email" className="ent-label">Email</label>
                            <input
                                id="invite-email"
                                type="email"
                                autoComplete="email"
                                className="ent-input"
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
                            <CustomSelect
                                label="Role"
                                ariaLabel="Role"
                                options={roles.map(role => ({ value: role.name, label: role.name }))}
                                value={inviteForm.role}
                                placeholder={roles.length > 0 ? 'Select a role' : 'No assignable roles'}
                                disabled={roles.length === 0}
                                searchable={roles.length > 6}
                                error={inviteError?.field === 'role' ? inviteError.message : undefined}
                                onChange={(val) => {
                                    setInviteForm({ ...inviteForm, role: val });
                                    if (inviteError) setInviteError(null);
                                }}
                            />
                            {roles.length === 0 && (
                                <span className="text-[11px] font-medium text-[#64748b] mt-1 block">No assignable roles found. Manage roles under Roles &amp; Permissions.</span>
                            )}
                        </div>
                        <button
                            onClick={handleInvite}
                            disabled={inviteDisabled}
                            aria-describedby={inviteBlocked ? 'invite-seat-block' : undefined}
                            title={inviteBlocked ? inviteBlockReason || undefined : undefined}
                            className="btn-primary h-9 gap-2 whitespace-nowrap"
                        >
                            {inviting ? <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Shield size={14} aria-hidden="true" />}
                            {inviteBlocked ? 'Seat limit reached' : 'Send invite'}
                        </button>
                    </div>
                </div>
            )}

            <div className="ent-card overflow-hidden">
                {loading ? (
                    <div className="p-12 flex flex-col items-center"><LoadingSpinner size="lg" /><p className="mt-4 text-[12.5px] font-medium text-[#64748b]">Loading users…</p></div>
                ) : loadError ? (
                    <div role="alert" className="p-12 flex flex-col items-center text-center gap-3">
                        <div className="w-11 h-11 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center">
                            <AlertTriangle size={20} aria-hidden="true" />
                        </div>
                        <p className="text-[13px] font-medium text-[#475569]">{loadError}</p>
                        <button onClick={loadUsers} className="btn-secondary gap-2 whitespace-nowrap">
                            <RefreshCw size={13} aria-hidden="true" /> Retry
                        </button>
                    </div>
                ) : users.length === 0 ? (
                    <div className="p-12 flex flex-col items-center text-center">
                        <div className="w-12 h-12 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mb-3">
                            <Users size={20} aria-hidden="true" />
                        </div>
                        <p className="text-[13.5px] font-semibold text-[#0f172a]">No users found</p>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="ent-table">
                            <thead><tr><th className="text-left">Name</th><th className="text-left">Email</th><th className="text-left">Status</th><th className="text-right">Actions</th></tr></thead>
                            <tbody>
                                {users.map(u => (
                                    <tr key={u.id}>
                                        <td><span className="font-medium text-[#0f172a]">{u.name || '—'}</span></td>
                                        <td className="text-[#475569]">{u.email}</td>
                                        <td>
                                            <span className={`ent-badge ${u.isActive !== false ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                                                {u.isActive !== false ? 'Active' : 'Inactive'}
                                            </span>
                                        </td>
                                        <td className="text-right">
                                            {canUpdate ? (
                                                <button onClick={() => handleToggleStatus(u.id, u.isActive !== false)} className="btn-secondary !py-1 !px-3 !text-[12px] whitespace-nowrap">
                                                    {u.isActive !== false ? 'Deactivate' : 'Activate'}
                                                </button>
                                            ) : (
                                                <span className="text-[12px] text-[#94a3b8]">—</span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}
