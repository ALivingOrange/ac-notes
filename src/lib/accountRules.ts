// The rules for choosing a password. Only the app can check them, since the
// server never sees the password. Length is the only rule besides not being
// the username: rules like "a digit and a symbol" make people pick passwords
// that are easy to guess and hard to remember.

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 200;

/** Why `password` can't be used, or undefined if it can. `username` may be empty if it isn't known. */
export function passwordProblem(password: string, username = ''): string | undefined {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters for your password.`;
  if (password.toLowerCase() === username.toLowerCase()) return 'Your password can’t be your username.';
  return undefined;
}
