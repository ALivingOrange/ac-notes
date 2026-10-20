/** Shows the error from useActionError, if there is one. `className` places it (see index.css). */
export function ActionErrorText({ error, className }: { error: string | undefined; className?: string }) {
  if (!error) return null;
  return (
    <p className={className ? `form-error ${className}` : 'form-error'} role="alert">
      {error}
    </p>
  );
}
