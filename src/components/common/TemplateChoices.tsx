import { useEffect, useRef, type KeyboardEvent } from 'react';
import { TEMPLATE_LABELS, TEMPLATE_TYPES, TEMPLATES, type TemplateType } from '../../db/schema';

export const TEMPLATE_BLURBS: Record<TemplateType, string> = {
  npc: 'A person or creature',
  location: 'A place',
  faction: 'A group or organization',
  item: 'A thing someone can own',
  session: 'A log of one game session',
  lore: 'Basically everything else',
  blank: 'Just a title and text. You will be reminded to give it a template, use Lore if nothing else fits.',
};

/** "A person or creature · location, faction, status" */
export function templateDescription(template: TemplateType): string {
  const labels = TEMPLATES[template].map((field) => field.label.toLowerCase());
  return `${TEMPLATE_BLURBS[template]} · ${labels.length > 0 ? labels.join(', ') : 'no fields'}`;
}

interface TemplateChoicesProps {
  onPick: (template: TemplateType) => void;
  /** The second line of each choice. Defaults to `templateDescription`. */
  describe?: (template: TemplateType) => string;
  /** Focus the first choice when mounted. */
  autoFocus?: boolean;
}

/** The templates as buttons. Arrow keys move between them; 1–7 pick one directly. */
export function TemplateChoices({ onPick, describe = templateDescription, autoFocus }: TemplateChoicesProps) {
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (autoFocus) listRef.current?.querySelector('button')?.focus();
  }, [autoFocus]);

  function handleKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    const buttons = [...(listRef.current?.querySelectorAll('button') ?? [])];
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
    <ul ref={listRef} className="template-choices" onKeyDown={handleKeyDown}>
      {TEMPLATE_TYPES.map((template, index) => (
        <li key={template}>
          <button type="button" data-template={template} onClick={() => onPick(template)}>
            <kbd>{index + 1}</kbd>
            <span className="template-name">{TEMPLATE_LABELS[template]}</span>
            <span className="template-blurb">{describe(template)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
