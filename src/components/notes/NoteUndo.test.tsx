// @vitest-environment jsdom
// Ctrl+Z restores a deleted note, but not when another undo (a map's pin undo) already took the key.

import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { describe, expect, it } from 'vitest';
import { createCampaign } from '../../db/campaigns';
import { createNote, deleteNote, getNote } from '../../db/notes';
import { renderWithUser } from '../../test/renderApp';
import { NoteUndoProvider, useRecordNoteDelete } from './NoteUndo';

async function renderWithDeletedNote() {
  const campaign = await createCampaign('Sword Coast');
  const note = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
  const deleted = (await deleteNote(note.id))!;
  function Recorder() {
    const record = useRecordNoteDelete();
    useEffect(() => record(deleted), [record]);
    return null;
  }
  renderWithUser(
    <NoteUndoProvider>
      <Recorder />
    </NoteUndoProvider>,
  );
  await screen.findByText(/Note deleted/);
  return note;
}

describe('NoteUndoProvider', () => {
  it('restores the deleted note on Ctrl+Z', async () => {
    const note = await renderWithDeletedNote();
    fireEvent.keyDown(document.body, { code: 'KeyZ', ctrlKey: true });
    await waitFor(async () => expect(await getNote(note.id)).toBeDefined());
  });

  it('leaves Ctrl+Z to a map’s pin undo, which handles the key first (capture phase) and marks it', async () => {
    const note = await renderWithDeletedNote();
    const pinUndo = (event: KeyboardEvent) => event.preventDefault();
    window.addEventListener('keydown', pinUndo, true);
    try {
      fireEvent.keyDown(document.body, { code: 'KeyZ', ctrlKey: true });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(await getNote(note.id)).toBeUndefined();
    } finally {
      window.removeEventListener('keydown', pinUndo, true);
    }
  });
});
