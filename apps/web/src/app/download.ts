/** Save a file to the gardener's device (no server involved). */
export function downloadBlob(name: string, blob: Blob): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export const downloadText = (name: string, text: string, type = 'application/json') =>
  downloadBlob(name, new Blob([text], { type }));

/** Copy text; falls back to selecting a field so the gardener can copy it by hand. */
export async function copyText(
  text: string,
  fallback?: HTMLTextAreaElement | null,
): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (fallback) {
      fallback.focus();
      fallback.select();
      try {
        return document.execCommand('copy');
      } catch {
        return false;
      }
    }
    return false;
  }
}
