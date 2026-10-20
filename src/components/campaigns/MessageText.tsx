/** The result of an action on the Campaigns & backups page, shown to the user. */
export type Message = { kind: 'info' | 'error'; text: string };

/** Shown while waiting for the online backup server. Its free hosting sleeps when unused. */
export const CONNECTING: Message = {
  kind: 'info',
  text: 'Connecting… The first time in a while can take up to a minute.',
};

export function MessageText({ message }: { message: Message }) {
  return (
    <p className={message.kind === 'error' ? 'form-error campaign-message' : 'campaign-message'} role="status">
      {message.text}
    </p>
  );
}
