'use client';

import { useRef, useState } from 'react';
import type { AxiosResponse } from 'axios';
import { Download, Loader2 } from 'lucide-react';
import { saveBlobResponse } from '@/lib/download';
import { useToast } from '@/hooks/useToast';

export interface ExportButtonProps {
  /** Visible label at >= md and the button's accessible name. */
  label?: string;
  /** Fallback filename when the response carries no Content-Disposition. */
  filename: string;
  /** Authenticated blob request (must go through the axios client). */
  request: () => Promise<AxiosResponse<Blob>>;
  disabled?: boolean;
  title?: string;
  onExported?: () => void;
  className?: string;
}

/**
 * Shared CSV export button: owns its pending state, saves the blob with the
 * server filename and toasts the result. Permission gating belongs to the
 * caller: render nothing when the user may not export.
 */
export function ExportButton({
  label = 'Export CSV',
  filename,
  request,
  disabled = false,
  title,
  onExported,
  className = '',
}: ExportButtonProps) {
  const toast = useToast();
  const [pending, setPending] = useState(false);
  // State updates are async: a ref is the real guard against a double click.
  const inFlight = useRef(false);

  const handleExport = async () => {
    if (inFlight.current || disabled) return;
    inFlight.current = true;
    setPending(true);
    try {
      const response = await request();
      saveBlobResponse(response, filename);
      toast.success('Export downloaded');
      // D9-9: the server sets this header when the export row cap was hit.
      const truncated = response.headers?.['x-export-truncated'];
      if (truncated === 'true' || truncated === true) {
        toast.info('Export was truncated at the row cap. Narrow your filters for the complete data.');
      }
      onExported?.();
    } catch (error) {
      console.error('Export failed:', error);
      toast.error('Export failed');
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  const displayLabel = pending ? 'Exporting…' : label;

  return (
    <button
      type="button"
      onClick={handleExport}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      aria-label={displayLabel}
      title={title}
      className={`ent-button-secondary inline-flex items-center gap-1.5 ${className}`}
    >
      {pending ? (
        <Loader2 size={14} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
      ) : (
        <Download size={14} aria-hidden="true" />
      )}
      <span className="hidden md:inline">{displayLabel}</span>
    </button>
  );
}
