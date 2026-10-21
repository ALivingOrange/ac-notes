import { useEffect, useRef } from 'react';
import { TEMPLATE_TYPES, type TemplateType } from '../../db/schema';
import { TemplateChoices } from '../common/TemplateChoices';

interface TemplatePickerProps {
  open: boolean;
  onPick: (template: TemplateType) => void;
  onClose: () => void;
}

/** Modal list of templates. Arrow keys or 1–7 choose, Enter confirms, Escape cancels. */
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

  return (
    // Escape is handled by the browser's <dialog>, which then fires `onClose`.
    <dialog
      ref={dialogRef}
      className="modal template-picker"
      aria-labelledby="template-picker-title"
      onClose={onClose}
      // A click on the dialog element itself is a click on the backdrop around the content.
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="dialog-content">
        <h2 id="template-picker-title">New note</h2>
        <TemplateChoices onPick={onPick} />
        <p className="dialog-hint">
          <kbd>↑</kbd> <kbd>↓</kbd> or <kbd>1</kbd>–<kbd>{TEMPLATE_TYPES.length}</kbd> to choose, <kbd>Enter</kbd> to create,{' '}
          <kbd>Esc</kbd> to cancel
        </p>
      </div>
    </dialog>
  );
}
