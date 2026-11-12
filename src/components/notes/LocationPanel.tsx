import type { ReactNode } from 'react';
import { createStubForLink } from '../../db/notes';
import { isLinkRef, TEMPLATE_LABELS, TEMPLATES, type FieldDef, type Note } from '../../db/schema';
import { useActionError } from '../../hooks/useActionError';
import type { NoteLookup } from '../../hooks/useCampaignData';
import { DELETED_LABEL } from '../../lib/format';
import { noteHref, openMap, openNote } from '../../lib/routes';
import { ActionErrorText } from '../common/ActionErrorText';
import { MapThumbnail } from '../maps/MapThumbnail';
import { linkPreview } from './linkPreview';
import { MarkdownView } from './MarkdownView';

interface LocationPanelProps {
  location: Note;
  lookup: NoteLookup;
  /** The map on screen, if any. A field linking to it is left out. */
  currentMapId?: string;
}

/**
 * A read-only view of a location note for a side panel: its title, filled-in
 * fields (maps as thumbnails), and body. The title opens the note to edit it.
 */
export function LocationPanel({ location, lookup, currentMapId }: LocationPanelProps) {
  const action = useActionError();

  async function followBrokenLink(name: string) {
    const target = await createStubForLink(location.id, name);
    if (target.kind === 'map') openMap(target.id);
    else openNote(target.id);
  }

  function renderField(field: FieldDef) {
    const value = location.fields[field.key];
    if (typeof value === 'string') {
      if (value.trim() === '') return null;
      return (
        <div key={field.key}>
          <dt>{field.label}</dt>
          <dd>{value.trim()}</dd>
        </div>
      );
    }
    if (!isLinkRef(value) || (value.kind === 'map' && value.id === currentMapId)) return null;
    const title = lookup.titleOf(value);
    let shown: ReactNode;
    if (title === undefined) {
      shown = <span className="link-chip link-chip-broken">{DELETED_LABEL[value.kind]}</span>;
    } else if (value.kind === 'map') {
      shown = <MapThumbnail mapId={value.id} title={title} />;
    } else {
      shown = <a href={noteHref(value.id)}>{title}</a>;
    }
    return (
      <div key={field.key} className={value.kind === 'map' ? 'location-panel-map' : undefined}>
        <dt>{field.label}</dt>
        <dd>{shown}</dd>
      </div>
    );
  }

  const fields = TEMPLATES[location.template].map(renderField).filter((field) => field !== null);

  return (
    <section className="location-panel" aria-label={`Location: ${location.title || 'Untitled'}`}>
      <h2 className="location-panel-title">
        <a href={noteHref(location.id)} title="Open this note">
          {location.title || 'Untitled'}
        </a>
        {/* The panel is already labeled "Location"; other templates are worth pointing out. */}
        {location.template !== 'location' && <span className="template-tag">{TEMPLATE_LABELS[location.template]}</span>}
      </h2>
      {fields.length > 0 && <dl className="location-panel-fields">{fields}</dl>}
      <MarkdownView
        body={location.body}
        campaignId={location.campaignId}
        notesById={lookup.notesById}
        mapsById={lookup.mapsById}
        onBrokenLinkClick={(name) => action.run(() => followBrokenLink(name))}
        previewFor={(target) => linkPreview(target, lookup)}
      />
      <ActionErrorText error={action.error} />
    </section>
  );
}
