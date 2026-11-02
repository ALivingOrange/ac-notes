import { useState, type ReactNode } from 'react';
import { useSettings } from '../../hooks/useSettings';
import { CAMPAIGN_HREF } from '../../lib/routes';
import type { ShortcutSettings } from '../../lib/shortcuts';
import { ShortcutKeys } from '../common/ShortcutKeys';

/** One step of the tour: a short clip and a sentence or two about it. */
interface TutorialStep {
  id: string;
  title: string;
  /** In `public/tutorial/`, so it's served as `tutorial/<clip>`. */
  clip: string;
  text: (shortcuts: ShortcutSettings) => ReactNode;
}

/** A shortcut's keys, or the button to click when it has none (they can be removed in Settings). */
function keysOr(bindings: ShortcutSettings[keyof ShortcutSettings], button: string): ReactNode {
  return bindings.length > 0 ? <ShortcutKeys bindings={bindings} /> : <>the {button} button</>;
}

const STEPS: TutorialStep[] = [
  {
    id: 'notes',
    title: 'Notes and links',
    clip: 'notes.mp4',
    text: (shortcuts) => (
      <>
        Press {keysOr(shortcuts.newNote, 'New note')} and pick a template. Type <code>[[</code> in the body to link
        another note or map. Links follow a note when it's renamed, and clicking a link to a note that doesn't exist
        yet creates it.
      </>
    ),
  },
  {
    id: 'finding',
    title: 'Finding things',
    clip: 'finding.mp4',
    text: (shortcuts) => (
      <>
        Press {keysOr(shortcuts.search, 'Search')} to search titles, aliases, and fields. The sidebar keeps
        favorites and recent notes, and groups the rest by template, location, or faction.
      </>
    ),
  },
  {
    id: 'sessions',
    title: 'Sessions',
    clip: 'sessions.mp4',
    text: () => (
      <>
        Press <strong>Start session</strong> on a session note. Every note you create until{' '}
        <strong>End session</strong> links back to it, so you can see later what came up when.
      </>
    ),
  },
  {
    id: 'maps',
    title: 'Maps and pins',
    clip: 'maps.mp4',
    text: (shortcuts) => (
      <>
        Drop an image into <strong>New map</strong>, then click the map or drag a note from the sidebar to pin it.
        Scroll in past the closest zoom to enter a pinned map, and scroll out (or{' '}
        {shortcuts.close.length > 0 ? (
          <>
            press <ShortcutKeys bindings={shortcuts.close} />
          </>
        ) : (
          'use the breadcrumbs'
        )}
        ) to go back.
      </>
    ),
  },
  {
    id: 'drawing',
    title: 'Drafting a map',
    clip: 'drawing.mp4',
    text: () => (
      <>
        No image? Choose <strong>Draft one</strong> and draw rooms, areas, roads, and labels. Number keys pick a
        style, and <strong>Edit drawing</strong> changes it later without moving the pins.
      </>
    ),
  },
  {
    id: 'backups',
    title: 'Backups',
    clip: 'backups.mp4',
    text: () => (
      <>
        Everything stays in this browser. On <a href={CAMPAIGN_HREF}>Campaigns &amp; backups</a>, export a campaign
        to a .zip, back it up online, or import an Obsidian folder.
      </>
    ),
  },
];

/** A clip that shows a note instead when it can't load (not recorded yet, or offline before it was cached). */
function TutorialClip({ src, title }: { src: string; title: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <div className="tutorial-clip tutorial-clip-missing">This clip couldn’t load.</div>;
  }
  return (
    <video
      className="tutorial-clip"
      src={src}
      aria-label={title}
      controls
      muted
      loop
      playsInline
      preload="metadata"
      onError={() => setFailed(true)}
    />
  );
}

/** A short tour of the main features, one clip each. */
export function TutorialPage() {
  const { shortcuts } = useSettings();
  return (
    <div className="settings-page tutorial-page">
      <h1>Tutorial</h1>
      <p className="muted">The main features, one short clip each.</p>
      {STEPS.map((step, index) => (
        <section key={step.id} className="settings-section" aria-labelledby={`tutorial-${step.id}`}>
          <h2 id={`tutorial-${step.id}`}>
            {index + 1}. {step.title}
          </h2>
          <p>{step.text(shortcuts)}</p>
          <TutorialClip src={`tutorial/${step.clip}`} title={step.title} />
        </section>
      ))}
    </div>
  );
}
