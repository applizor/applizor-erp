'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Server, ShieldCheck, Database, Key, CheckCircle, AlertTriangle } from 'lucide-react';

export default function StorageSettingsPage() {
  const [formData, setFormData] = useState({
    provider: 's3',
    awsAccessKeyId: '',
    awsSecretAccessKey: '',
    awsRegion: 'ap-south-1',
    awsBucketName: '',
    awsEndpoint: '',
    driveId: '',
    folder: '',
  });

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ status: 'success' | 'failed' | null; message: string }>({
    status: null,
    message: '',
  });

  const toast = useToast();

  const loadConfig = async () => {
    try {
      setLoading(true);
      const res = await api.get('/settings/storage');
      if (res.data) {
        setFormData({
          provider: res.data.provider || 's3',
          awsAccessKeyId: res.data.awsAccessKeyId || '',
          awsSecretAccessKey: res.data.awsSecretAccessKey || '',
          awsRegion: res.data.awsRegion || 'ap-south-1',
          awsBucketName: res.data.awsBucketName || '',
          awsEndpoint: res.data.awsEndpoint || '',
          driveId: res.data.driveId || '',
          folder: res.data.folder || '',
        });
      }
    } catch (error) {
      toast.error('Failed to load storage configurations');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadConfig();
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      await api.post('/settings/storage', formData);
      toast.success('Storage settings saved successfully');
      loadConfig();
    } catch (error) {
      toast.error('Failed to save storage settings');
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    const providerLabel = formData.provider === 'microsoft' ? 'Microsoft 365' : 'S3';
    try {
      setTesting(true);
      setTestResult({ status: null, message: '' });
      const res = await api.post('/settings/storage/test', formData);
      setTestResult({
        status: 'success',
        message: res.data.message || `${providerLabel} connection established successfully!`,
      });
      toast.success(res.data.message || `${providerLabel} connection verified!`);
    } catch (error: any) {
      const errMsg = error.response?.data?.details || error.response?.data?.error || 'Connection validation failed';
      setTestResult({
        status: 'failed',
        message: errMsg,
      });
      toast.error(`${providerLabel} connection test failed`);
    } finally {
      setTesting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-[360px]">
        <LoadingSpinner />
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-12 animate-fade-in">
      <PageHeader
        title="Cloud storage"
        subtitle="Configure tenant storage for employee documents, contracts, and logos via AWS S3 or Microsoft 365"
        icon={Database}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Form panel */}
        <form onSubmit={handleSave} className="lg:col-span-2 space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>Storage connection parameters</CardTitle>
              <CardDescription>Choose AWS S3 (or S3-compatible) or Microsoft 365 OneDrive / SharePoint</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="ent-form-group">
                <CustomSelect
                  label="Storage provider"
                  searchable={false}
                  ariaLabel="Storage provider"
                  value={formData.provider}
                  onChange={(val) => setFormData((prev) => ({ ...prev, provider: val }))}
                  options={[
                    { label: 'AWS S3 (or S3-compatible)', value: 's3' },
                    { label: 'Microsoft 365 (OneDrive / SharePoint)', value: 'microsoft' },
                  ]}
                />
                <p id="storage-provider-help" className="text-[11.5px] text-[#64748b]">
                  {formData.provider === 'microsoft'
                    ? 'Files are stored in the connected Microsoft 365 drive.'
                    : 'Files are stored in your private S3 bucket.'}
                </p>
              </div>

              {formData.provider === 'microsoft' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="ent-form-group">
                    <label htmlFor="storage-drive-id" className="ent-label">
                      Drive ID (optional)
                    </label>
                    <input
                      id="storage-drive-id"
                      type="text"
                      name="driveId"
                      value={formData.driveId}
                      onChange={handleChange}
                      className="ent-input font-mono"
                      placeholder="b!abc123..."
                      aria-describedby="storage-drive-id-help"
                    />
                    <p id="storage-drive-id-help" className="text-[11.5px] text-[#64748b]">
                      Leave blank to use the default OneDrive (/me/drive).
                    </p>
                  </div>

                  <div className="ent-form-group">
                    <label htmlFor="storage-folder" className="ent-label">
                      Folder (optional)
                    </label>
                    <input
                      id="storage-folder"
                      type="text"
                      name="folder"
                      value={formData.folder}
                      onChange={handleChange}
                      className="ent-input"
                      placeholder="Applizor ERP"
                      aria-describedby="storage-folder-help"
                    />
                    <p id="storage-folder-help" className="text-[11.5px] text-[#64748b]">
                      Folder path inside the drive where files are stored.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="ent-form-group">
                    <label htmlFor="storage-access-key" className="ent-label">AWS Access Key ID</label>
                    <input
                      id="storage-access-key"
                      type="text"
                      name="awsAccessKeyId"
                      value={formData.awsAccessKeyId}
                      onChange={handleChange}
                      className="ent-input font-mono"
                      placeholder="Enter AWS Access Key ID"
                      required
                    />
                  </div>

                  <div className="ent-form-group">
                    <label htmlFor="storage-secret-key" className="ent-label">AWS Secret Access Key</label>
                    <input
                      id="storage-secret-key"
                      type="password"
                      name="awsSecretAccessKey"
                      value={formData.awsSecretAccessKey}
                      onChange={handleChange}
                      className="ent-input font-mono"
                      placeholder={formData.awsSecretAccessKey ? '************' : 'Enter AWS Secret Access Key'}
                      required
                    />
                  </div>

                  <div className="ent-form-group">
                    <label htmlFor="storage-bucket" className="ent-label">AWS S3 bucket name</label>
                    <input
                      id="storage-bucket"
                      type="text"
                      name="awsBucketName"
                      value={formData.awsBucketName}
                      onChange={handleChange}
                      className="ent-input font-mono"
                      placeholder="my-company-storage-bucket"
                      required
                    />
                  </div>

                  <div className="ent-form-group">
                    <label htmlFor="storage-region" className="ent-label">AWS region</label>
                    <input
                      id="storage-region"
                      type="text"
                      name="awsRegion"
                      value={formData.awsRegion}
                      onChange={handleChange}
                      className="ent-input font-mono"
                      placeholder="ap-south-1"
                      required
                    />
                  </div>

                  <div className="ent-form-group md:col-span-2">
                    <label htmlFor="storage-endpoint" className="ent-label">
                      Custom endpoint (optional)
                    </label>
                    <input
                      id="storage-endpoint"
                      type="text"
                      name="awsEndpoint"
                      value={formData.awsEndpoint}
                      onChange={handleChange}
                      className="ent-input font-mono"
                      placeholder="https://s3.ap-south-1.amazonaws.com"
                    />
                    <p className="text-[11.5px] text-[#64748b]">
                      Required for S3-compatible providers such as MinIO, DigitalOcean Spaces, or Cloudflare R2.
                    </p>
                  </div>
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex flex-wrap justify-between items-center gap-3 pt-4 border-t border-slate-900/[0.06]">
                <button
                  type="button"
                  onClick={handleTestConnection}
                  disabled={testing || saving}
                  className="btn-secondary gap-1.5 whitespace-nowrap"
                >
                  {testing ? <LoadingSpinner size="sm" /> : <Server size={14} aria-hidden="true" />}
                  {testing ? 'Testing…' : 'Test connection'}
                </button>

                <button
                  type="submit"
                  disabled={saving || testing}
                  className="btn-primary whitespace-nowrap"
                >
                  {saving ? 'Saving…' : 'Save configuration'}
                </button>
              </div>
            </CardContent>
          </Card>
        </form>

        {/* Info & test result side panel */}
        <div className="space-y-5">
          {testResult.status !== null && (
            <div className="ent-card p-5 space-y-3">
              <div className="flex items-center gap-2.5">
                <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  testResult.status === 'success'
                    ? 'bg-[#e6f7ee] text-[#15803d]'
                    : 'bg-[#fdecec] text-[#be123c]'
                }`}>
                  {testResult.status === 'success'
                    ? <CheckCircle size={15} aria-hidden="true" />
                    : <AlertTriangle size={15} aria-hidden="true" />}
                </span>
                <h3 className="text-[13.5px] font-semibold text-[#0f172a]">
                  {testResult.status === 'success' ? 'Connection verified' : 'Connection failed'}
                </h3>
              </div>
              <p className="text-[12px] text-[#334155] leading-relaxed font-mono bg-white/75 p-3 rounded-xl border border-slate-900/[0.08] break-words">
                {testResult.message}
              </p>
            </div>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Storage security advisory</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-[12.5px] leading-relaxed text-[#475569]">
              <div className="flex gap-3 items-start">
                <span className="w-8 h-8 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0 mt-0.5">
                  <ShieldCheck size={15} aria-hidden="true" />
                </span>
                <div>
                  <h4 className="font-semibold text-[#0f172a] mb-0.5">Private bucket lock</h4>
                  <p>Keep your S3 bucket blocked from public access. The ERP automatically generates temporary pre-signed URLs for rendering files securely.</p>
                </div>
              </div>
              <div className="flex gap-3 items-start">
                <span className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0 mt-0.5">
                  <Key size={15} aria-hidden="true" />
                </span>
                <div>
                  <h4 className="font-semibold text-[#0f172a] mb-0.5">Least-privilege IAM policy</h4>
                  <p>Create an IAM user restricted to this bucket with <code className="font-mono text-[11px]">s3:PutObject</code>, <code className="font-mono text-[11px]">s3:GetObject</code>, and <code className="font-mono text-[11px]">s3:DeleteObject</code> permissions.</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
