// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APPEARANCE, PIN_PALETTES, STYLE_PRESETS, withPinPalette } from '../../lib/appearance';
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

  it('has no intro line', () => {
    render(<AppearanceSection appearance={DEFAULT_APPEARANCE} onChange={() => undefined} />);
    expect(screen.queryByText(/Changes apply as you make them/)).toBeNull();
  });

  it('gives each slider notches', () => {
    render(<AppearanceSection appearance={DEFAULT_APPEARANCE} onChange={() => undefined} />);
    const slider = screen.getByLabelText('Text size') as HTMLInputElement;
    const list = slider.list;
    expect(list?.id).toBe('appearance-text-size-notches');
    expect(list?.querySelectorAll('option')).toHaveLength(10);
    const accent = screen.getByLabelText('Accent color') as HTMLInputElement;
    expect(accent.list?.querySelectorAll('option')).toHaveLength(25);
  });

  function typeTextSize(text: string, key: string) {
    fireEvent.click(screen.getByRole('button', { name: /^Text size: 100%/ }));
    const input = screen.getByRole('spinbutton', { name: 'Text size' });
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key });
  }

  it('lets a value be typed past the slider range', () => {
    const onChange = vi.fn();
    render(<AppearanceSection appearance={DEFAULT_APPEARANCE} onChange={onChange} />);
    typeTextSize('137', 'Enter');
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_APPEARANCE, textSize: 137 });
  });

  it('limits a typed value', () => {
    const onChange = vi.fn();
    render(<AppearanceSection appearance={DEFAULT_APPEARANCE} onChange={onChange} />);
    typeTextSize('999', 'Enter');
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_APPEARANCE, textSize: 200 });
  });

  it('changes nothing on Escape', () => {
    const onChange = vi.fn();
    render(<AppearanceSection appearance={DEFAULT_APPEARANCE} onChange={onChange} />);
    typeTextSize('137', 'Escape');
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('sets the three pin colors', () => {
    const onChange = vi.fn();
    render(<AppearanceSection appearance={DEFAULT_APPEARANCE} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Character pins'), { target: { value: '#00ff00' } });
    expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_APPEARANCE, pinCharacterColor: '#00ff00' });
    expect(screen.getByLabelText('Location and map pins')).toBeTruthy();
    expect(screen.getByLabelText('Other note pins')).toBeTruthy();
  });

  it('sets an exact accent color and moves the hue to match', () => {
    const onChange = vi.fn();
    render(<AppearanceSection appearance={DEFAULT_APPEARANCE} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Pick any accent color'), { target: { value: '#ff0000' } });
    expect(onChange).toHaveBeenCalledTimes(1);
    const style = onChange.mock.calls[0]?.[0];
    expect(style.accentColor).toBe('#ff0000');
    expect(Math.abs(style.accentHue - 29)).toBeLessThanOrEqual(1);
  });

  it('goes back to a hue when the slider moves', () => {
    const onChange = vi.fn();
    const custom = { ...DEFAULT_APPEARANCE, accentColor: '#ff0000' };
    render(<AppearanceSection appearance={custom} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Accent color'), { target: { value: '90' } });
    expect(onChange).toHaveBeenCalledWith({ ...custom, accentHue: 90, accentColor: null });
  });

  it('shows Custom for a custom color', () => {
    render(
      <AppearanceSection appearance={{ ...DEFAULT_APPEARANCE, accentColor: '#ff0000' }} onChange={() => undefined} />,
    );
    expect(screen.getByText('Custom', { selector: 'span' })).toBeTruthy();
    expect((screen.getByLabelText('Preset') as HTMLSelectElement).value).toBe('custom');
  });

  it('keeps a chosen pin palette when a preset is chosen', async () => {
    const onChange = vi.fn();
    const current = withPinPalette(DEFAULT_APPEARANCE, 'redGreen');
    render(<AppearanceSection appearance={current} onChange={onChange} />);
    await userEvent.selectOptions(screen.getByLabelText('Preset'), 'Parchment');
    const parchment = STYLE_PRESETS.find((preset) => preset.id === 'parchment')!.appearance;
    const colors = PIN_PALETTES.find((palette) => palette.id === 'redGreen')!.colors;
    expect(onChange).toHaveBeenCalledWith({ ...parchment, ...colors, pinPalette: 'redGreen' });
  });

  it('lets go of the pin palette when a pin color is picked by hand', () => {
    const onChange = vi.fn();
    const current = withPinPalette(DEFAULT_APPEARANCE, 'redGreen');
    render(<AppearanceSection appearance={current} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Character pins'), { target: { value: '#123456' } });
    expect(onChange).toHaveBeenCalledWith({ ...current, pinCharacterColor: '#123456', pinPalette: 'none' });
  });
});
