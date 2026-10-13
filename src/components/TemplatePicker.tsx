import { useEffect, useRef, type KeyboardEvent } from 'react';
import { TEMPLATE_LABELS, TEMPLATE_TYPES, TEMPLATES, type TemplateType } from '../db/schema';

const TEMPLATE_BLURBS: Record<TemplateType, string> = {
  npc: 'A person or creature',
  location: 'A place',
  faction: 'A group or organization',
  item: 'A thing someone can own',
  session: 'A log of one game session',
  blank: 'Just a title and text',
};

function fieldSummary(template: TemplateType): string {
  const labels = TEMPLATES[template].map((field) => field.label.toLowerCase());
  return labels.length > 0 ? labels.join(', ') : 'no fields';
}

interface TemplatePickerProps {
  open: boolean;
  onPick: (template: TemplateType) => void;
  onClose: () => void;
}

/** Modal list of templates. Arrow keys or 1–6 choose, Enter confirms, Escape cancels. */
export function TemplatePicker({ open, onPick, onClose }: TemplatePickerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      dialog.querySelector<HTMLButtonElement>('button[data-template]')?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  function handleKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    const buttons = [...(dialogRef.current?.querySelectorAll<HTMLButtonElement>('button[data-template]') ?? [])];
    const focused = buttons.findIndex((button) => button === document.activeElement);

    const number = Number(event.key);
    const template = TEMPLATE_TYPES[number - 1];
    if (Number.isInteger(number) && template) {
      event.preventDefault();
      onPick(template);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      buttons[(focused + step + buttons.length) % buttons.length]?.focus();
    }
  }

  return (
    // Escape is handled by the browser's <dialog>, which then fires `onClose`.
    <dialog
      ref={dialogRef}
      className="modal template-picker"
      aria-labelledby="template-picker-title"
      onClose={onClose}
      onKeyDown={handleKeyDown}
      // A click on the dialog element itself is a click on the backdrop around the content.
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="dialog-content">
        <h2 id="template-picker-title">New note</h2>
        <ul>
          {TEMPLATE_TYPES.map((template, index) => (
            <li key={template}>
              <button type="button" data-template={template} onClick={() => onPick(template)}>
                <kbd>{index + 1}</kbd>
                <span className="template-name">{TEMPLATE_LABELS[template]}</span>
                <span className="template-blurb">
                  {TEMPLATE_BLURBS[template]} · {fieldSummary(template)}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <p className="dialog-hint">
          <kbd>↑</kbd> <kbd>↓</kbd> or <kbd>1</kbd>–<kbd>6</kbd> to choose, <kbd>Enter</kbd> to create,{' '}
          <kbd>Esc</kbd> to cancel
        </p>
      </div>
    </dialog>
  );
}
