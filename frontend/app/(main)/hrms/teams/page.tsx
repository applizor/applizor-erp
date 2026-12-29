'use client';

import { useEffect, useState } from 'react';
import { Plus, Edit, Trash2, Users, Search, UserPlus, UserMinus } from 'lucide-react';
import { teamsApi } from '@/lib/api/teams';
import { employeesApi, Employee } from '@/lib/api/hrms';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { CustomSelect } from '@/components/ui/CustomSelect';
import PageHeader from '@/components/ui/PageHeader';
import { Dialog } from '@/components/ui/Dialog';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';

interface TeamMember {
    id: string;
    teamId: string;
    employeeId: string;
    joinedAt: string;
    employee: {
        id: string;
        firstName: string;
        lastName: string;
        email: string;
        position?: { title: string };
        department?: { name: string };
    };
}

interface Team {
    id: string;
    companyId: string;
    name: string;
    description?: string;
    isActive: boolean;
    createdAt: string;
    updatedAt: string;
    members?: TeamMember[];
    _count?: {
        members: number;
    };
}

export default function TeamsPage() {
    const toast = useToast();
    const { can, user } = usePermission();

    const [teams, setTeams] = useState<Team[]>([]);
    const [employees, setEmployees] = useState<Employee[]>([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    const [showModal, setShowModal] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [currentTeam, setCurrentTeam] = useState<Partial<Team>>({
        name: '',
        description: '',
        isActive: true,
    });
    const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null);

    const [showMembersModal, setShowMembersModal] = useState(false);
    const [selectedTeam, setSelectedTeam] = useState<Team | null>(null);
    const [loadingMembers, setLoadingMembers] = useState(false);
    const [selectedEmployeeId, setSelectedEmployeeId] = useState('');
    const [searchQuery, setSearchQuery] = useState('');

    useEffect(() => {
        if (user) {
            loadTeams();
            loadEmployees();
        }
    }, [user]);

    const loadTeams = async () => {
        try {
            setLoading(true);
            const data = await teamsApi.getAll();
            setTeams(data);
        } catch (error: any) {
            console.error('Failed to load teams:', error);
            toast.error('Failed to load teams: ' + (error.response?.data?.error || 'Unknown error'));
        } finally {
            setLoading(false);
        }
    };

    const loadEmployees = async () => {
        try {
            const data = await employeesApi.getAll({ status: 'active' });
            setEmployees(data);
        } catch (error) {
            console.error('Failed to load employees:', error);
        }
    };

    const handleEdit = (team: Team) => {
        setCurrentTeam(team);
        setIsEditing(true);
        setShowModal(true);
    };

    const handleDelete = async () => {
        if (!showDeleteConfirm) return;
        try {
            await teamsApi.delete(showDeleteConfirm);
            toast.success('Team deleted');
            loadTeams();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete team');
        } finally {
            setShowDeleteConfirm(null);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setSaving(true);
            if (isEditing && currentTeam.id) {
                await teamsApi.update(currentTeam.id, currentTeam);
                toast.success('Team updated');
            } else {
                await teamsApi.create({
                    name: currentTeam.name!,
                    description: currentTeam.description,
                });
                toast.success('Team created');
            }
            setShowModal(false);
            resetForm();
            loadTeams();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Save failed');
        } finally {
            setSaving(false);
        }
    };

    const resetForm = () => {
        setCurrentTeam({ name: '', description: '', isActive: true });
        setIsEditing(false);
    };

    const handleManageMembers = async (team: Team) => {
        setSelectedTeam(team);
        setShowMembersModal(true);
        setLoadingMembers(true);
        setSelectedEmployeeId('');
        try {
            const detailedTeam = await teamsApi.getById(team.id);
            setSelectedTeam(detailedTeam);
        } catch {
            toast.error('Failed to load team members');
        } finally {
            setLoadingMembers(false);
        }
    };

    const handleAddMember = async () => {
        if (!selectedTeam || !selectedEmployeeId) return;
        try {
            setLoadingMembers(true);
            await teamsApi.addMember(selectedTeam.id, selectedEmployeeId);
            toast.success('Member added to team');
            setSelectedEmployeeId('');
            const detailedTeam = await teamsApi.getById(selectedTeam.id);
            setSelectedTeam(detailedTeam);
            loadTeams();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to add member');
        } finally {
            setLoadingMembers(false);
        }
    };

    const handleRemoveMember = async (memberId: string) => {
        if (!selectedTeam) return;
        try {
            setLoadingMembers(true);
            await teamsApi.removeMember(selectedTeam.id, memberId);
            toast.success('Member removed');
            const detailedTeam = await teamsApi.getById(selectedTeam.id);
            setSelectedTeam(detailedTeam);
            loadTeams();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to remove member');
        } finally {
            setLoadingMembers(false);
        }
    };

    const filteredTeams = teams.filter((team) => {
        const query = searchQuery.toLowerCase();
        return (team.name || '').toLowerCase().includes(query) ||
            (team.description || '').toLowerCase().includes(query);
    });

    const availableEmployees = employees.filter((emp) => {
        if (!selectedTeam?.members) return true;
        return !selectedTeam.members.some((m) => m.employeeId === emp.id);
    });

    const selectOptions = availableEmployees.map((emp) => ({
        label: `${emp.firstName} ${emp.lastName} (${emp.position?.title || 'No position'})`,
        value: emp.id,
        description: emp.email,
    }));

    const activeCount = teams.filter((t) => t.isActive).length;
    const totalMembers = teams.reduce((sum, t) => sum + (t._count?.members || 0), 0);
    const activeRate = teams.length > 0 ? Math.round((activeCount / teams.length) * 100) : 0;

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Teams"
                subtitle={`${activeCount} active ${activeCount === 1 ? 'team' : 'teams'} · cross-functional groups and member assignments`}
                icon={Users}
                actions={
                    <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
                        <div className="flex-1 lg:w-64 relative">
                            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#64748b] pointer-events-none" />
                            <input
                                type="text"
                                placeholder="Search teams…"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="ent-input pl-9 h-9 text-[12.5px]"
                            />
                        </div>
                        {can('EmployeeTeam', 'create') && (
                            <button
                                onClick={() => { resetForm(); setShowModal(true); }}
                                className="btn-primary h-9 gap-1.5 shrink-0 whitespace-nowrap"
                            >
                                <Plus size={14} /> New team
                            </button>
                        )}
                    </div>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Total teams"
                    value={teams.length}
                    sublabel={`${filteredTeams.length} matching search`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Active teams"
                    value={activeCount}
                    sublabel={`${activeRate}% active`}
                    visual="ring"
                    progress={activeRate}
                    highlight
                />
                <MicroBentoCard
                    label="Assigned members"
                    value={totalMembers}
                    sublabel="Cross-functional seats filled"
                />
                <MicroBentoCard
                    label="Available staff"
                    value={employees.length}
                    sublabel="Active employees eligible"
                />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {loading ? (
                    Array(6).fill(0).map((_, i) => (
                        <div key={i} className="ent-card p-5 h-40 shimmer" />
                    ))
                ) : filteredTeams.length === 0 ? (
                    <div className="col-span-full ent-card py-16 flex flex-col items-center text-center">
                        <div className="w-11 h-11 rounded-full bg-[#f1f5f9] flex items-center justify-center mb-3">
                            <Users className="w-5 h-5 text-[#64748b]" />
                        </div>
                        <p className="text-[14px] font-semibold text-[#0f172a]">No teams found</p>
                        <p className="text-[12.5px] text-[#64748b] mt-1">Create a team to group collaborators across projects.</p>
                    </div>
                ) : (
                    filteredTeams.map((team) => {
                        const memberCount = team._count?.members || 0;
                        const initials = (team.name || 'TM').slice(0, 2).toUpperCase();
                        return (
                            <div
                                key={team.id}
                                className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-4 group"
                            >
                                <div className="space-y-3">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="w-10 h-10 rounded-full bg-[#111827] text-white flex items-center justify-center text-[12px] font-semibold shrink-0">
                                                {initials}
                                            </div>
                                            <div className="min-w-0">
                                                <h3 className="text-[15px] font-semibold text-[#0f172a] truncate">
                                                    {team.name}
                                                </h3>
                                                <p className="text-[11.5px] text-[#64748b] mt-0.5 tabular-nums">
                                                    {memberCount} {memberCount === 1 ? 'member' : 'members'}
                                                </p>
                                            </div>
                                        </div>
                                        <span className={`ent-badge shrink-0 ${team.isActive ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                                            {team.isActive ? 'Active' : 'Inactive'}
                                        </span>
                                    </div>

                                    <p className="text-[12.5px] text-[#64748b] line-clamp-2 min-h-[36px] leading-relaxed">
                                        {team.description?.trim() || 'No description added yet.'}
                                    </p>
                                </div>

                                <div className="flex items-center justify-between pt-3 border-t border-slate-900/[0.06]">
                                    <button
                                        onClick={() => handleManageMembers(team)}
                                        className="btn-secondary h-8 px-3 text-[12px] gap-1.5"
                                    >
                                        <UserPlus size={13} /> Manage members
                                    </button>

                                    <div className="flex items-center gap-1">
                                        {can('EmployeeTeam', 'update') && (
                                            <button
                                                onClick={() => handleEdit(team)}
                                                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-white transition-colors"
                                                title="Edit team"
                                                aria-label={`Edit ${team.name}`}
                                            >
                                                <Edit size={14} />
                                            </button>
                                        )}
                                        {can('EmployeeTeam', 'delete') && (
                                            <button
                                                onClick={() => setShowDeleteConfirm(team.id)}
                                                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#94a3b8] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                                title="Delete team"
                                                aria-label={`Delete ${team.name}`}
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    })
                )}
            </div>

            <Dialog
                isOpen={showModal}
                onClose={() => setShowModal(false)}
                title={isEditing ? 'Edit team' : 'Create team'}
                maxWidth="md"
            >
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="ent-form-group">
                        <label className="ent-label">
                            Team name <span className="text-[#e11d48]">*</span>
                        </label>
                        <input
                            type="text"
                            required
                            placeholder="e.g. Platform Engineering"
                            value={currentTeam.name || ''}
                            onChange={(e) => setCurrentTeam({ ...currentTeam, name: e.target.value })}
                            className="ent-input h-10"
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Description</label>
                        <textarea
                            value={currentTeam.description || ''}
                            onChange={(e) => setCurrentTeam({ ...currentTeam, description: e.target.value })}
                            rows={3}
                            placeholder="Team scope, goals, and responsibilities…"
                            className="ent-textarea resize-none"
                        />
                    </div>

                    {isEditing && (
                        <label className="flex items-center gap-2.5 pt-2 border-t border-slate-900/[0.06] cursor-pointer">
                            <input
                                type="checkbox"
                                checked={currentTeam.isActive}
                                onChange={(e) => setCurrentTeam({ ...currentTeam, isActive: e.target.checked })}
                                className="h-4 w-4 text-[#111827] border-slate-300 rounded"
                            />
                            <span className="text-[12.5px] font-medium text-[#334155]">Active team</span>
                        </label>
                    )}

                    <div className="flex justify-end gap-2 pt-4 border-t border-slate-900/[0.06]">
                        <button type="button" onClick={() => setShowModal(false)} className="btn-secondary">
                            Cancel
                        </button>
                        <button type="submit" disabled={saving} className="btn-primary">
                            {saving ? 'Saving…' : (isEditing ? 'Save changes' : 'Create team')}
                        </button>
                    </div>
                </form>
            </Dialog>

            {showMembersModal && selectedTeam && (
                <Dialog
                    isOpen={true}
                    onClose={() => setShowMembersModal(false)}
                    title={`Members · ${selectedTeam.name}`}
                    maxWidth="lg"
                >
                    <div className="space-y-5">
                        {can('EmployeeTeam', 'update') && (
                            <div className="pb-4 border-b border-slate-900/[0.06] space-y-3">
                                <h4 className="text-[12.5px] font-medium text-[#334155] flex items-center gap-1.5">
                                    <UserPlus size={14} className="text-[#111827]" /> Add member to team
                                </h4>
                                <div className="flex flex-col sm:flex-row gap-2.5">
                                    <div className="flex-1">
                                        <CustomSelect
                                            options={selectOptions}
                                            value={selectedEmployeeId}
                                            onChange={setSelectedEmployeeId}
                                            placeholder="Select employee…"
                                            className="w-full"
                                        />
                                    </div>
                                    <button
                                        type="button"
                                        onClick={handleAddMember}
                                        disabled={loadingMembers || !selectedEmployeeId}
                                        className="btn-primary h-9 px-4 shrink-0"
                                    >
                                        Add member
                                    </button>
                                </div>
                            </div>
                        )}

                        <div className="space-y-2.5">
                            <h4 className="text-[12px] font-medium text-[#64748b]">
                                Current members ({selectedTeam.members?.length || 0})
                            </h4>

                            {loadingMembers && !selectedTeam.members ? (
                                <div className="flex justify-center py-6">
                                    <LoadingSpinner size="sm" />
                                </div>
                            ) : !selectedTeam.members || selectedTeam.members.length === 0 ? (
                                <p className="text-center py-6 text-[12.5px] text-[#64748b]">
                                    No members in this team yet.
                                </p>
                            ) : (
                                <div className="divide-y divide-slate-900/[0.05] rounded-xl border border-slate-900/[0.06] overflow-hidden">
                                    {selectedTeam.members.map((m) => (
                                        <div key={m.id} className="flex items-center justify-between px-4 py-3 bg-white/80">
                                            <div className="flex items-center gap-3 min-w-0">
                                                <span className="w-8 h-8 rounded-full bg-[#111827] text-white text-[11px] font-semibold flex items-center justify-center shrink-0">
                                                    {m.employee.firstName?.[0]}{m.employee.lastName?.[0]}
                                                </span>
                                                <div className="min-w-0">
                                                    <p className="text-[13px] font-medium text-[#0f172a] truncate">
                                                        {m.employee.firstName} {m.employee.lastName}
                                                    </p>
                                                    <p className="text-[11.5px] text-[#64748b] truncate">
                                                        {m.employee.position?.title || m.employee.email}
                                                    </p>
                                                </div>
                                            </div>
                                            {can('EmployeeTeam', 'update') && (
                                                <button
                                                    onClick={() => handleRemoveMember(m.employeeId)}
                                                    className="p-1.5 rounded-full text-[#94a3b8] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                                    title="Remove member"
                                                >
                                                    <UserMinus size={14} />
                                                </button>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </Dialog>
            )}

            <ConfirmDialog
                isOpen={!!showDeleteConfirm}
                onClose={() => setShowDeleteConfirm(null)}
                onConfirm={handleDelete}
                title="Delete team"
                message="Are you sure you want to delete this team? Members will remain in the employee directory."
                type="danger"
                confirmText="Delete team"
            />
        </div>
    );
}
