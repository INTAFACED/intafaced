const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
export function validEmail(email: string): boolean {
  return email.length <= 320 && EMAIL.test(email);
}
