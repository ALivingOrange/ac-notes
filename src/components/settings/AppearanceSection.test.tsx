// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APPEARANCE, STYLE_PRESETS } from '../../lib/appearance';
import { AppearanceSection } from './AppearanceSection';

afterEach(cleanup);

describe('AppearanceSection', () => {
  it('applies a preset when it is chosen', async () => {
    const onChange = vi.fn();
    render(<AppearanceSection appearance={DEFAULT_APPEARANCE} onChange={onChange} />);
    await userEvent.selectOptions(screen.getByLabelText('Preset'), 'Parchment');
    expect(onChange).toHaveBeenCalledWith(STYLE_PRESETS.find((preset) => preset.id === 'parchment')?.appearance);
  });

  it('reports a moved slider', () => {
    const onChange = vi.fn();
    render(<AppearanceSection appearance={DEFAULT_APPEARANCE} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Text size'), { target: { value: '110' } });
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_APPEARANCE, textSize: 110 });
  });

  it('shows Custom when no preset matches', () => {
    render(<AppearanceSection appearance={{ ...DEFAULT_APPEARANCE, radius: 9 }} onChange={() => undefined} />);
    expect((screen.getByLabelText('Preset') as HTMLSelectElement).value).toBe('custom');
    expect((screen.getByRole('option', { name: 'Custom' }) as HTMLOptionElement).disabled).toBe(true);
  });
});
