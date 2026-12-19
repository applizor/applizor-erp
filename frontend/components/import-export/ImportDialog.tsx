'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent, ReactNode } from 'react';
import type { AxiosResponse } from 'axios';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { assertUtf8Csv, saveBlobResponse } from '@/lib/download';

export interface ImportFailure {
  row: number | string;
  error: string;
}

/** The one frontend import-result shape; `normalize` adapts each module's response. */
export interface ImportOutcome {
  totalRows?: number;
  successCount: number;
  failureCount: number;
  failures: ImportFailure[];
  warnings?: Array<{ row?: number | string; error: string }>;
}

export interface ImportTemplate {
  label: string;
  filename: string;
  /** Authenticated blob request (must go through the axios client, never a token URL). */
  request: () => Promise<AxiosResponse<Blob>>;
}

export interface ImportDialogProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  template?: ImportTemplate;
  /** Comma-separated extensions/mime types, e.g. ".csv,text/csv". */
  accept?: string;
  maxSizeMb?: number;
  upload: (file: File) => Promise<ImportOutcome | AxiosResponse<ImportOutcome>>;
  normalize?: (raw: any) => ImportOutcome;
  /** Called after an upload completes (including partial failures); inspect the outcome to refresh. */
  onSuccess?: (outcome: ImportOutcome) => void;
  resultNote?: ReactNode;
}

type Phase = 'idle' | 'uploading' | 'done' | 'error';

function isAxiosResponse(value: unknown): value is AxiosResponse<ImportOutcome> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'data' in value &&
    'status' in value &&
    'headers' in value
  );
}

function toOutcome(raw: any): ImportOutcome {
  const failures: ImportFailure[] = Array.isArray(raw?.failures) ? raw.failures : [];
  return {
    totalRows: typeof raw?.totalRows === 'number' ? raw.totalRows : undefined,
    successCount: Number(raw?.successCount) || 0,
    failureCount: typeof raw?.failureCount === 'number' ? raw.failureCount : failures.length,
    failures,
    warnings: Array.isArray(raw?.warnings) ? raw.warnings : undefined,
  };
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function CountCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: 'success' | 'danger' | 'neutral';
}) {
  const toneClasses = {
    success: 'border-emerald-100 bg-emerald-50 text-emerald-800',
    danger: 'border-rose-100 bg-rose-50 text-rose-800',
    neutral: 'border-slate-200 bg-slate-50 text-slate-700',
  } as const;
  return (
    <div className={`rounded-md border p-3 ${toneClasses[tone]}`}>
      <p className="text-lg font-black leading-none tabular-nums">{value}</p>
      <p className="mt-1 text-[9px] font-black uppercase tracking-widest opacity-80">{label}</p>
    </div>
  );
}

/**
 * Shared CSV import dialog: template download, client-side file checks,
 * upload, result summary with row-level errors. Never auto-closes after an
 * upload; successful rows are committed even when others fail.
 */
