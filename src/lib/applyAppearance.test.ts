// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { applyAppearance, DEFAULT_APPEARANCE } from './appearance';

describe('applyAppearance', () => {
  it('sets and then removes the custom color properties and attributes', () => {
    const root = document.createElement('div');
    applyAppearance(root, { ...DEFAULT_APPEARANCE, colorMode: 'dark', accentColor: '#ff0000', tintColor: '#00ff00' });
    expect(root.style.getPropertyValue('--accent-color')).toBe('#ff0000');
    expect(root.style.getPropertyValue('--accent-contrast')).not.toBe('');
    expect(root.style.getPropertyValue('--tint-color')).toBe('#00ff00');
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(root.getAttribute('data-accent')).toBe('custom');
    expect(root.getAttribute('data-tint')).toBe('custom');

    applyAppearance(root, DEFAULT_APPEARANCE);
    expect(root.style.getPropertyValue('--accent-color')).toBe('');
    expect(root.style.getPropertyValue('--accent-contrast')).toBe('');
    expect(root.style.getPropertyValue('--tint-color')).toBe('');
    expect(root.hasAttribute('data-theme')).toBe(false);
    expect(root.hasAttribute('data-accent')).toBe(false);
    expect(root.hasAttribute('data-tint')).toBe(false);
    expect(root.style.getPropertyValue('--accent-hue')).toBe('261');
  });
});
