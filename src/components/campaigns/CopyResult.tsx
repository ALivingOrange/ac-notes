/** Says what useClipboard copied, or shows the text selected for copying by hand if it couldn't. */
export function CopyResult({ copied, fallback }: { copied: string | undefined; fallback: string | undefined }) {
  if (fallback !== undefined) {
    return (
      <div className="field copy-fallback">
        <label htmlFor="copy-fallback">The browser didn’t allow copying. Copy this yourself (Ctrl+C):</label>
        <input
          id="copy-fallback"
          readOnly
          autoFocus
          value={fallback}
          onFocus={(event) => event.currentTarget.select()}
        />
      </div>
    );
  }
  if (copied === undefined) return null;
  return (
    <p className="field-hint" role="status">
      ✓ Copied {copied}.
    </p>
  );
}
