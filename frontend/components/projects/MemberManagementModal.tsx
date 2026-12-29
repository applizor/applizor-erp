import { useState, useEffect } from 'react';
import { Search, Trash2 } from 'lucide-react';
import { employeesApi } from '@/lib/api/employees';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Dialog } from '@/components/ui/Dialog';

interface MemberManagementModalProps {
    isOpen: boolean;
    onClose: () => void;
    projectId: string;
    currentMembers: any[];
    onUpdate: () => void;
}

export function MemberManagementModal({ isOpen, onClose, projectId, currentMembers, onUpdate }: MemberManagementModalProps) {
    const toast = useToast();
    const [search, setSearch] = useState('');
    const [employees, setEmployees] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [addingInfo, setAddingInfo] = useState<{ id: string, role: string } | null>(null);

    useEffect(() => {
        if (isOpen && search.length > 1) {
            const timer = setTimeout(() => {
                searchEmployees();
            }, 300);
            return () => clearTimeout(timer);
        } else {
            setEmployees([]);
        }
    }, [search, isOpen]);

    const searchEmployees = async () => {
        setLoading(true);
        try {
            // Assuming the employees API supports a 'search' or 'q' param, and returns a list.
            // Adjust query param based on actual API capability verified earlier or standard pattern.
            // Using 'search' as a safe bet from typical list endpoints in this project.
            const res = await employeesApi.getAll({ search, limit: 5 });
            // Filter out already assigned members
            const memberIds = new Set(currentMembers.map(m => m.employeeId));
            const available = (res.employees || res).filter((e: any) => !memberIds.has(e.id));
            setEmployees(available);
        } catch (error) {
            console.error(error);
        } finally {
            setLoading(false);
        }
    };

    const handleAddMember = async (employeeId: string, role: string = 'member') => {
        try {
            await api.post(`/projects/${projectId}/members`, { employeeId, role });
            toast.success('Team member added successfully');
            setAddingInfo(null);
            setSearch('');
            setEmployees([]);
            onUpdate();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to add member');
        }
    };

    const handleRemoveMember = async (memberId: string) => {
        if (!confirm('Are you sure you want to remove this member?')) return;
        try {
            await api.delete(`/projects/${projectId}/members/${memberId}`);
            toast.success('Member removed');
            onUpdate();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to remove member');
        }
    };

    if (!isOpen) return null;

    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title="Manage project team"
            subtitle="Assign member roles and project access"
            maxWidth="lg"
        >
                <div className="space-y-5">
                    {/* Search Section */}
                    <div className="space-y-2">
                        <label className="ent-label">Add member</label>
                        <div className="relative">
                            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
                            <input
                                type="text"
                                placeholder="Search employees by name..."
                                className="ent-input pl-9"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                            />
                        </div>

                        {/* Search Results */}
                        {(loading || employees.length > 0) && (
                            <div className="border border-slate-200/70 rounded-xl overflow-hidden max-h-48 overflow-y-auto bg-white shadow-md divide-y divide-slate-100">
                                {loading && <div className="p-4 flex justify-center"><LoadingSpinner size="sm" /></div>}
                                {!loading && employees.map(emp => (
                                    <div key={emp.id} className="flex items-center justify-between p-3 hover:bg-slate-50/80 transition-colors gap-3">
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="w-8 h-8 rounded-full bg-[#111827] text-white flex items-center justify-center text-xs font-semibold shrink-0">
                                                {emp.firstName?.[0]}{emp.lastName?.[0]}
                                            </div>
                                            <div className="min-w-0">
                                                <p className="text-xs font-semibold text-slate-900 truncate">{emp.firstName} {emp.lastName}</p>
                                                <p className="text-[11px] text-slate-500 truncate">{emp.position?.title || 'No position'}</p>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => handleAddMember(emp.id, 'member')}
                                                className="px-2.5 py-1 bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 transition-colors text-[11px] font-medium whitespace-nowrap"
                                                title="Add as Member"
                                            >
                                                Member
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleAddMember(emp.id, 'lead')}
                                                className="px-2.5 py-1 bg-[#fff2e5] text-[#c2410c] rounded-lg hover:bg-amber-100 transition-colors text-[11px] font-medium whitespace-nowrap"
                                                title="Add as Team Lead"
                                            >
                                                Lead
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleAddMember(emp.id, 'manager')}
                                                className="px-2.5 py-1 bg-[#111827] text-white rounded-lg hover:bg-slate-800 transition-colors text-[11px] font-medium whitespace-nowrap"
                                                title="Add as Project Manager"
                                            >
                                                Manager
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Current Members List */}
                    <div className="space-y-2">
                        <label className="ent-label">Current team ({currentMembers.length})</label>
                        <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                            {currentMembers.length === 0 && (
                                <p className="text-xs text-slate-400 text-center py-6 bg-white/50 border border-dashed border-slate-900/[0.12] rounded-xl">
                                    No members assigned yet.
                                </p>
                            )}
                            {currentMembers.map(member => (
                                <div key={member.id} className="flex items-center justify-between p-3 bg-white/70 rounded-xl border border-slate-900/[0.08]">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="w-8 h-8 rounded-full bg-[#111827] text-white flex items-center justify-center text-xs font-semibold shrink-0">
                                            {member.employee.firstName?.[0]}{member.employee.lastName?.[0]}
                                        </div>
                                        <div className="min-w-0">
                                            <p className="text-xs font-semibold text-slate-900 truncate">{member.employee.firstName} {member.employee.lastName}</p>
                                            <div className="flex items-center gap-2 mt-0.5">
                                                {member.employee.position?.title && (
                                                    <span className="text-[11px] text-slate-500 truncate">{member.employee.position.title}</span>
                                                )}
                                                <span className="ent-badge ent-badge-neutral capitalize">{member.role}</span>
                                            </div>
                                        </div>
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => handleRemoveMember(member.id)}
                                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors shrink-0"
                                        title="Remove member"
                                    >
                                        <Trash2 size={14} />
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
        </Dialog>
    );
}
