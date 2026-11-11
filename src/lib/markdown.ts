// Renders a stored note body (markdown) to HTML, including wikilinks.
// Raw HTML in notes is escaped (markdown-it's default), so the output is safe
// to insert into the page.

import MarkdownIt, { type Env, type StateInline } from 'markdown-it';
import { DELETED_TEXT } from './format';
import { mapHref, noteHref } from './routes';
import { matchWikilinkAt, type NamedMap, type NamedNote, type WikilinkSegment } from './wikilinks';

interface RenderEnv extends Env {
  notesById: ReadonlyMap<string, NamedNote>;
  mapsById: ReadonlyMap<string, NamedMap>;
}

const md = new MarkdownIt({ html: false, linkify: false });
const escape = md.utils.escapeHtml;

// Images would be fetched from the network, and the app makes no network calls.
md.disable('image');

function wikilinkRule(state: StateInline, silent: boolean): boolean {
  const match = matchWikilinkAt(state.src, state.pos);
  if (!match) return false;
  if (!silent) {
    const token = state.push('wikilink', '', 0);
    token.meta = { link: match.link };
  }
  state.pos += match.length;
  return true;
}
md.inline.ruler.before('link', 'wikilink', wikilinkRule);

/** A link to a record that was deleted. It stays in the text, marked as broken. */
function renderMissing(text: string, kind: 'note' | 'map'): string {
  return (
    `<span class="wikilink wikilink-broken wikilink-missing" title="The linked ${kind} was deleted.">` +
    `${escape(text)}</span>`
  );
}

function renderWikilink(link: WikilinkSegment, env: RenderEnv): string {
  if (link.type === 'titleLink') {
    // Not linked to a note yet. Clicking it creates (or finds) the note.
    const name = link.title.trim();
    return (
      `<button type="button" class="wikilink wikilink-broken" data-stub-title="${escape(name)}" ` +
      `title="No note called “${escape(name)}” yet. Click to create it.">${escape(link.display ?? link.title)}</button>`
    );
  }

  if (link.kind === 'map') {
    const map = env.mapsById.get(link.id);
    if (!map) return renderMissing(link.display ?? DELETED_TEXT.map, 'map');
    return (
      // data-map-id lets the hover preview find the linked map.
      `<a class="wikilink wikilink-map" href="${escape(mapHref(map.id))}" data-map-id="${escape(map.id)}">` +
      `${escape(link.display ?? (map.title || 'Untitled'))}</a>`
    );
  }

  const note = env.notesById.get(link.id);
  if (!note) return renderMissing(link.display ?? DELETED_TEXT.note, 'note');
  const text = link.display ?? (note.title || 'Untitled');
  // data-note-id lets the hover preview find the linked note.
  return (
    `<a class="wikilink" href="${escape(noteHref(note.id))}" data-note-id="${escape(note.id)}">` +
    `${escape(text)}</a>`
  );
}

md.renderer.rules.wikilink = (tokens, index, _options, env) => {
  const link = tokens[index]?.meta?.link as WikilinkSegment | undefined;
  return link ? renderWikilink(link, env as RenderEnv) : '';
};

// Ordinary markdown links open in a new tab instead of replacing the app.
md.renderer.rules.link_open = (tokens, index, options, _env, renderer) => {
  tokens[index]?.attrSet('target', '_blank');
  tokens[index]?.attrSet('rel', 'noopener noreferrer');
  return renderer.renderToken(tokens, index, options);
};

export function renderBody(
  storedBody: string,
  notesById: ReadonlyMap<string, NamedNote>,
  mapsById: ReadonlyMap<string, NamedMap> = new Map(),
): string {
  const env: RenderEnv = { notesById, mapsById };
  return md.render(storedBody, env);
}
