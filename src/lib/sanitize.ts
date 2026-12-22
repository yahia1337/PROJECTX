// Frontend input sanitization & safe URL helpers to defend against XSS and unsafe links.

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\uFEFF]/g;
const HTML_TAG_RE = /<[^>]*>/g;

const COMMON_WEAK_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'letmein1',
  'welcome1',
  'admin123',
  'abc12345',
  'iloveyou1',
  'passw0rd',
  'fluentra1',
]);

/**
 * Strips control characters, zero-width spoofing characters, and HTML tags from user-supplied text.
 */
export function sanitizeText(value: unknown, maxLength = 500): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(CONTROL_CHARS_RE, '')
    .replace(ZERO_WIDTH_RE, '')
    .replace(HTML_TAG_RE, '')
    .trim()
    .slice(0, maxLength);
}

/**
 * Allows only https:// URLs or single-slash relative paths (blocks javascript:, vbscript:, data:, //evil).
 */
export function safeExternalUrl(raw: unknown, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;

  // Permit safe same-origin relative paths (reject protocol-relative "//")
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/**
 * Returns true if the password matches a commonly guessed weak password.
 */
export function isCommonWeakPassword(pw: string): boolean {
  return COMMON_WEAK_PASSWORDS.has(pw.trim().toLowerCase());
}
