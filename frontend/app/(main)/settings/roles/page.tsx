'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import PageHeader from '@/components/ui/PageHeader';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { Shield, Plus, Users, Lock, ChevronRight, RefreshCw, Key } from 'lucide-react';
import api from '@/lib/api';

export default function RolesPage() {
    const toast = useToast();
    const [roles, setRoles] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [syncing, setSyncing] = useState(false);

    useEffect(() => {
        fetchRoles();
    }, []);

    const fetchRoles = async () => {
        try {
            const res = await api.get('/roles');
            setRoles(res.data);
        } catch (error) {
            console.error('Failed to fetch roles', error);
        } finally {
            setLoading(false);
        }
    };

    const handleSync = async () => {
        setSyncing(true);
        try {
            await api.post('/roles/sync-permissions');
            toast.info('Permissions synced successfully');
            fetchRoles(); // Refresh after sync
        } catch (error) {
            toast.error('Sync failed');
        } finally {
            setSyncing(false);
        }
    };

    if (loading) return (
        <div className="flex flex-col justify-center items-center h-96">
            <LoadingSpinner size="lg" />
            <p className="text-[12.5px] font-medium text-[#64748b] mt-4">Loading roles…</p>
        </div>
    );

    return (
        <div className="max-w-7xl mx-auto pb-12 space-y-5">
            <PageHeader
                title="Roles & permissions"
                subtitle="Manage access control and team permissions"
                icon={Shield}
                actions={
                    <div className="flex flex-wrap items-center gap-2.5">
                        <button
                            onClick={handleSync}
                            disabled={syncing}
                            className="btn-secondary gap-2 whitespace-nowrap"
                        >
                            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                            Sync permissions
                        </button>
                        <Link
                            href="/settings/roles/create"
                            className="btn-primary gap-2 whitespace-nowrap"
                        >
                            <Plus className="w-4 h-4" />
                            Create role
                        </Link>
                    </div>
                }
            />

            <div className="ent-card overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-900/[0.06] bg-slate-50/60 flex justify-between items-center">
                    <h3 className="text-[14px] font-semibold text-[#0f172a]">Configured roles</h3>
                    <span className="ent-badge ent-badge-neutral tabular-nums">{roles.length} roles</span>
                </div>

                <div className="divide-y divide-slate-100/80">
                    {roles.map((role) => (
                        <div key={role.id} className="group hover:bg-white/75 transition-colors p-4 px-6 flex items-center justify-between gap-4">
                            <div className="flex items-center gap-3.5 min-w-0">
                                <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${role.isSystem ? 'bg-[#fff2e5] text-[#c2410c]' : 'bg-[#eef2f6] text-[#111827]'}`}>
                                    {role.isSystem ? <Lock size={18} /> : <Key size={18} />}
                                </div>
                                <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <h4 className="text-[14px] font-semibold text-[#0f172a] truncate">
                                            {role.name}
                                        </h4>
                                        {role.isSystem && (
                                            <span className="ent-badge ent-badge-warning">
                                                System
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-[12px] text-[#64748b] mt-0.5 line-clamp-1 max-w-md">
                                        {role.description || 'No description provided'}
                                    </p>
                                </div>
                            </div>

                            <div className="flex items-center gap-4 shrink-0">
                                <div className="hidden sm:flex items-center gap-1.5 ent-badge ent-badge-neutral tabular-nums">
                                    <Users size={11} />
                                    <span>
                                        {role._count?.userRoles || 0} {role._count?.userRoles === 1 ? 'member' : 'members'}
                                    </span>
                                </div>
                                <Link
                                    href={`/settings/roles/${role.id}`}
                                    aria-label={`Edit ${role.name}`}
                                    className="w-8 h-8 rounded-lg text-[#64748b] hover:text-[#0f172a] hover:bg-slate-100 flex items-center justify-center transition-colors"
                                >
                                    <ChevronRight size={17} />
                                </Link>
                            </div>
                        </div>
                    ))}
                    {!loading && roles.length === 0 && (
                        <div className="p-12 text-center text-[#64748b] text-[13px]">
                            No roles configured yet
                        </div>
                    )}
                </div>
            </div>

            <div className="ent-tip-card p-5 flex items-start gap-3.5">
                <span className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                    <RefreshCw className="w-4 h-4" />
                </span>
                <div>
                    <h3 className="text-[13.5px] font-semibold text-[#0f172a]">Permission synchronization</h3>
                    <p className="text-[12.5px] text-[#475569] mt-1 leading-relaxed max-w-2xl">
                        When new modules are released, run Sync permissions to register new module permissions so they can be assigned to roles.
                    </p>
                </div>
            </div>
        </div>
    );
}
