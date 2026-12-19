import { useState, useEffect } from 'react';
import { Save, Calendar, DollarSign, Tag, Briefcase } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Dialog } from '@/components/ui/Dialog';
import { CustomSelect } from '@/components/ui/CustomSelect';

import { CurrencySelect } from '@/components/ui/CurrencySelect';

interface EditProjectModalProps {
    isOpen: boolean;
    onClose: () => void;
    project: any;
    onUpdate: () => void;
}

export function EditProjectModal({ isOpen, onClose, project, onUpdate }: EditProjectModalProps) {
    const toast = useToast();
    const [loading, setLoading] = useState(false);
    const [formData, setFormData] = useState({
        name: '',
        status: '',
        startDate: '',
        endDate: '',
        budget: '',
        currency: 'INR',
        description: '',
        gitRepoUrl: '',
        systemPath: '',
        gitBranch: 'main'
    });

    useEffect(() => {
        if (project) {
            setFormData({
                name: project.name || '',
                status: project.status || 'planning',
                startDate: project.startDate ? new Date(project.startDate).toISOString().split('T')[0] : '',
                endDate: project.endDate ? new Date(project.endDate).toISOString().split('T')[0] : '',
                budget: project.budget || '',
                currency: project.currency || 'INR',
                description: project.description || '',
                gitRepoUrl: project.gitRepoUrl || '',
                systemPath: project.systemPath || '',
                gitBranch: project.gitBranch || 'main'
            });
        }
    }, [project, isOpen]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        try {
            await api.put(`/projects/${project.id}`, {
                ...formData,
                budget: Number(formData.budget)
            });
            toast.success('Project updated successfully');
            onUpdate();
            onClose();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to update project');
        } finally {
            setLoading(false);
        }
    };

    if (!isOpen) return null;

    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title="Edit Project Configuration"
            maxWidth="2xl"
        >
            <p className="text-[10px] text-gray-500 font-bold uppercase tracking-wide -mt-3 mb-4">Update core parameters</p>

                <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="md:col-span-2 ent-form-group">
                        <label className="ent-label">Project Name</label>
                        <div className="relative">
                            <Briefcase className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-3.5 h-3.5" />
                            <input
                                type="text"
                                className="ent-input pl-9"
                                value={formData.name}
                                onChange={e => setFormData({ ...formData, name: e.target.value })}
                                placeholder="Project Title"
                                required
                            />
                        </div>
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Status Protocol</label>
                        <CustomSelect
                            value={formData.status}
                            onChange={(val) => setFormData({ ...formData, status: val })}
                            options={[
                                { label: 'Planning', value: 'planning' },
                                { label: 'Active', value: 'active' },
                                { label: 'On Hold', value: 'on-hold' },
                                { label: 'Completed', value: 'completed' },
                                { label: 'Cancelled', value: 'cancelled' }
                            ]}
                            className="w-full"
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Allocated Budget</label>
                        <div className="flex gap-2">
                            <CurrencySelect
                                value={formData.currency}
                                onChange={(val) => setFormData({ ...formData, currency: val })}
                                className="w-24"
                            />
                            <div className="relative flex-1">
                                <input
                                    type="number"
                                    className="ent-input pl-3"
                                    value={formData.budget}
                                    onChange={e => setFormData({ ...formData, budget: e.target.value })}
                                    placeholder="0.00"
                                />
                            </div>
                        </div>
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Start Date</label>
                        <div className="relative">
                            <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-3.5 h-3.5" />
                            <input
                                type="date"
                                className="ent-input pl-9"
                                value={formData.startDate}
                                onChange={e => setFormData({ ...formData, startDate: e.target.value })}
                            />
                        </div>
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Deadline / End Date</label>
                        <div className="relative">
                            <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-3.5 h-3.5" />
                            <input
                                type="date"
                                className="ent-input pl-9"
                                value={formData.endDate}
                                onChange={e => setFormData({ ...formData, endDate: e.target.value })}
                            />
                        </div>
                    </div>

                    {/* Git Repository Configuration */}
                    <div className="md:col-span-2 border-t border-gray-100 pt-4 mt-2">
                        <h3 className="text-xs font-bold text-gray-800 uppercase tracking-wider mb-3">Repository & Local Path</h3>
                    </div>

                    <div className="md:col-span-2 ent-form-group">
                        <label className="ent-label">Git Repository URL</label>
                        <input
                            type="text"
                            className="ent-input"
                            value={formData.gitRepoUrl}
                            onChange={e => setFormData({ ...formData, gitRepoUrl: e.target.value })}
                            placeholder="https://github.com/username/repo"
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Local System Path (C:/path/to/repo)</label>
                        <input
                            type="text"
                            className="ent-input"
                            value={formData.systemPath}
                            onChange={e => setFormData({ ...formData, systemPath: e.target.value })}
                            placeholder="e.g. F:/Repositories/repo"
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Git Branch</label>
                        <input
                            type="text"
                            className="ent-input"
                            value={formData.gitBranch}
                            onChange={e => setFormData({ ...formData, gitBranch: e.target.value })}
                            placeholder="e.g. main"
                        />
                    </div>

                    <div className="md:col-span-2 ent-form-group">
                        <label className="ent-label">Description / Scope</label>
                        <textarea
                            className="ent-input h-24 resize-none"
                            value={formData.description}
                            onChange={e => setFormData({ ...formData, description: e.target.value })}
                            placeholder="Brief description of the project scope..."
                        />
                    </div>

                    <div className="md:col-span-2 flex justify-end gap-3 pt-4 border-t border-gray-50">
                        <button type="button" onClick={onClose} className="px-4 py-2 text-xs font-bold text-gray-500 hover:text-gray-900 uppercase tracking-wider transition-colors">
                            Cancel
                        </button>
                        <button type="submit" disabled={loading} className="btn-primary flex items-center gap-2">
                            {loading ? <LoadingSpinner size="sm" /> : <Save size={14} />}
                            Save Changes
                        </button>
                    </div>
                </form>
        </Dialog>
    );
}
