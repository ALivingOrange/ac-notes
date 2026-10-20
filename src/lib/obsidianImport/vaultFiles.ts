// Which of the vault's files are notes, and which are left out (templates
// folders, hidden folders, drawings).

import type { VaultFile } from './types';

/** Where Obsidian's core Templates plugin and the Templater plugin keep their folder setting. */
const TEMPLATE_FOLDER_SETTINGS = [
  { file: '.obsidian/templates.json', key: 'folder' },
  { file: '.obsidian/plugins/templater-obsidian/data.json', key: 'templates_folder' },
];

/** Folder names treated as template folders even without a setting. */
const DEFAULT_TEMPLATE_FOLDER = /^_?templates?$/i;

export function isMarkdown(path: string): boolean {
  return /\.md$/i.test(path) && !/\.excalidraw\.md$/i.test(path);
}

/** Whether the importer needs this file's text: notes, plus the settings that name the templates folder. */
export function shouldReadVaultFile(path: string): boolean {
  return isMarkdown(path) || TEMPLATE_FOLDER_SETTINGS.some((setting) => setting.file === path);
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

/** Why a markdown file isn't imported, or undefined if it is. */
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
