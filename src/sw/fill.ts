// Build time only (vite.config.ts). No node:* imports: src/ is typechecked without Node types.

/** The worker script with its build's file list and version filled in. */
export function fillServiceWorker(template: string, files: string[], version: string): string {
  // Function replacers, so a `$&` in a file name is inserted literally.
  return template.replaceAll('__VERSION__', () => version).replaceAll('__FILES__', () => JSON.stringify(files))
}

/** FNV-1a 32-bit over every part in order, as 8 hex digits: any changed name or content gives a new version. */
export function versionOf(parts: (string | Uint8Array)[]): string {
  let hash = 0x811c9dc5
  const mix = (n: number) => { hash = Math.imul(hash ^ n, 0x01000193) }
  for (const part of parts) {
    if (typeof part === 'string') for (let i = 0; i < part.length; i++) mix(part.charCodeAt(i))
    else for (const byte of part) mix(byte)
    mix(0x10000) // part boundary, outside the range of a code unit or byte
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}
