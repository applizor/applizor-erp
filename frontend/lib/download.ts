/**
 * Shared blob-download helpers (D9 import/export).
 *
 * One download path for exports and import templates: the request always goes
 * through the authenticated axios client (`lib/api.ts`, Bearer from
 * localStorage) and the resulting Blob is saved here using the filename from
 * `Content-Disposition`. Never build a URL with a token in it (`?token=`) for a
 * download: tokens leak through logs and the Referer header.
 *
 * No React in this file on purpose, so API wrappers and plain helpers can use it.
 */
import type { AxiosResponse } from 'axios';

/** Trigger a browser download for a Blob using a temporary object URL. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

/**
 * Parse a `Content-Disposition` header into a filename.
 * Handles `filename="..."`, `filename=...` and the RFC 5987 `filename*=UTF-8''...` form.
 */
export function filenameFromDisposition(header: string | undefined, fallback: string): string {
  if (!header) return fallback;
  const match = header.match(/filename\*?=(?:UTF-8''|")?([^";]+)"?/i);
  const raw = match?.[1]?.trim();
  if (!raw) return fallback;
  try {
    return decodeURIComponent(raw);
  } catch {
    // Literal '%' in the filename: keep it as the server sent it.
    return raw;
  }
}

/** Save an axios blob response using the server filename, falling back when absent. */
export function saveBlobResponse(response: AxiosResponse<Blob>, fallbackFilename: string): void {
  const header = response.headers?.['content-disposition'];
  const filename = filenameFromDisposition(
    typeof header === 'string' ? header : undefined,
    fallbackFilename
  );
  downloadBlob(response.data, filename);
}

/** Remove a leading UTF-8 BOM (importers must strip it before parsing the header row). */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

const UTF8_SAMPLE_BYTES = 64 * 1024;

/**
 * Reject files that are not UTF-8 text. A NUL byte in the first chunk means
 * UTF-16 or binary content, which the CSV importers would mis-parse.
 */
export async function assertUtf8Csv(file: File): Promise<void> {
  const sample = await file.slice(0, UTF8_SAMPLE_BYTES).arrayBuffer();
  const bytes = new Uint8Array(sample);
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) {
      throw new Error('File must be UTF-8 CSV');
    }
  }
}
