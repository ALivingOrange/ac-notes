// Sends the server's emails: confirming an address and resetting a password.
// In production they go through the email relay (server/email-relay/Code.gs),
// a Google Apps Script web app that sends them from a Gmail account. (Render's
// free plan blocks SMTP, so the server can't talk to Gmail's mail servers
// directly.) Without a relay, emails are printed to the console instead, which
// is enough to develop with.

export interface Email {
  to: string;
  subject: string;
  /** Plain text. */
  text: string;
}

export interface Mailer {
  /** Sends the email, or throws if it couldn't be handed to the email service. */
  send(email: Email): Promise<void>;
}

/** Sends through the Apps Script relay at `url`, which checks `secret`. */
export function relayMailer(url: string, secret: string): Mailer {
  return {
    async send({ to, subject, text }) {
      // Apps Script answers through a redirect, which fetch follows.
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret, to, subject, text }),
        signal: AbortSignal.timeout(30_000),
      });
      const body: unknown = await response.json().catch(() => undefined);
      // Apps Script answers 200 even when the script fails, so the body says whether it worked.
      if (typeof body !== 'object' || body === null || !('ok' in body) || body.ok !== true) {
        const reason = typeof body === 'object' && body !== null && 'error' in body ? String(body.error) : '';
        throw new Error(`The email relay answered ${response.status}: ${reason || 'no answer it could read'}`);
      }
    },
  };
}

/** Prints emails instead of sending them, for local development. */
export const consoleMailer: Mailer = {
  async send({ to, subject, text }) {
    console.log(`--- Email to ${to}: ${subject}\n${text}\n---`);
  },
};
