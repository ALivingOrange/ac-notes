// Which of the folder's files are notes, and which are left out (templates
// folders, hidden folders, drawings).

import type { VaultFile } from './types';

/** Where Obsidian's core Templates plugin and the Templater plugin keep their folder setting. */
const TEMPLATE_FOLDER_SETTINGS = [
  { file: '.obsidian/templates.json', key: 'folder' },
  { file: '.obsidian/plugins/templater-obsidian/data.json', key: 'templates_folder' },
];

/** Folder names treated as template folders even without a setting. */
const DEFAULT_TEMPLATE_FOLDER = /^_?templates?$/i;

/** File endings of notes: Markdown and plain text. */
export const NOTE_EXTENSION = /\.(?:md|markdown|mdown|mkd|txt|text)$/i;

export function isNoteFile(path: string): boolean {
  return NOTE_EXTENSION.test(path) && !/\.excalidraw\.md$/i.test(path);
}

/** Image types a map can be made from, by file extension. */
const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
};

/** The MIME type of an image file, or undefined if it isn't one a map can use. */
export function imageType(path: string): string | undefined {
  const extension = /\.(\w+)$/.exec(path)?.[1]?.toLowerCase();
  return extension === undefined ? undefined : IMAGE_TYPES[extension];
}

/** The file extension for an image type ("jpg" for JPEG), or undefined if it isn't one a map can use. */
export function imageExtension(type: string): string | undefined {
  return Object.keys(IMAGE_TYPES).find((extension) => IMAGE_TYPES[extension] === type);
}

/** Whether the importer needs this file's text: notes, plus the settings that name the templates folder. */
export function shouldReadVaultFile(path: string): boolean {
  return isNoteFile(path) || TEMPLATE_FOLDER_SETTINGS.some((setting) => setting.file === path);
}

export function trimSlashes(path: string): string {
  return path.replace(/^\/+|\/+$/g, '');
}

/** The folders that the vault's settings name as template folders. */
export function configuredTemplateFolders(files: readonly VaultFile[]): string[] {
  const folders: string[] = [];
  for (const setting of TEMPLATE_FOLDER_SETTINGS) {
    const file = files.find((candidate) => candidate.path === setting.file);
    if (!file) continue;
    try {
      const value: unknown = JSON.parse(file.text)[setting.key];
      if (typeof value === 'string' && trimSlashes(value) !== '') folders.push(trimSlashes(value).toLowerCase());
    } catch {
      // A damaged settings file just means no configured folder.
    }
  }
  return folders;
}

/** Why a note file isn't imported, or undefined if it is. */
export function skipReason(path: string, templateFolders: readonly string[]): string | undefined {
  const folders = path.split('/').slice(0, -1);
  if (folders.some((folder) => folder.startsWith('.'))) return 'hidden folder';
  if (/\.excalidraw\.md$/i.test(path)) return 'Excalidraw drawing';
  const lowerPath = path.toLowerCase();
  if (
    folders.some((folder) => DEFAULT_TEMPLATE_FOLDER.test(folder)) ||
    templateFolders.some((folder) => lowerPath.startsWith(`${folder}/`))
  ) {
    return 'templates folder';
  }
  return undefined;
}
