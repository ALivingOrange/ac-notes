// The rules for usernames and email addresses. Both are unique ignoring case
// ("Volo" and "volo" are the same user), but kept as the user typed them.

const USERNAME = /^[A-Za-z0-9_-]{3,30}$/;

/** Longest address email allows. */
const MAX_EMAIL_LENGTH = 254;

/** Why `username` can't be used, or undefined if it can. */
export function usernameProblem(username: string): string | undefined {
  if (username.length < 3) return 'Use at least 3 characters for your username.';
  if (username.length > 30) return 'Use at most 30 characters for your username.';
  if (!USERNAME.test(username)) return 'Use only letters, digits, _ and - in your username.';
  return undefined;
}

/**
 * Why `email` can't be used, or undefined if it can. Only a rough check: the
 * real one is whether the confirmation email arrives.
 */
export function emailProblem(email: string): string | undefined {
  const at = email.indexOf('@');
  if (
    email.length > MAX_EMAIL_LENGTH ||
    /\s/.test(email) ||
    at < 1 ||
    at !== email.lastIndexOf('@') ||
    at === email.length - 1
  ) {
    return 'That doesn’t look like an email address.';
  }
  return undefined;
}
