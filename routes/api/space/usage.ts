import { defineHandler } from 'void';
import { requireAuth } from '#server/auth.ts';
import { apiContext } from '#server/context.ts';
import { json } from '#server/http.ts';

type CountRow = { c: number };

// Space capacity / usage stats
export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied } = requireAuth(c.get('currentUser'));
  if (denied) return denied;
  const [projCnt, issueCnt, commentCnt, wikiCnt, docCnt, userCnt, fileStats] = await Promise.all([
    env.DB.prepare('SELECT COUNT(*) as c FROM projects WHERE archived = 0').first<CountRow>(),
    env.DB.prepare('SELECT COUNT(*) as c FROM issues').first<CountRow>(),
    env.DB.prepare('SELECT COUNT(*) as c FROM issue_comments').first<CountRow>(),
    env.DB.prepare('SELECT COUNT(*) as c FROM wikis').first<CountRow>(),
    env.DB.prepare('SELECT COUNT(*) as c FROM documents')
      .first<CountRow>()
      .catch(() => ({ c: 0 })),
    env.DB.prepare('SELECT COUNT(*) as c FROM users').first<CountRow>(),
    env.DB.prepare('SELECT COUNT(*) as c, COALESCE(SUM(size_bytes), 0) as bytes FROM attachments WHERE is_folder = 0').first<
      CountRow & { bytes: number }
    >(),
  ]);
  return json({
    projects: projCnt?.c || 0,
    issues: issueCnt?.c || 0,
    comments: commentCnt?.c || 0,
    wikis: wikiCnt?.c || 0,
    documents: docCnt?.c || 0,
    users: userCnt?.c || 0,
    files: fileStats?.c || 0,
    storageBytes: fileStats?.bytes || 0,
    storageQuotaBytes: 10 * 1024 * 1024 * 1024, // 10GB Cloudflare R2 free tier
  });
});
