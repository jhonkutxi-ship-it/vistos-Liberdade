/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

const SAFE_DATA_MIME_PREFIXES = [
  'data:image/png;',
  'data:image/jpeg;',
  'data:image/jpg;',
  'data:image/webp;',
  'data:image/gif;',
  'data:application/pdf;',
];

/**
 * Validates external http/https URLs to prevent javascript:, vbscript:, data:, or file: execution.
 */
export function getSafeExternalUrl(rawUrl: string | undefined | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed, window.location.origin);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Validates URLs for media/document preview & downloads.
 * Allows https:, http:, blob:, and strictly allowlisted safe data: MIME types (no SVG/HTML scripts).
 */
export function getSafeMediaOrDocUrl(rawUrl: string | undefined | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:')) {
    const isAllowedMime = SAFE_DATA_MIME_PREFIXES.some((prefix) => lower.startsWith(prefix));
    return isAllowedMime ? trimmed : null;
  }

  if (lower.startsWith('blob:')) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'blob:' ? trimmed : null;
    } catch {
      return null;
    }
  }

  return getSafeExternalUrl(trimmed);
}

export function openSafeExternalUrl(rawUrl: string | undefined | null): boolean {
  const safeUrl = getSafeExternalUrl(rawUrl);
  if (!safeUrl) return false;
  const link = document.createElement('a');
  link.href = safeUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return true;
}
