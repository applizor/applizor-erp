import { useState, useEffect } from 'react';
import { Save, Calendar, Briefcase } from 'lucide-react';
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
            title="Edit project settings"
            subtitle="Update general details, budget, and repository paths"
            maxWidth="2xl"
        >
                <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div className="md:col-span-2 ent-form-group">
                        <label className="ent-label">Project name</label>
                        <div className="relative">
                            <Briefcase className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-3.5 h-3.5" />
                            <input
                                type="text"
                                className="ent-input pl-9"
                                value={formData.name}
                                onChange={e => setFormData({ ...formData, name: e.target.value })}
                                placeholder="Project title"
                                required
                            />
                        </div>
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Status</label>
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
                        <label className="ent-label">Allocated budget</label>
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
                        <label className="ent-label">Start date</label>
                        <div className="relative">
                            <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-3.5 h-3.5" />
                            <input
                                type="date"
                                className="ent-input pl-9"
                                value={formData.startDate}
                                onChange={e => setFormData({ ...formData, startDate: e.target.value })}
                            />
                        </div>
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">End date</label>
                        <div className="relative">
                            <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-3.5 h-3.5" />
                            <input
                                type="date"
                                className="ent-input pl-9"
                                value={formData.endDate}
                                onChange={e => setFormData({ ...formData, endDate: e.target.value })}
                            />
                        </div>
                    </div>

                    {/* Git Repository Configuration */}
                    <div className="md:col-span-2 border-t border-slate-100 pt-4 mt-1">
                        <h3 className="text-xs font-semibold text-slate-800 mb-1">Repository &amp; local path</h3>
                    </div>

                    <div className="md:col-span-2 ent-form-group">
                        <label className="ent-label">Git repository URL</label>
                        <input
                            type="text"
                            className="ent-input"
                            value={formData.gitRepoUrl}
                            onChange={e => setFormData({ ...formData, gitRepoUrl: e.target.value })}
                            placeholder="https://github.com/username/repo"
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Local system path</label>
                        <input
                            type="text"
                            className="ent-input"
                            value={formData.systemPath}
                            onChange={e => setFormData({ ...formData, systemPath: e.target.value })}
                            placeholder="e.g. /Users/dev/repos/project"
                        />
                    </div>

                    <div className="ent-form-group">
                        <label className="ent-label">Git branch</label>
                        <input
                            type="text"
                            className="ent-input"
                            value={formData.gitBranch}
                            onChange={e => setFormData({ ...formData, gitBranch: e.target.value })}
                            placeholder="e.g. main"
                        />
                    </div>

                    <div className="md:col-span-2 ent-form-group">
                        <label className="ent-label">Description &amp; scope</label>
                        <textarea
                            className="ent-textarea h-24 resize-none"
                            value={formData.description}
                            onChange={e => setFormData({ ...formData, description: e.target.value })}
                            placeholder="Brief description of the project scope..."
                        />
                    </div>

                    <div className="md:col-span-2 flex justify-end gap-2.5 pt-4 border-t border-slate-100">
                        <button type="button" onClick={onClose} className="btn-secondary whitespace-nowrap">
                            Cancel
                        </button>
                        <button type="submit" disabled={loading} className="btn-primary flex items-center gap-2 whitespace-nowrap">
                            {loading ? <LoadingSpinner size="sm" /> : <Save size={14} />}
                            Save changes
                        </button>
                    </div>
                </form>
        </Dialog>
    );
}
