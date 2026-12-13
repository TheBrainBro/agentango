/** A name without Latin letters or numbers has no slug of its own, so it gets a random one. */
export function projectSlug(name: string): string {
  const slug = name.trim().toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-|-$/g, '');
  return slug || `project-${crypto.randomUUID().slice(0, 8)}`;
}