export function ImportDialog({
  isOpen,
  onClose,
  title,
  description,
  template,
  accept = '.csv,text/csv',
  maxSizeMb = 10,
  upload,
  normalize,
  onSuccess,
  resultNote,
}: ImportDialogProps) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [file, setFile] = useState<File | null>(null);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [inlineError, setInlineError] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [templatePending, setTemplatePending] = useState(false);
  const inputId = useId();
  const helpId = useId();
  const errorId = useId();
  // State updates are async: a ref is the real guard against a double submit.
  const uploadInFlight = useRef(false);

  // Reset on every open/close toggle so a reopened dialog never shows stale results.
  useEffect(() => {
    setPhase('idle');
    setFile(null);
    setOutcome(null);
    setErrorMessage('');
    setInlineError('');
    setDragActive(false);
    setTemplatePending(false);
  }, [isOpen]);

  const isAcceptedFile = (candidate: File): boolean => {
    const tokens = accept
      .split(',')
      .map((token) => token.trim().toLowerCase())
      .filter(Boolean);
    if (tokens.length === 0) return true;
    const name = candidate.name.toLowerCase();
    const mime = (candidate.type || '').toLowerCase();
    return tokens.some((token) => {
      if (token.startsWith('.')) return name.endsWith(token);
      if (token.endsWith('/*')) return mime.startsWith(token.slice(0, -1));
      return mime === token;
    });
  };

  const pickFile = async (candidate: File | undefined | null) => {
    if (!candidate || phase === 'uploading') return;
    setInlineError('');
    setErrorMessage('');
    setPhase('idle');
    if (!isAcceptedFile(candidate)) {
      setFile(null);
      setInlineError(`Unsupported file type. Accepted: ${accept}.`);
      return;
    }
    if (candidate.size > maxSizeMb * 1024 * 1024) {
      setFile(null);
      setInlineError(`File is larger than ${maxSizeMb} MB.`);
      return;
    }
    try {
      await assertUtf8Csv(candidate);
    } catch (error) {
      setFile(null);
      setInlineError(error instanceof Error ? error.message : 'File must be UTF-8 CSV');
      return;
    }
    setFile(candidate);
    setPhase('idle');
    setErrorMessage('');
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const candidate = event.target.files?.[0];
    void pickFile(candidate);
    // Allow re-picking the same file after a failed attempt.
    event.target.value = '';
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (phase !== 'uploading') setDragActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (phase === 'uploading') return;
    const dropped = event.dataTransfer.files?.[0];
    if (dropped) void pickFile(dropped);
  };

  const handleTemplateDownload = async () => {
    if (!template || templatePending || phase === 'uploading') return;
    setTemplatePending(true);
    setInlineError('');
    try {
      const response = await template.request();
      saveBlobResponse(response, template.filename);
    } catch (error) {
      console.error('Template download failed:', error);
      setInlineError('Template download failed. Try again.');
    } finally {
      setTemplatePending(false);
    }
  };

  const startUpload = async () => {
    if (!file || uploadInFlight.current) return;
    uploadInFlight.current = true;
    setPhase('uploading');
    setErrorMessage('');
    try {
      const result = await upload(file);
      const raw: any = isAxiosResponse(result) ? result.data : result;
      const nextOutcome = normalize ? normalize(raw) : toOutcome(raw);
      setOutcome(nextOutcome);
      setPhase('done');
      onSuccess?.(nextOutcome);
    } catch (error: any) {
      setErrorMessage(
        error?.response?.data?.error ||
          error?.response?.data?.message ||
          error?.message ||
          'Upload failed. Try again.'
      );
      setPhase('error');
    } finally {
      uploadInFlight.current = false;
    }
  };

  const resetToIdle = () => {
    setPhase('idle');
    setFile(null);
    setOutcome(null);
    setErrorMessage('');
    setInlineError('');
    setDragActive(false);
  };

  // Keep the selected file so it can be re-uploaded or replaced.
  const retry = () => {
    setPhase('idle');
    setErrorMessage('');
  };

  // The request must finish: block closing (X, Escape, overlay) while uploading.
  const handleClose = () => {
    if (phase === 'uploading') return;
    onClose();
  };

  const uploading = phase === 'uploading';

  return (
    <Dialog isOpen={isOpen} onClose={handleClose} title={title} maxWidth="xl">
      <div className="space-y-4">
        {description && (
          <div className="text-xs font-medium text-slate-500">{description}</div>
        )}

        {template && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
              Start from the template
            </p>
            <button
              type="button"
              onClick={handleTemplateDownload}
              disabled={uploading || templatePending}
              className="ent-button-secondary inline-flex items-center gap-1.5"
            >
              {templatePending ? (
                <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <Download size={14} aria-hidden="true" />
              )}
              {template.label}
            </button>
          </div>
        )}

        {phase !== 'done' && (
          <div
            onDragEnter={handleDragOver}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            aria-busy={uploading || undefined}
            className={`rounded-md border-2 border-dashed px-4 py-6 text-center transition-colors ${
              dragActive ? 'border-primary-400 bg-primary-50/40' : 'border-slate-200 bg-slate-50/50'
            }`}
          >
            <FileSpreadsheet size={20} className="mx-auto text-slate-400" aria-hidden="true" />
            <p className="mt-2 text-[10px] font-black uppercase tracking-widest text-slate-500">
              Drag and drop a CSV here, or
            </p>
            <input
              id={inputId}
              type="file"
              accept={accept}
              onChange={handleInputChange}
              disabled={uploading}
              aria-describedby={inlineError ? `${helpId} ${errorId}` : helpId}
              aria-invalid={inlineError ? true : undefined}
              className="peer sr-only"
            />
            <label
              htmlFor={inputId}
              className="mt-2 inline-flex cursor-pointer items-center rounded-md border border-slate-200 bg-white px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-slate-700 shadow-sm transition hover:bg-slate-50 peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 peer-focus-visible:ring-offset-1 peer-disabled:pointer-events-none peer-disabled:opacity-50"
            >
              Browse file
            </label>
            <p id={helpId} className="mt-2 text-[10px] font-medium text-slate-400">
              CSV only · up to {maxSizeMb} MB
            </p>

            {uploading ? (
              <div className="mt-3 inline-flex min-w-0 max-w-full items-center gap-2 text-[10px] font-black uppercase tracking-widest text-primary-700">
                <Loader2 size={14} className="shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                <span className="min-w-0 truncate" title={file?.name}>
                  Uploading {file?.name}…
                </span>
              </div>
            ) : (
              file && (
                <div className="mt-3 flex min-w-0 flex-wrap items-center justify-center gap-2">
                  <span className="min-w-0 max-w-full truncate text-[10px] font-bold text-slate-700" title={file.name}>
                    {file.name}
                  </span>
                  <span className="shrink-0 text-[9px] font-medium text-slate-400">
                    ({formatFileSize(file.size)})
                  </span>
                  <button
                    type="button"
                    onClick={() => setFile(null)}
                    className="shrink-0 text-[9px] font-black uppercase tracking-widest text-rose-600 hover:text-rose-700"
                  >
                    Remove
                  </button>
                </div>
              )
            )}
          </div>
        )}

        {inlineError && (
          <div
            id={errorId}
            role="alert"
            className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700"
          >
            <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{inlineError}</span>
          </div>
        )}

        {phase === 'error' && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700"
          >
            <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{errorMessage}</span>
          </div>
        )}

        {phase === 'done' && outcome && (
          <div className="space-y-3">
            <div role="status" className="space-y-3">
              <div className="flex items-center gap-2 text-emerald-700">
                <CheckCircle2 size={16} aria-hidden="true" />
                <p className="text-xs font-black uppercase tracking-widest">Upload processed</p>
              </div>

              <div
                className={`grid grid-cols-1 gap-3 ${
                  outcome.totalRows !== undefined ? 'md:grid-cols-3' : 'md:grid-cols-2'
                }`}
              >
                {outcome.totalRows !== undefined && (
                  <CountCard label="Total rows" value={outcome.totalRows} tone="neutral" />
                )}
                <CountCard label="Imported" value={outcome.successCount} tone="success" />
                <CountCard
                  label="Failed / skipped"
                  value={outcome.failureCount}
                  tone={outcome.failureCount > 0 ? 'danger' : 'neutral'}
                />
              </div>

              {outcome.failureCount > 0 && (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
                  Imported rows are kept. Fix the failed rows and upload again.
                </p>
              )}
            </div>

            {outcome.failures.length > 0 && (
              <div className="overflow-hidden rounded-md border border-rose-100">
                <div className="border-b border-rose-100 bg-rose-50/60 px-3 py-2">
                  <p className="text-[9px] font-black uppercase tracking-widest text-rose-700">
                    Row errors
                  </p>
                </div>
                <ul className="max-h-48 divide-y divide-rose-50 overflow-y-auto px-3 py-2 font-mono text-[10px] text-rose-700">
                  {outcome.failures.map((failure, index) => (
                    <li key={`${failure.row}-${index}`} className="flex min-w-0 items-start gap-2 py-1.5">
                      <span className="shrink-0 font-bold text-rose-900">Row {failure.row}:</span>
                      <span className="min-w-0 break-words">{failure.error}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {outcome.warnings && outcome.warnings.length > 0 && (
              <div className="overflow-hidden rounded-md border border-amber-100">
                <div className="border-b border-amber-100 bg-amber-50/60 px-3 py-2">
                  <p className="text-[9px] font-black uppercase tracking-widest text-amber-700">
                    Warnings
                  </p>
                </div>
                <ul className="max-h-40 divide-y divide-amber-50 overflow-y-auto px-3 py-2 font-mono text-[10px] text-amber-800">
                  {outcome.warnings.map((warning, index) => (
                    <li key={index} className="flex min-w-0 items-start gap-2 py-1.5">
                      {warning.row !== undefined && (
                        <span className="shrink-0 font-bold">Row {warning.row}:</span>
                      )}
                      <span className="min-w-0 break-words">{warning.error}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {resultNote && (
              <div className="text-[10px] font-medium leading-relaxed text-slate-400">{resultNote}</div>
            )}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
          {phase === 'done' ? (
            <>
              <button
                type="button"
                onClick={resetToIdle}
                className="ent-button-secondary inline-flex items-center gap-1.5"
              >
                <RefreshCw size={14} aria-hidden="true" />
                Upload another
              </button>
              <button type="button" onClick={onClose} className="ent-button-primary">
                Done
              </button>
            </>
          ) : phase === 'error' ? (
            <>
              <button type="button" onClick={onClose} className="ent-button-secondary">
                Cancel
              </button>
              <button
                type="button"
                onClick={retry}
                className="ent-button-primary inline-flex items-center gap-1.5"
              >
                <RefreshCw size={14} aria-hidden="true" />
                Retry
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleClose}
                disabled={uploading}
                className="ent-button-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={startUpload}
                disabled={!file || uploading}
                className="ent-button-primary inline-flex items-center gap-1.5"
              >
                {uploading ? (
                  <>
                    <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    Uploading…
                  </>
                ) : (
                  <>
                    <Upload size={14} aria-hidden="true" />
                    Upload
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}
