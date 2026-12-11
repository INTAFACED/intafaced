const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+[1-9][0-9]{7,14}$/;

export function normalisePayeeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (email.length === 0 || email.length > 320 || !EMAIL.test(email)) return null;
  return email;
}

export function normalisePayeePhone(raw: string): string | null {
  const phone = raw.trim();
  return PHONE.test(phone) ? phone : null;
}
