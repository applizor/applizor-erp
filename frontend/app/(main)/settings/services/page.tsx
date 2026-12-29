'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import PageHeader from '@/components/ui/PageHeader';
import { Plus, Edit2, Trash2, Wrench } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';

export default function ServicesPage() {
    const [services, setServices] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingService, setEditingService] = useState<any>(null);
    const toast = useToast();

    // Form State
    const [name, setName] = useState('');
    const [code, setCode] = useState('');
    const [category, setCategory] = useState('SaaS');
    const [customCategory, setCustomCategory] = useState('');
    const [description, setDescription] = useState('');

    const fetchServices = async () => {
        try {
            setLoading(true);
            const res = await api.get('/services');
            setServices(res.data || []);
        } catch (error) {
            toast.error('Failed to load services');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchServices();
    }, []);

    const resetForm = () => {
        setName('');
        setCode('');
        setCategory('SaaS');
        setCustomCategory('');
        setDescription('');
        setEditingService(null);
    };

    const handleEdit = (service: any) => {
        setEditingService(service);
        setName(service.name);
        setCode(service.code);
        setDescription(service.description || '');

        const standardCategories = ['SaaS', 'Marketing', 'Custom Development', 'Consulting'];
        if (standardCategories.includes(service.category)) {
            setCategory(service.category);
            setCustomCategory('');
        } else {
            setCategory('custom');
            setCustomCategory(service.category);
        }
        setIsModalOpen(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            const finalCategory = category === 'custom' ? customCategory.trim() : category;
            if (!finalCategory) {
                toast.error('Please specify a category');
                return;
            }

            const payload = {
                name,
                code: code.trim(),
                category: finalCategory,
                description
            };

            if (editingService) {
                await api.put(`/services/${editingService.id}`, payload);
                toast.success('Service updated successfully');
            } else {
                await api.post('/services', payload);
                toast.success('Service created successfully');
            }
            setIsModalOpen(false);
            resetForm();
            fetchServices();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to save service');
        }
    };

    const handleDelete = async (id: string) => {
        if (!confirm('Are you sure you want to deactivate this service?')) return;
        try {
            await api.delete(`/services/${id}`);
            toast.success('Service deactivated');
            fetchServices();
        } catch (error) {
            toast.error('Failed to delete service');
        }
    };

    return (
        <div className="space-y-5 pb-6">
            <PageHeader
                title="Product & service catalog"
                subtitle="Manage company services and categories"
                icon={Wrench}
                actions={
                    <button
                        onClick={() => { resetForm(); setIsModalOpen(true); }}
                        className="btn-primary gap-2 whitespace-nowrap"
                    >
                        <Plus size={14} /> Add service
                    </button>
                }
            />

            {loading ? (
                <div className="flex justify-center p-12">
                    <LoadingSpinner />
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {services.map((service) => (
                        <div key={service.id} className="group ent-card ent-card-interactive flex flex-col justify-between min-h-[172px] p-5 animate-fade-in">
                            <div>
                                <div className="flex justify-between items-start gap-2 mb-2.5">
                                    <div className="min-w-0">
                                        <h3 className="text-[14.5px] font-semibold text-[#0f172a] truncate">{service.name}</h3>
                                        <p className="text-[11.5px] font-mono text-[#64748b] mt-0.5 truncate">{service.code}</p>
                                    </div>
                                    <div className="flex gap-1 opacity-80 group-hover:opacity-100 transition-opacity shrink-0">
                                        <button type="button" onClick={() => handleEdit(service)} className="w-8 h-8 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] flex items-center justify-center transition-colors" aria-label={`Edit ${service.name}`}>
                                            <Edit2 size={14} />
                                        </button>
                                        <button type="button" onClick={() => handleDelete(service.id)} className="w-8 h-8 rounded-lg hover:bg-[#fdecec] text-[#64748b] hover:text-[#be123c] flex items-center justify-center transition-colors" aria-label={`Delete ${service.name}`}>
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                </div>

                                <div className="mb-3">
                                    <span className="ent-badge ent-badge-neutral">
                                        {service.category}
                                    </span>
                                </div>

                                {service.description && (
                                    <p className="text-[12.5px] text-[#475569] line-clamp-3 leading-relaxed">
                                        {service.description}
                                    </p>
                                )}
                            </div>

                            <div className="mt-4 pt-3 border-t border-slate-900/[0.06] flex items-center justify-between">
                                <span className={`ent-badge ${service.isActive ? 'ent-badge-success' : 'ent-badge-danger'}`}>
                                    <span className={`w-1.5 h-1.5 rounded-full ${service.isActive ? 'bg-[#16a34a]' : 'bg-[#e11d48]'}`} />
                                    {service.isActive ? 'Active' : 'Inactive'}
                                </span>
                            </div>
                        </div>
                    ))}
                    {services.length === 0 && (
                        <div className="col-span-full ent-card text-center p-12 text-[#64748b] text-[13px]">
                            No services defined in the catalog yet. Click &ldquo;Add service&rdquo; to create one.
                        </div>
                    )}
                </div>
            )}

            <Dialog
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                title={editingService ? 'Edit service' : 'New product or service'}
                maxWidth="md"
            >
                        <form onSubmit={handleSubmit} className="space-y-4">
                            <div className="ent-form-group">
                                <label className="ent-label">Service name</label>
                                <input type="text" className="ent-input" value={name} onChange={e => setName(e.target.value)} required placeholder="e.g. Retail ERP Software" />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Internal code (for AI matching)</label>
                                <input type="text" className="ent-input font-mono" value={code} onChange={e => setCode(e.target.value)} required placeholder="e.g. retail_erp" />
                            </div>

                            <div className="ent-form-group">
                                <CustomSelect
                                    label="Service category"
                                    value={category}
                                    onChange={setCategory}
                                    options={[
                                        { label: 'SaaS Suite', value: 'SaaS' },
                                        { label: 'Marketing & SEO', value: 'Marketing' },
                                        { label: 'Custom Development', value: 'Custom Development' },
                                        { label: 'Consulting', value: 'Consulting' },
                                        { label: '+ Add custom category…', value: 'custom' }
                                    ]}
                                />
                            </div>

                            {category === 'custom' && (
                                <div className="ent-form-group animate-fade-in">
                                    <label className="ent-label">Custom category name</label>
                                    <input type="text" className="ent-input" value={customCategory} onChange={e => setCustomCategory(e.target.value)} required placeholder="e.g. Hardware Maintenance" />
                                </div>
                            )}

                            <div className="ent-form-group">
                                <label className="ent-label">Description</label>
                                <textarea className="ent-textarea min-h-[84px]" value={description} onChange={e => setDescription(e.target.value)} placeholder="Service package overview and details…" />
                            </div>
                            <div className="pt-2 flex justify-end gap-2">
                                <button type="button" onClick={() => setIsModalOpen(false)} className="btn-secondary whitespace-nowrap">
                                    Cancel
                                </button>
                                <button type="submit" className="btn-primary whitespace-nowrap">
                                    {editingService ? 'Update service' : 'Create service'}
                                </button>
                            </div>
                        </form>
            </Dialog>
        </div>
    );
}
