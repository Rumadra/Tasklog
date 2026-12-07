/** The ids among `ids` that belong to active users, so a team never lists a missing or signed-out account. */
export async function activeUserIds(db: D1Database, ids: readonly unknown[]): Promise<number[]> {
  const wanted = [...new Set(ids.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  if (wanted.length === 0) return [];
  // One bound parameter for the whole list: D1 allows 100 a statement.
  const { results } = await db
    .prepare("SELECT id FROM users WHERE status = 'active' AND id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(wanted))
    .all<{ id: number }>();
  return results.map((row) => row.id);
}

export async function teamExists(db: D1Database, teamId: number): Promise<boolean> {
  return !!(await db.prepare('SELECT id FROM teams WHERE id = ?').bind(teamId).first());
}
