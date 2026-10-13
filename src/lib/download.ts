/** Saves a file to the user's downloads folder (or asks where, depending on the browser). */
export function downloadFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Give the browser time to start the download before the URL is freed.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
