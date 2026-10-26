// Reading a folder the user chose in the browser.

import type { VaultFile, VaultImage } from './types';
import { imageType, shouldReadVaultFile } from './vaultFiles';

/** The parts of a File that reading a chosen folder needs. */
export type FolderFile = Blob & Pick<File, 'webkitRelativePath' | 'lastModified'>;

/**
 * Reads the files of a folder chosen with `<input type="file" webkitdirectory>`.
 * Their paths start with the folder's name, which becomes the campaign name
 * and is removed from the paths. Images aren't read, only kept, since a
 * File is already a Blob.
 */
export async function readVaultFolder(
  files: readonly FolderFile[],
): Promise<{ name: string; files: VaultFile[]; images: VaultImage[] }> {
  const vaultFiles: VaultFile[] = [];
  const images: VaultImage[] = [];
  let name = '';
  for (const file of files) {
    const [folder = '', ...rest] = file.webkitRelativePath.split('/');
    name ||= folder;
    const path = rest.join('/');
    if (shouldReadVaultFile(path)) vaultFiles.push({ path, text: await file.text(), modifiedAt: file.lastModified });
    else if (imageType(path)) images.push({ path, blob: file, modifiedAt: file.lastModified });
  }
  return { name, files: vaultFiles, images };
}
