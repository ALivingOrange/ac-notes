import { describe, expect, it } from 'vitest';
import { renderBody } from './markdown';
import type { NamedNote } from './wikilinks';

const notesById = new Map<string, NamedNote>([
  ['volo', { id: 'volo', title: 'Volothamp Geddarm', aliases: [], createdAt: 1 }],
  ['blank', { id: 'blank', title: '', aliases: [], createdAt: 2 }],
]);

describe('renderBody', () => {
  it('renders id links with the current title, or with their display text', () => {
    expect(renderBody('Met [[id:volo]] and [[id:volo|the author]].', notesById)).toBe(
      '<p>Met <a class="wikilink" href="#/note/volo" data-note-id="volo">Volothamp Geddarm</a> and ' +
        '<a class="wikilink" href="#/note/volo" data-note-id="volo">the author</a>.</p>\n',
    );
    expect(renderBody('[[id:blank]]', notesById)).toContain('>Untitled</a>');
  });

  it('renders unresolved and deleted links as broken instead of failing', () => {
    const html = renderBody('[[Blackstaff Tower|the tower]] and [[id:gone]]', notesById);
    expect(html).toContain('class="wikilink wikilink-broken" data-stub-title="Blackstaff Tower"');
    expect(html).toContain('>the tower</button>');
    expect(html).toContain('<span class="wikilink wikilink-broken wikilink-missing"');
    expect(html).toContain('>deleted note</span>');
  });

  it('escapes HTML everywhere, including inside link text', () => {
    const html = renderBody('<img src=x onerror=alert(1)> [[<b>Bold</b>]] [[id:volo|<i>x</i>]]', notesById);
    expect(html).not.toMatch(/<(img|b|i)[ >]/);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('data-stub-title="&lt;b&gt;Bold&lt;/b&gt;"');
  });

  it('makes no network requests: images are not rendered, links open in a new tab', () => {
    const html = renderBody('![map](https://example.com/map.png) [site](https://example.com)', notesById);
    expect(html).not.toContain('<img');
    expect(html).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer">site</a>');
  });

  it('leaves wikilink syntax alone inside code', () => {
    expect(renderBody('`[[id:volo]]`', notesById)).toBe('<p><code>[[id:volo]]</code></p>\n');
  });
});
