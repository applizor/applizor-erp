'use client';

import { useEffect, useState } from 'react';
import {
  FileCode,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Presentation,
} from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import type { CreatableFileType } from '@/lib/api/microsoft-workspace';

export interface CreateFilePayload {
  name: string;
  fileType: CreatableFileType;
  content: string;
  category?: string;
  openAfterCreate: boolean;
}

interface CreateMicrosoftFileDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (payload: CreateFilePayload) => Promise<void>;
  title?: string;
  subtitle?: string;
  categories?: string[];
  supportsOpenInM365?: boolean;
}

const FILE_FORMAT_OPTIONS: Array<{
  type: CreatableFileType;
  label: string;
  ext: string;
  hint: string;
  icon: typeof FileText;
  badgeClass: string;
}> = [
  {
    type: 'docx',
    label: 'Word Doc',
    ext: '.docx',
    hint: 'Editable Word document',
    icon: FileText,
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  {
    type: 'xlsx',
    label: 'Excel Sheet',
    ext: '.xlsx',
    hint: 'Spreadsheet workbook',
    icon: FileSpreadsheet,
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  {
    type: 'pptx',
    label: 'PowerPoint',
    ext: '.pptx',
    hint: '16:9 presentation deck',
    icon: Presentation,
    badgeClass: 'bg-orange-50 text-orange-700 border-orange-200',
  },
  {
    type: 'md',
    label: 'Markdown',
    ext: '.md',
    hint: 'Structured notes / README',
    icon: FileCode,
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  {
    type: 'txt',
    label: 'Text File',
    ext: '.txt',
    hint: 'Plain UTF-8 note',
    icon: FileText,
    badgeClass: 'bg-slate-50 text-slate-700 border-slate-200',
  },
  {
    type: 'csv',
    label: 'CSV Table',
    ext: '.csv',
    hint: 'Comma-separated rows',
    icon: FileSpreadsheet,
    badgeClass: 'bg-teal-50 text-teal-700 border-teal-200',
  },
  {
    type: 'json',
    label: 'JSON',
    ext: '.json',
    hint: 'Structured JSON data',
    icon: FileCode,
    badgeClass: 'bg-violet-50 text-violet-700 border-violet-200',
  },
  {
    type: 'html',
    label: 'HTML',
    ext: '.html',
    hint: 'Web page snippet',
    icon: FileCode,
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
  },
];

export function CreateMicrosoftFileDialog({
  isOpen,
  onClose,
  onSubmit,
  title = 'Create New File',
  subtitle = 'Create a document directly without uploading from your computer.',
  categories,
  supportsOpenInM365 = true,
}: CreateMicrosoftFileDialogProps) {
  const [fileType, setFileType] = useState<CreatableFileType>('docx');
  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [category, setCategory] = useState(categories?.[0] || 'General');
  const [openAfterCreate, setOpenAfterCreate] = useState(supportsOpenInM365);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setError('');
      setName('');
      setContent('');
      setFileType('docx');
      setCategory(categories?.[0] || 'General');
      setOpenAfterCreate(supportsOpenInM365);
    }
  }, [isOpen, categories, supportsOpenInM365]);

  const resolvedPreviewName = (() => {
    const stem = (name || 'Untitled').trim().replace(/[\\/:*?"<>|]+/g, '-');
    const suffix = `.${fileType}`;
    return stem.toLowerCase().endsWith(suffix) ? stem : `${stem}${suffix}`;
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('File name is required.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await onSubmit({
        name: name.trim(),
        fileType,
        content,
        ...(categories ? { category } : {}),
        openAfterCreate,
      });
      onClose();
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || 'Failed to create file');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={() => !submitting && onClose()}
      title={title}
      subtitle={subtitle}
      maxWidth="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <p className="ent-label mb-1">File Format</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {FILE_FORMAT_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const selected = fileType === opt.type;
              return (
                <button
                  key={opt.type}
                  type="button"
                  onClick={() => setFileType(opt.type)}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition-all ${
                    selected
                      ? 'border-primary-500 bg-primary-50/70 ring-2 ring-primary-500/20'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-center justify-between w-full gap-1">
                    <span className={`inline-flex items-center justify-center w-6 h-6 rounded-lg border ${opt.badgeClass}`}>
                      <Icon size={13} aria-hidden="true" />
                    </span>
                    <span className="font-mono text-[10.5px] font-semibold text-slate-500">
                      {opt.ext}
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-slate-900 leading-tight mt-0.5">
                    {opt.label}
                  </span>
                  <span className="text-[10.5px] text-slate-500 leading-tight line-clamp-1">
                    {opt.hint}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className={`grid grid-cols-1 ${categories ? 'sm:grid-cols-3' : ''} gap-3`}>
          <div className={`ent-form-group ${categories ? 'sm:col-span-2' : ''}`}>
            <label htmlFor="create-ms-file-name" className="ent-label">
              File Name
            </label>
            <input
              id="create-ms-file-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={
                fileType === 'docx'
                  ? 'e.g. Project Scope'
                  : fileType === 'xlsx'
                    ? 'e.g. Test Cases Sheet'
                    : fileType === 'pptx'
                      ? 'e.g. Sprint Demo Deck'
                      : 'e.g. Release Notes'
              }
              className="ent-input w-full"
              required
              autoFocus
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Will be saved as <span className="font-mono font-medium text-slate-700">{resolvedPreviewName}</span>
            </p>
          </div>

          {categories && (
            <div className="ent-form-group">
              <label className="ent-label">Category</label>
              <CustomSelect
                searchable={false}
                ariaLabel="File category"
                value={category}
                onChange={setCategory}
                options={categories.map((c) => ({ label: c, value: c }))}
              />
            </div>
          )}
        </div>

        <div className="ent-form-group">
          <label htmlFor="create-ms-file-content" className="ent-label">
            Initial Content <span className="text-slate-400 font-normal">(optional)</span>
          </label>
          <textarea
            id="create-ms-file-content"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={fileType === 'docx' || fileType === 'xlsx' || fileType === 'pptx' ? 3 : 5}
            placeholder={
              fileType === 'xlsx' || fileType === 'csv'
                ? 'Name,Status,Owner\nTask 1,Ready,Arun'
                : fileType === 'json'
                  ? '{\n  "version": "1.0"\n}'
                  : fileType === 'pptx'
                    ? 'Subtitle or key bullet points for slide 1...'
                    : 'Write initial text or leave empty to start blank...'
            }
            className="ent-input w-full py-2 min-h-[82px] font-mono text-xs"
          />
        </div>

        {supportsOpenInM365 && (
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={openAfterCreate}
              onChange={(e) => setOpenAfterCreate(e.target.checked)}
              className="rounded border-slate-300 text-primary-600 focus:ring-primary-500"
            />
            Open in Microsoft 365 Web immediately after creating
          </label>
        )}

        {error && (
          <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700">
            {error}
          </p>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-100">
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" isLoading={submitting} disabled={submitting || !name.trim()}>
            <FilePlus2 size={14} className="mr-1.5" aria-hidden="true" />
            {submitting ? 'Creating...' : 'Create File'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
