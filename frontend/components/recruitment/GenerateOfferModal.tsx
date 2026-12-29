import { useEffect, useState } from 'react';
import { Briefcase, Building, DollarSign, Calendar, FileText } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { CustomSelect } from '@/components/ui/CustomSelect';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';

interface Template {
    id: string;
    name: string;
}

interface GenerateOfferModalProps {
    isOpen: boolean;
    onClose: () => void;
    candidateId: string;
    candidateName: string;
    jobTitle?: string;
    onSuccess: () => void;
}

export default function GenerateOfferModal({ isOpen, onClose, candidateId, candidateName, jobTitle, onSuccess }: GenerateOfferModalProps) {
    const toast = useToast();
    const [loading, setLoading] = useState(false);
    const [templates, setTemplates] = useState<Template[]>([]);
    const [formData, setFormData] = useState({
        position: jobTitle || '',
        department: '',
        salary: '',
        startDate: '',
        templateId: ''
    });

    useEffect(() => {
        if (isOpen) {
            fetchTemplates();
        }
    }, [isOpen]);

    const fetchTemplates = async () => {
        try {
            const res = await api.get('/document-templates/type/Offer Letter');
            setTemplates(res.data);
            if (res.data.length > 0) {
                setFormData(prev => ({ ...prev, templateId: res.data[0].id }));
            }
        } catch (error) {
            console.error('Failed to fetch templates:', error);
        }
    };

    const handleDownload = async () => {
        try {
            const res = await api.get(`/recruitment/candidates/${candidateId}/offer/download`, { responseType: 'blob' });
            const url = window.URL.createObjectURL(new Blob([res.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `Offer_${candidateName.replace(/\s+/g, '_')}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
        } catch (err) {
            console.error('Download failed', err);
            toast.error('Failed to download offer PDF');
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setLoading(true);
            await api.post('/recruitment/offers', {
                candidateId,
                ...formData
            });

            toast.success('Offer letter generated');
            await handleDownload();
            onSuccess();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to generate offer');
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title="Generate offer letter"
            subtitle={`Candidate: ${candidateName}`}
            maxWidth="md"
        >
            <form onSubmit={handleSubmit} className="space-y-4">
                <div className="ent-form-group">
                    <label className="ent-label flex items-center gap-1.5">
                        <Briefcase size={12} className="text-[#64748b]" aria-hidden="true" /> Position title <span className="text-[#be123c]">*</span>
                    </label>
                    <input
                        type="text"
                        required
                        className="ent-input"
                        value={formData.position}
                        onChange={e => setFormData({ ...formData, position: e.target.value })}
                    />
                </div>

                <div className="ent-form-group">
                    <label className="ent-label flex items-center gap-1.5">
                        <FileText size={12} className="text-[#64748b]" aria-hidden="true" /> Offer letter template <span className="text-[#be123c]">*</span>
                    </label>
                    <CustomSelect
                        options={templates.map(t => ({ label: t.name, value: t.id }))}
                        value={formData.templateId}
                        onChange={(val) => setFormData({ ...formData, templateId: val })}
                        placeholder="Select template..."
                    />
                </div>

                <div className="ent-form-group">
                    <label className="ent-label flex items-center gap-1.5">
                        <Building size={12} className="text-[#64748b]" aria-hidden="true" /> Department <span className="text-[#be123c]">*</span>
                    </label>
                    <input
                        type="text"
                        required
                        placeholder="e.g. Engineering, Sales"
                        className="ent-input"
                        value={formData.department}
                        onChange={e => setFormData({ ...formData, department: e.target.value })}
                    />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="ent-form-group">
                        <label className="ent-label flex items-center gap-1.5">
                            <DollarSign size={12} className="text-[#64748b]" aria-hidden="true" /> Annual CTC <span className="text-[#be123c]">*</span>
                        </label>
                        <input
                            type="number"
                            required
                            min="0"
                            className="ent-input tabular-nums"
                            value={formData.salary}
                            onChange={e => setFormData({ ...formData, salary: e.target.value })}
                        />
                    </div>
                    <div className="ent-form-group">
                        <label className="ent-label flex items-center gap-1.5">
                            <Calendar size={12} className="text-[#64748b]" aria-hidden="true" /> Start date <span className="text-[#be123c]">*</span>
                        </label>
                        <input
                            type="date"
                            required
                            className="ent-input tabular-nums"
                            value={formData.startDate}
                            onChange={e => setFormData({ ...formData, startDate: e.target.value })}
                        />
                    </div>
                </div>

                <div className="pt-4 flex justify-end gap-2 border-t border-slate-900/[0.06]">
                    <button
                        type="button"
                        onClick={onClose}
                        className="btn-secondary"
                    >
                        Cancel
                    </button>
                    <button
                        type="submit"
                        disabled={loading || !formData.templateId}
                        className="inline-flex items-center justify-center h-9 px-4 rounded-lg bg-[#15803d] text-white text-[12.5px] font-medium shadow-[0_6px_14px_-4px_rgba(21,128,61,0.42)] hover:bg-[#166534] transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                        {loading ? 'Generating…' : 'Create & download'}
                    </button>
                </div>
            </form>
        </Dialog>
    );
}
