import { describe, it } from 'bun:test';
import assert from 'node:assert/strict';

/** The name the dashboard's activity list shows as the one who acted. */
async function shownActor(activity: Record<string, unknown>): Promise<string | undefined> {
  // A computed path keeps the root type check out of the client code, which has its own tsconfig with the DOM types.
  const modulePath = '../../src/views/dashboard.ts';
  const { renderActivityList } = await import(modulePath);
  const html: string = renderActivityList([{ id: 1, created_at: '2024-03-01 10:00:00', project_key: 'TASK', content: {}, ...activity }]);
  return html.match(/class="activity-sentence">\s*<strong>([^<]*)<\/strong>/)?.[1];
}

describe('the actor of a dashboard activity', () => {
  it('is the user when the activity has one', async () => {
    assert.equal(await shownActor({ type: 3, user_name: '佐藤 花子' }), '佐藤 花子');
  });

  it('is GitHub for what a GitHub webhook did, and an unknown user for any other activity whose user is gone', async () => {
    assert.equal(await shownActor({ type: 12, user_name: null, content: { repo: 'acme/app' } }), 'GitHub');
    assert.equal(await shownActor({ type: 2, user_name: null, content: { via: 'github' } }), 'GitHub');
    assert.equal(await shownActor({ type: 3, user_name: null }), '不明なユーザー');
  });
});
