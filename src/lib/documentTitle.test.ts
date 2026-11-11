import { describe, expect, it } from 'vitest';
import { documentTitle, type TitleSource } from './documentTitle';

const titles: TitleSource = {
  notesById: new Map([
    ['n1', { title: 'Waterdeep' }],
    ['n2', { title: '' }],
    ['n3', { title: '   ' }],
  ]),
  mapsById: new Map([
    ['m1', { title: 'Sword Coast' }],
    ['m2', { title: '' }],
  ]),
};

describe('documentTitle', () => {
  it('names the open note', () => {
    expect(documentTitle({ page: 'note', noteId: 'n1' }, titles)).toBe('Waterdeep · AC Notes');
  });

  it('calls a note without a title Untitled', () => {
    expect(documentTitle({ page: 'note', noteId: 'n2' }, titles)).toBe('Untitled · AC Notes');
    expect(documentTitle({ page: 'note', noteId: 'n3' }, titles)).toBe('Untitled · AC Notes');
  });

  it('names the open map', () => {
    expect(documentTitle({ page: 'map', mapId: 'm1' }, titles)).toBe('Sword Coast · AC Notes');
    expect(documentTitle({ page: 'map', mapId: 'm2' }, titles)).toBe('Untitled · AC Notes');
  });

  it('falls back to the app name for a missing note or map, or while loading', () => {
    expect(documentTitle({ page: 'note', noteId: 'gone' }, titles)).toBe('AC Notes');
    expect(documentTitle({ page: 'map', mapId: 'gone' }, titles)).toBe('AC Notes');
    expect(documentTitle({ page: 'note', noteId: 'n1' }, undefined)).toBe('AC Notes');
  });

  it('follows a rename', () => {
    const renamed: TitleSource = { ...titles, notesById: new Map([['n1', { title: 'Neverwinter' }]]) };
    expect(documentTitle({ page: 'note', noteId: 'n1' }, renamed)).toBe('Neverwinter · AC Notes');
  });

  it('names the other pages', () => {
    expect(documentTitle({ page: 'home' }, titles)).toBe('AC Notes');
    expect(documentTitle({ page: 'settings' }, titles)).toBe('Settings · AC Notes');
    expect(documentTitle({ page: 'campaign' }, titles)).toBe('Campaigns & backups · AC Notes');
    expect(documentTitle({ page: 'campaign', section: 'onlineBackup' }, titles)).toBe('Campaigns & backups · AC Notes');
    expect(documentTitle({ page: 'reportBug' }, titles)).toBe('Report a bug · AC Notes');
  });

  it('never puts an emailed link token in the title', () => {
    const title = documentTitle({ page: 'resetPassword', token: 'secret-token' }, titles);
    expect(title).toBe('Choose a new password · AC Notes');
    expect(documentTitle({ page: 'verifyEmail', token: 'secret-token' }, titles)).not.toContain('secret');
  });
});
