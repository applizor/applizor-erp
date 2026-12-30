'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Download,
  Upload,
  Check,
  X,
  Clock,
  AlertCircle,
  FileText,
  Trash2,
  Send,
  BadgeCheck,
  Eye,
} from 'lucide-react';
import {
  PortalDocumentPreviewDialog,
  type PortalPreviewDocument,
} from '@/components/portal/PortalDocumentPreviewDialog';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import {
  MobileCard,
  MobileCardActions,
  MobileCardField,
  MobileCardFields,
  MobileCardHeader,
  MobileCardList,
} from '@/components/ui/MobileCardList';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { formatDate } from '@/lib/format';
import { getPortalActor, useIsMainClient, usePortalPermission } from '@/lib/portal-access';

interface PortalDocument {
  id: string;
  name: string;
  type: string;
  status: string;
  createdAt: string;
  fileSize?: number | null;
  filePath?: string | null;
  mimeType?: string | null;
  rejectionReason?: string | null;
  uploadedById?: string | null;
  clientId?: string | null;
}

const sanitizeFilename = (name: string) => name.replace(/[^\w.\- ()]/g, '_').trim() || 'document';

export default function PortalDocumentsPage() {
  const toast = useToast();
  const { confirm } = useConfirm();
  const isMainClient = useIsMainClient(false);
  const canUploadMember = usePortalPermission('uploadDocuments', undefined, false);
  const canUpload = isMainClient || canUploadMember;

  const [actorClientId, setActorClientId] = useState<string | null>(null);
  const [documents, setDocuments] = useState<PortalDocument[]>([]);
  const [previewDoc, setPreviewDoc] = useState<PortalPreviewDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [uploadForm, setUploadForm] = useState({
    name: '',
    type: 'Onboarding',
    file: null as File | null,
  });

  useEffect(() => {
    setActorClientId(getPortalActor()?.clientId ?? null);
  }, []);

  const fetchDocuments = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const { data } = await api.get('/portal/documents');
      setDocuments(Array.isArray(data) ? data : []);
    } catch (err: any) {
      const msg = err?.response?.data?.error || 'Failed to load documents';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  const canDeleteDocument = (doc: PortalDocument): boolean => {
    if (!canUpload) return false;
    // Never expose delete for staff-uploaded documents or staff-issued final docs
    if (doc.uploadedById) return false;
    if (doc.clientId && actorClientId && doc.clientId !== actorClientId) return false;
    const normalized = (doc.status || '').toLowerCase();
    if (normalized === 'final' || normalized === 'issued') return false;
    return true;
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setUploadForm((prev) => ({ ...prev, file: e.target.files![0] }));
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canUpload) return;
    if (!uploadForm.file || !uploadForm.name.trim()) {
      toast.error('Please select a file and enter a document name');
      return;
    }

    try {
      setUploading(true);
      const formData = new FormData();
      formData.append('file', uploadForm.file);
      formData.append('name', uploadForm.name.trim());
      formData.append('type', uploadForm.type);

      await api.post('/portal/documents', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      toast.success('Document uploaded successfully');
      setIsUploadModalOpen(false);
      setUploadForm({ name: '', type: 'Onboarding', file: null });
      fetchDocuments();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to upload document');
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (doc: PortalDocument) => {
    try {
      const res = await api.get(`/portal/documents/${doc.id}/download`, {
        responseType: 'blob',
      });
      const contentType = res.headers['content-type'];
      const blob = new Blob([res.data], {
        type: typeof contentType === 'string' ? contentType : 'application/octet-stream',
      });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;

      let finalName = sanitizeFilename(doc.name || 'document');
      if (!finalName.includes('.')) {
        const cleanPath = (doc.filePath || '').split('?')[0];
        const ext = cleanPath.split('.').pop();
        if (ext && /^[a-zA-Z0-9]{1,5}$/.test(ext)) {
          finalName = `${finalName}.${ext}`;
        }
      }

      link.setAttribute('download', finalName);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to download document');
    }
  };

  const handleDelete = async (doc: PortalDocument) => {
    if (!canDeleteDocument(doc)) return;
    const ok = await confirm({
      title: 'Delete document',
      message: `Are you sure you want to delete "${doc.name}"?`,
      type: 'danger',
      confirmText: 'Delete',
    });
    if (!ok) return;

    try {
      await api.delete(`/portal/documents/${doc.id}`);
      toast.success('Document deleted successfully');
      fetchDocuments();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to delete document');
    }
  };

  const renderStatusBadge = (status: string) => {
    const normalized = (status || '').toLowerCase();
    switch (normalized) {
      case 'approved':
        return (
          <span className="ent-badge ent-badge-success">
            <Check size={11} aria-hidden="true" /> Approved
          </span>
        );
      case 'rejected':
        return (
          <span className="ent-badge ent-badge-danger">
            <X size={11} aria-hidden="true" /> Rejected
          </span>
        );
      case 'submitted':
        return (
          <span className="ent-badge ent-badge-info">
            <Send size={11} aria-hidden="true" /> Submitted
          </span>
        );
      case 'final':
        return (
          <span className="ent-badge ent-badge-success">
            <BadgeCheck size={11} aria-hidden="true" /> Final
          </span>
        );
      case 'issued':
        return (
          <span className="ent-badge ent-badge-info">
            <FileText size={11} aria-hidden="true" /> Issued
          </span>
        );
      case 'pending':
      default:
        return (
          <span className="ent-badge ent-badge-warning">
            <Clock size={11} aria-hidden="true" /> Pending Review
          </span>
        );
    }
  };

  if (loading) {
    return (
      <div className="h-[55vh] flex items-center justify-center">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  return (
    <div className="portal-page animate-fade-in space-y-6 min-w-0">
      <PageHeader
        title="Documents"
        subtitle="Access issued files and manage your uploaded documents."
        icon={FileText}
        actions={
          canUpload ? (
            <Button type="button" onClick={() => setIsUploadModalOpen(true)}>
              <Upload size={14} className="mr-1.5" aria-hidden="true" />
              Upload Document
            </Button>
          ) : undefined
        }
      />

      {!error && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <MicroBentoCard
            label="Total documents"
            value={documents.length}
            sublabel="Issued & uploaded files"
            highlight
            visual="bars"
          />
          <MicroBentoCard
            label="Approved & final"
            value={
              documents.filter((d) =>
                ['approved', 'final', 'issued'].includes((d.status || '').toLowerCase())
              ).length
            }
            sublabel="Verified company & project files"
            badgeTone="success"
            badge={
              documents.length > 0
                ? `${Math.round(
                    (documents.filter((d) =>
                      ['approved', 'final', 'issued'].includes((d.status || '').toLowerCase())
                    ).length /
                      documents.length) *
                      100
                  )}%`
                : '0%'
            }
            visual="ring"
            progress={
              documents.length > 0
                ? (documents.filter((d) =>
                    ['approved', 'final', 'issued'].includes((d.status || '').toLowerCase())
                  ).length /
                    documents.length) *
                  100
                : 0
            }
          />
          <MicroBentoCard
            label="Pending review"
            value={
              documents.filter((d) =>
                ['pending', 'submitted'].includes((d.status || '').toLowerCase())
              ).length
            }
            sublabel="Awaiting verification"
            badge="Review"
            badgeTone="warning"
          />
          <MicroBentoCard
            label="Client uploads"
            value={documents.filter((d) => !d.uploadedById).length}
            sublabel="Uploaded from portal"
            badge="Your team"
            badgeTone="info"
          />
        </div>
      )}

      {error ? (
        <ErrorState title="Couldn't load documents" message={error} onRetry={fetchDocuments} />
      ) : documents.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No documents yet"
          description={
            canUpload
              ? 'Upload your ID proof, registration certificates, or other shared files to get started.'
              : 'Documents shared with your organization will appear here.'
          }
          action={
            canUpload ? (
              <Button type="button" onClick={() => setIsUploadModalOpen(true)}>
                <Upload size={14} className="mr-1.5" aria-hidden="true" />
                Upload Document
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="ent-card overflow-hidden">
          <div className="ent-table-container hidden md:block">
            <table className="ent-table w-full">
              <caption className="sr-only">Documents</caption>
              <thead>
                <tr>
                  <th scope="col" className="text-left">Document Name</th>
                  <th scope="col" className="text-left">Type</th>
                  <th scope="col" className="text-left">Uploaded On</th>
                  <th scope="col" className="text-left">Status</th>
                  <th scope="col" className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {documents.map((doc) => (
                  <tr key={doc.id}>
                    <td>
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-primary-50 border border-primary-100 flex items-center justify-center text-primary-700 shrink-0">
                          <FileText size={15} aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 text-[13px] break-words">
                            {doc.name}
                          </div>
                          {doc.rejectionReason && (
                            <div className="text-[12px] text-rose-600 mt-1 flex items-center gap-1">
                              <AlertCircle size={12} aria-hidden="true" className="shrink-0" />
                              <span>{doc.rejectionReason}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="text-[13px] text-slate-600">{doc.type}</td>
                    <td className="text-[12.5px] text-slate-600 whitespace-nowrap">
                      {formatDate(doc.createdAt)}
                    </td>
                    <td>{renderStatusBadge(doc.status)}</td>
                    <td className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setPreviewDoc(doc)}
                          className="inline-flex items-center justify-center w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900 transition-colors"
                          title="Open preview"
                          aria-label={`Open ${doc.name}`}
                        >
                          <Eye size={15} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownload(doc)}
                          className="inline-flex items-center justify-center w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-primary-700 transition-colors"
                          title="Download document"
                          aria-label={`Download ${doc.name}`}
                        >
                          <Download size={15} aria-hidden="true" />
                        </button>
                        {canDeleteDocument(doc) && (
                          <button
                            type="button"
                            onClick={() => handleDelete(doc)}
                            className="inline-flex items-center justify-center w-8 h-8 rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-600 transition-colors"
                            title="Delete document"
                            aria-label={`Delete ${doc.name}`}
                          >
                            <Trash2 size={15} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <MobileCardList label="Documents">
            {documents.map((doc) => (
              <MobileCard key={doc.id}>
                <MobileCardHeader
                  primary={doc.name}
                  secondary={formatDate(doc.createdAt)}
                  right={renderStatusBadge(doc.status)}
                />
                <MobileCardFields>
                  <MobileCardField label="Type" value={doc.type} />
                  {doc.rejectionReason && (
                    <MobileCardField
                      label="Rejection reason"
                      className="col-span-2"
                      value={
                        <span className="text-rose-600 text-[12px] inline-flex items-center gap-1">
                          <AlertCircle size={12} aria-hidden="true" />
                          {doc.rejectionReason}
                        </span>
                      }
                    />
                  )}
                </MobileCardFields>
                <MobileCardActions>
                  <button
                    type="button"
                    onClick={() => setPreviewDoc(doc)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
                    aria-label={`Open ${doc.name}`}
                  >
                    <Eye size={13} aria-hidden="true" />
                    Open
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownload(doc)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[12px] font-medium text-slate-700 hover:bg-slate-50"
                    aria-label={`Download ${doc.name}`}
                  >
                    <Download size={13} aria-hidden="true" />
                    Download
                  </button>
                  {canDeleteDocument(doc) && (
                    <button
                      type="button"
                      onClick={() => handleDelete(doc)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-1.5 text-[12px] font-medium text-rose-600 hover:bg-rose-50"
                      aria-label={`Delete ${doc.name}`}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                      Delete
                    </button>
                  )}
                </MobileCardActions>
              </MobileCard>
            ))}
          </MobileCardList>
        </div>
      )}

      {/* Upload Modal */}
      <Dialog
        isOpen={isUploadModalOpen && canUpload}
        onClose={() => setIsUploadModalOpen(false)}
        title="Upload Document"
        maxWidth="md"
      >
        <form onSubmit={handleUpload} className="space-y-4">
          <div className="ent-form-group">
            <label htmlFor="portal-doc-name" className="ent-label">
              Document name
            </label>
            <input
              id="portal-doc-name"
              type="text"
              value={uploadForm.name}
              onChange={(e) => setUploadForm((prev) => ({ ...prev, name: e.target.value }))}
              placeholder="e.g. GST Certificate, ID Proof"
              className="ent-input"
              required
            />
          </div>

          <div className="ent-form-group">
            <label className="ent-label">
              Document type
            </label>
            <CustomSelect
              searchable={false}
              ariaLabel="Document type"
              value={uploadForm.type}
              onChange={(val) => setUploadForm((prev) => ({ ...prev, type: val }))}
              options={[
                { label: 'Onboarding', value: 'Onboarding' },
                { label: 'Legal', value: 'Legal' },
                { label: 'Identification', value: 'Identification' },
                { label: 'Other', value: 'Other' },
              ]}
            />
          </div>

          <div className="ent-form-group">
            <label htmlFor="file-upload" className="ent-label">
              File
            </label>
            <label
              htmlFor="file-upload"
              className="mt-1 flex flex-col items-center justify-center px-4 py-6 border-2 border-slate-900/[0.14] border-dashed rounded-xl bg-white/50 hover:bg-white transition-colors cursor-pointer text-center focus-within:ring-2 focus-within:ring-slate-900/20"
            >
              <input
                id="file-upload"
                name="file-upload"
                type="file"
                className="sr-only"
                onChange={handleFileChange}
              />
              <Upload className="h-7 w-7 text-slate-400 mb-2" aria-hidden="true" />
              <span className="text-[13px] font-medium text-[#0f172a]">
                Choose a file to upload
              </span>
              <span className="text-[12px] text-slate-500 mt-1">PDF, PNG, JPG up to 10 MB</span>
              {uploadForm.file && (
                <span className="text-[12px] font-medium text-[#15803d] mt-2 bg-[#e6f7ee] border border-emerald-200/80 py-1 px-2.5 rounded-[6px] break-all max-w-full">
                  Selected: {uploadForm.file.name}
                </span>
              )}
            </label>
          </div>

          <div className="pt-2 flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsUploadModalOpen(false)}
              disabled={uploading}
            >
              Cancel
            </Button>
            <Button type="submit" isLoading={uploading} disabled={uploading}>
              {uploading ? 'Uploading...' : 'Upload Document'}
            </Button>
          </div>
        </form>
      </Dialog>

      <PortalDocumentPreviewDialog
        doc={previewDoc}
        isOpen={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
      />
    </div>
  );
}
