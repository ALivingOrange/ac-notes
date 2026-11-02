import { formatBinding, type KeyBinding } from '../../lib/shortcuts';

/** A shortcut's keys, as "Alt+N (or Ctrl+N)". Renders nothing when there are none. */
export function ShortcutKeys({ bindings }: { bindings: readonly KeyBinding[] }) {
  const [first, ...others] = bindings;
  if (!first) return null;
  return (
    <>
      <kbd>{formatBinding(first)}</kbd>
      {others.length > 0 && (
        <>
          {' (or '}
          {others.map((key, index) => (
            <span key={formatBinding(key)}>
              {index > 0 && ', '}
              <kbd>{formatBinding(key)}</kbd>
            </span>
          ))}
          )
        </>
      )}
    </>
  );
}
