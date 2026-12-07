// Preloaded with `node --import` to stand in for the Backlog API: one issue with 250 comments, an affected
// version but no milestone, and a wiki list the API key may not read.
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const comments = Array.from({ length: 250 }, (_, i) => ({
  id: i + 1,
  content: `comment ${i + 1}`,
  createdUser: { name: 'Stub' },
  created: '2026-01-02T03:04:05Z',
}));

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  const path = url.pathname.replace('/api/v2', '');
  if (path === '/projects/STUB') return json({ id: 7, projectKey: 'STUB', name: 'Stub project' });
  if (/^\/projects\/STUB\/(issueTypes|statuses|categories|versions)$/.test(path)) return json([]);
  if (path === '/wikis') return json({ errors: [{ message: 'No permission' }] }, 403);
  if (path === '/issues') {
    if (url.searchParams.get('offset') !== '0') return json([]);
    return json([
      {
        id: 100,
        keyId: 1,
        issueKey: 'STUB-1',
        summary: 'Only issue',
        milestone: [],
        versions: [{ name: 'v1.0' }],
        created: '2026-01-01T00:00:00Z',
      },
    ]);
  }
  if (path === '/issues/100/comments') {
    const minId = Number(url.searchParams.get('minId') ?? 0);
    return json(comments.filter((c) => c.id >= minId).slice(0, 100));
  }
  return json({ errors: [{ message: `Unexpected request: ${path}` }] }, 404);
};
