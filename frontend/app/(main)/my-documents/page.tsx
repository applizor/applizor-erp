
'use client';

import { useState, useEffect } from 'react';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { employeeDocumentsApi, EmployeeDocument } from '@/lib/api/employee-documents';
import { Upload, FileText, Trash2, CheckCircle, XCircle, Clock, Eye, Download } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import { Label } from '@/components/ui/Label';
import { Input } from '@/components/ui/Input';
import { formatDate } from '@/lib/format';

export default function MyDocumentsPage() {
    const toast = useToast();
    const [documents, setDocuments] = useState<EmployeeDocument[]>([]);
    const [loading, setLoading] = useState(true);
    const [isUploadOpen, setIsUploadOpen] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [uploadType, setUploadType] = useState('other');

    useEffect(() => {
        loadDocuments();
    }, []);

    const loadDocuments = async () => {
        try {
            setLoading(true);
            const data = await employeeDocumentsApi.getMine();
            setDocuments(data);
        } catch (error) {
            console.error('Failed to load documents', error);
            // toast.error('Failed to load documents');
        } finally {
            setLoading(false);
        }
    };

    const handleUpload = async (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const form = e.currentTarget;
        const fileInput = form.querySelector('input[type="file"]') as HTMLInputElement;

        if (!fileInput.files || fileInput.files.length === 0) {
            toast.error('Please select a file');
            return;
        }

        const file = fileInput.files[0];
        if (file.size > 5 * 1024 * 1024) { // 5MB limit
            toast.error('File size must be less than 5MB');
            return;
        }

        setUploading(true);
        const formData = new FormData();
        formData.append('file', file);
        formData.append('type', uploadType);
        formData.append('name', file.name); // Optional, backend can derive

        try {
            await employeeDocumentsApi.upload(formData);
            toast.success('Document uploaded successfully');
            setIsUploadOpen(false);
            loadDocuments();
        } catch (error) {
            toast.error('Failed to upload document');
        } finally {
            setUploading(false);
        }
    };

    const handleDelete = async (id: string) => {
        if (!confirm('Are you sure you want to delete this document?')) return;
        try {
            await employeeDocumentsApi.delete(id);
            toast.success('Document deleted');
            loadDocuments();
        } catch (error) {
            toast.error('Failed to delete document');
        }
    };

    const getStatusBadge = (status: string) => {
        switch (status) {
            case 'approved': return <span className="ent-badge ent-badge-success flex items-center gap-1"><CheckCircle size={10} /> Approved</span>;
            case 'rejected': return <span className="ent-badge ent-badge-danger flex items-center gap-1"><XCircle size={10} /> Rejected</span>;
            default: return <span className="ent-badge ent-badge-warning flex items-center gap-1"><Clock size={10} /> Pending</span>;
        }
    };

    if (loading) return <LoadingSpinner />;

    return (
        <div className="space-y-5">
            {/* Header */}
            <div className="ent-page-header-container">
                <div className="flex items-center gap-3.5">
                    <div className="ent-icon-box">
                        <FileText className="w-5 h-5" />
                    </div>
                    <div>
                        <h2 className="ent-page-title">My documents</h2>
                        <p className="ent-page-subtitle">
                            Manage your personal files and verified records
                        </p>
                    </div>
                </div>

                <Button onClick={() => setIsUploadOpen(true)} variant="primary">
                    <Upload size={14} className="mr-2" /> Upload document
                </Button>
            </div>

            {/* Documents List */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {documents.length === 0 && (
                    <div className="col-span-full ent-card text-center py-12 border-dashed border-slate-200/80">
                        <p className="text-slate-500 font-medium text-sm">No documents found</p>
                    </div>
                )}

                {documents.map((doc) => (
                    <div key={doc.id} className="ent-card ent-card-interactive group">
                        <div className="p-5">
                            <div className="flex justify-between items-start mb-4">
                                <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                    <FileText size={17} />
                                </div>
                                {getStatusBadge(doc.status)}
                            </div>

                            <h3 className="text-[14.5px] font-semibold text-slate-900 mb-1.5 truncate" title={doc.name}>
                                {doc.name}
                            </h3>
                            <p className="text-xs font-normal text-slate-500 capitalize mb-4">
                                {doc.type.replace('_', ' ')} · {(doc.fileSize / 1024).toFixed(0)} KB
                            </p>

                            <div className="flex items-center justify-between pt-3 border-t border-slate-900/[0.06]">
                                <span className="text-xs text-slate-400 tabular-nums">
                                    {formatDate(doc.createdAt)}
                                </span>
                                <div className="flex gap-2">
                                    {doc.status !== 'approved' && (
                                        <button
                                            type="button"
                                            onClick={() => handleDelete(doc.id)}
                                            className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                                            title="Delete"
                                            aria-label={`Delete ${doc.name}`}
                                        >
                                            <Trash2 size={14} />
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                ))}
            </div>

            {/* Upload Modal */}
            <Dialog isOpen={isUploadOpen} onClose={() => setIsUploadOpen(false)} title="Upload document">
                <form onSubmit={handleUpload} className="space-y-5">
                    <div className="space-y-1.5">
                        <Label>Document type</Label>
                        <CustomSelect
                            searchable={false}
                            ariaLabel="Document type"
                            value={uploadType}
                            onChange={setUploadType}
                            options={[
                                { label: 'ID Proof (Passport/DL/Aadhaar)', value: 'id_proof' },
                                { label: 'Address Proof', value: 'address_proof' },
                                { label: 'Education Certificate', value: 'education' },
                                { label: 'Experience Letter', value: 'experience' },
                                { label: 'Other', value: 'other' },
                            ]}
                        />
                    </div>

                    <div className="space-y-1.5">
                        <Label>Select file</Label>
                        <div className="border-2 border-dashed border-slate-900/[0.14] rounded-xl p-6 flex flex-col items-center justify-center text-center hover:border-slate-900/25 hover:bg-white transition-colors cursor-pointer bg-white/60 relative">
                            <input
                                type="file"
                                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                                accept=".pdf,.jpg,.jpeg,.png,.docx"
                            />
                            <Upload className="w-6 h-6 text-[#64748b] mb-2" aria-hidden="true" />
                            <p className="text-[12.5px] font-medium text-[#334155]">Click to browse or drag file</p>
                            <p className="text-[11px] text-[#64748b] mt-1">PDF, IMG, DOCX (max 5 MB)</p>
                        </div>
                    </div>

                    <div className="pt-2 flex justify-end gap-2">
                        <Button type="button" variant="outline" onClick={() => setIsUploadOpen(false)}>Cancel</Button>
                        <Button type="submit" disabled={uploading}>
                            {uploading ? <><LoadingSpinner size="sm" /> Uploading...</> : 'Upload'}
                        </Button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}
