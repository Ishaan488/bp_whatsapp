const VALID_PHONE_CHARS_RE = /^[+\d\s().-]+$/;

/**
 * Normalize a phone number to digits-only with country code (no leading '+').
 * Returns null for empty, garbage, or invalid-length inputs.
 */
export function normalizePhone(raw, defaultCountryCode = '91') {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;

  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (!VALID_PHONE_CHARS_RE.test(trimmed)) return null;

  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;

  // Strip international exit prefix "00" when followed by a full number.
  if (digits.startsWith('00') && digits.length >= 12) {
    digits = digits.slice(2);
  }

  const cc = String(defaultCountryCode || '91').replace(/\D/g, '') || '91';

  // 11 digits starting with trunk prefix "0" (e.g., 09876543210).
  if (digits.length === 11 && digits.startsWith('0')) {
    const subscriber = digits.slice(1);
    if (cc === '91' && !/^[6-9]/.test(subscriber)) {
      return null;
    }
    digits = `${cc}${subscriber}`;
  } else if (digits.length === 10) {
    if (digits.startsWith('0')) {
      return null;
    }
    if (cc === '91') {
      if (!/^[6-9]/.test(digits)) {
        return null;
      }
      digits = `91${digits}`;
    } else {
      digits = `${cc}${digits}`;
    }
  }

  // E.164 numbers cannot start with 0 and contain between 7 and 15 digits.
  if (digits.startsWith('0') || digits.length < 7 || digits.length > 15) {
    return null;
  }

  return digits;
}

export function phonesMatch(a, b, defaultCountryCode = '91') {
  const normA = normalizePhone(a, defaultCountryCode);
  const normB = normalizePhone(b, defaultCountryCode);
  if (!normA || !normB) return false;
  return normA === normB;
}

export function formatPhoneDisplay(phone) {
  if (!phone) return '';
  if (phone.length === 12 && phone.startsWith('91')) {
    return `+91 ${phone.slice(2, 7)} ${phone.slice(7)}`;
  }
  return `+${phone}`;
}
