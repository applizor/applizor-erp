'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import api from '@/lib/api';
import { Shield, Save, ArrowLeft, Layers, Sliders } from 'lucide-react';
import Link from 'next/link';

const ACCESS_OPTIONS = [
    { label: 'None', value: 'none' },
    { label: 'All (Full Access)', value: 'all' },
    { label: 'Added (My Entry)', value: 'added' },
    { label: 'Owned (Assigned)', value: 'owned' },
    { label: 'Added & Owned', value: 'added_owned' },
];

export default function EditRolePage({ params }: { params: { id: string } }) {
    const toast = useToast();
    const router = useRouter();
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [modules, setModules] = useState<string[]>([]);
    const [matrix, setMatrix] = useState<Record<string, any>>({});
    const [loading, setLoading] = useState(false);
    const [fetching, setFetching] = useState(true);
    const [roleId, setRoleId] = useState<string>('');

    useEffect(() => {
        if (params.id) {
            setRoleId(params.id);
            fetchData(params.id);
        }
    }, [params.id]);

    const fetchData = async (id: string) => {
        try {
            const [metaRes, roleRes] = await Promise.all([
                api.get('/roles/permissions'),
                api.get(`/roles/${id}`)
            ]);

            const moduleList = metaRes.data.modules || [];
            // De-duplicate modules to prevent repeating rows
            const uniqueModules = Array.from(new Set(moduleList)) as string[];
            setModules(uniqueModules);

            // Initialize empty matrix
            const initMatrix: any = {};
            moduleList.forEach((m: string) => {
                initMatrix[m] = {
                    createLevel: 'none',
                    readLevel: 'none',
                    updateLevel: 'none',
                    deleteLevel: 'none'
                };
            });

            // Populate with Role Data
            const roleData = roleRes.data;
            setName(roleData.name);
            setDescription(roleData.description || '');

            if (roleData.permissions && Array.isArray(roleData.permissions)) {
                roleData.permissions.forEach((perm: any) => {
                    if (initMatrix[perm.module]) {
                        initMatrix[perm.module] = {
                            createLevel: perm.createLevel,
                            readLevel: perm.readLevel,
                            updateLevel: perm.updateLevel,
                            deleteLevel: perm.deleteLevel
                        };
                    }
                });
            }

            setMatrix(initMatrix);
        } catch (error: any) {
            console.error('Failed to fetch data', error);
            toast.error('Failed to load role data. Check connection.');
        } finally {
            setFetching(false);
        }
    };

    const handleLevelChange = (module: string, action: string, value: string) => {
        setMatrix(prev => ({
            ...prev,
            [module]: {
                ...prev[module],
                [action]: value
            }
        }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        try {
            const permissionsArray = Object.keys(matrix).map(module => ({
                module,
                ...matrix[module]
            }));

            await api.put(`/roles/${roleId}`, {
                name,
                description,
                permissions: permissionsArray
            });
            toast.success('Security Policy Updated Successfully');
            router.push('/settings/roles');
        } catch (error: any) {
            console.error('Error updating role', error);
            toast.error(error.response?.data?.error || 'Failed to update role');
        } finally {
            setLoading(false);
        }
    };

    if (fetching) return (
        <div className="flex flex-col justify-center items-center h-96">
            <LoadingSpinner size="lg" />
            <p className="text-[12.5px] font-medium text-[#64748b] mt-4">Loading role permissions…</p>
        </div>
    );

    return (
        <div className="max-w-7xl mx-auto pb-12 space-y-5">
            <PageHeader
                title="Edit role"
                subtitle={`Role ID: ${roleId.substring(0, 8)}`}
                icon={Shield}
                actions={
                    <div className="flex items-center gap-2.5">
                        <Link
                            href="/settings/roles"
                            className="btn-secondary gap-1.5 whitespace-nowrap"
                        >
                            <ArrowLeft className="w-3.5 h-3.5" />
                            Cancel
                        </Link>
                        <button
                            onClick={handleSubmit}
                            disabled={loading}
                            className="btn-primary gap-2 whitespace-nowrap"
                        >
                            <Save className="w-4 h-4" />
                            {loading ? 'Saving changes…' : 'Save changes'}
                        </button>
                    </div>
                }
            />

            <form onSubmit={handleSubmit} className="space-y-5">
                <div className="ent-card p-6">
                    <div className="flex items-center gap-2.5 mb-5 pb-3 border-b border-slate-900/[0.06]">
                        <span className="w-8 h-8 rounded-full bg-[#eef2f6] text-[#111827] flex items-center justify-center shrink-0">
                            <Layers className="w-4 h-4" />
                        </span>
                        <h2 className="text-[15px] font-semibold text-[#0f172a]">
                            Role details
                        </h2>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div className="ent-form-group">
                            <label className="ent-label">Role name</label>
                            <input
                                type="text"
                                required
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                className="ent-input font-medium"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Description</label>
                            <input
                                type="text"
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                className="ent-input"
                            />
                        </div>
                    </div>
                </div>

                <div className="ent-card overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-900/[0.06] bg-slate-50/60 flex justify-between items-center">
                        <h2 className="text-[14.5px] font-semibold text-[#0f172a] flex items-center gap-2">
                            <Sliders className="w-4 h-4 text-[#64748b]" />
                            Module permissions
                        </h2>
                        <span className="ent-badge ent-badge-neutral">Default access: None</span>
                    </div>

                    <div className="overflow-x-auto">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th scope="col" className="text-left">Module</th>
                                    {['createLevel', 'readLevel', 'updateLevel', 'deleteLevel'].map(action => (
                                        <th key={action} scope="col" className="text-left capitalize">
                                            {action.replace('Level', '')}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {modules.map((module) => (
                                    <tr key={module}>
                                        <td className="whitespace-nowrap font-semibold text-[#0f172a] capitalize">
                                            {module.replace('-', ' ')}
                                        </td>
                                        {['createLevel', 'readLevel', 'updateLevel', 'deleteLevel'].map(action => {
                                            const currentVal = matrix[module]?.[action] || 'none';
                                            const dotClass =
                                                currentVal === 'all'
                                                    ? 'bg-[#16a34a]'
                                                    : currentVal === 'none'
                                                        ? 'bg-[#94a3b8]'
                                                        : 'bg-[#2563eb]';

                                            return (
                                                <td key={action} className="whitespace-nowrap">
                                                    <CustomSelect
                                                        searchable={false}
                                                        className="min-w-[165px] max-w-[190px]"
                                                        value={currentVal}
                                                        onChange={(val) => handleLevelChange(module, action, val)}
                                                        leftIcon={<span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />}
                                                        options={ACCESS_OPTIONS}
                                                        ariaLabel={`${module} ${action.replace('Level', '')} permission`}
                                                    />
                                                </td>
                                            );
                                        })}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </form>
        </div>
    );
}
