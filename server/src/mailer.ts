// Sends the server's emails: confirming an address and resetting a password.
// In production they go through Brevo (brevo.com), whose free plan sends 300
// a day from one address you have verified with them. Without an API key,
// emails are printed to the console instead, which is enough to develop with.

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

const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

/** Sends through Brevo's API, from `from` (an address verified in Brevo). */
export function brevoMailer(apiKey: string, from: string): Mailer {
  return {
    async send({ to, subject, text }) {
      const response = await fetch(BREVO_URL, {
        method: 'POST',
        headers: { 'api-key': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          sender: { name: 'AC Notes', email: from },
          to: [{ email: to }],
          subject,
          textContent: text,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(`Brevo answered ${response.status}: ${await response.text()}`);
    },
  };
}

/** Prints emails instead of sending them, for local development. */
export const consoleMailer: Mailer = {
  async send({ to, subject, text }) {
    console.log(`--- Email to ${to}: ${subject}\n${text}\n---`);
  },
};
