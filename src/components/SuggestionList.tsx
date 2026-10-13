import { useEffect, useRef, type CSSProperties } from 'react';

export interface Suggestion {
  key: string;
  label: string;
  /** Second, dimmer line, e.g. the template type. */
  detail?: string;
}

/** Moves a highlighted index up or down a list, wrapping at the ends. */
export function stepIndex(current: number, count: number, step: 1 | -1): number {
  if (count === 0) return 0;
  return (current + step + count) % count;
}

interface SuggestionListProps {
  id: string;
  suggestions: Suggestion[];
  activeIndex: number;
  onPick: (index: number) => void;
  onHover: (index: number) => void;
  /** Extra class, e.g. to show the list inline instead of as a dropdown. */
  className?: string;
  style?: CSSProperties;
}

/**
 * A dropdown of choices. The input that owns it handles the keyboard and
 * points `aria-activedescendant` at `optionId(id, activeIndex)`.
 */
export function SuggestionList({ id, suggestions, activeIndex, onPick, onHover, className, style }: SuggestionListProps) {
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  return (
    <ul
      ref={listRef}
      id={id}
      role="listbox"
      className={className ? `suggestions ${className}` : 'suggestions'}
      style={style}
    >
      {suggestions.map((suggestion, index) => (
        <li
          key={suggestion.key}
          id={optionId(id, index)}
          role="option"
          aria-selected={index === activeIndex}
          // Keep focus in the input, so picking doesn't blur it first.
          onMouseDown={(event) => event.preventDefault()}
          onMouseEnter={() => onHover(index)}
          onClick={() => onPick(index)}
        >
          <span className="suggestion-label">{suggestion.label}</span>
          {suggestion.detail && <span className="suggestion-detail">{suggestion.detail}</span>}
        </li>
      ))}
    </ul>
  );
}

export function optionId(listId: string, index: number): string {
  return `${listId}-option-${index}`;
}
