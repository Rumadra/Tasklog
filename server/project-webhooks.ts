export const DEFAULT_EVENTS = [
  'issue.created',
  'issue.updated',
  'issue.commented',
  'issue.deleted',
  'wiki.created',
  'wiki.updated',
  'file.uploaded',
];

export function isValidHttpUrl(str: string): boolean {
  try {
    const u = new URL(str);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}
