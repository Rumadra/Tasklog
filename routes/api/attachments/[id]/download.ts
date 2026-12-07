import { defineHandler } from 'void';
import { apiContext } from '#server/context.ts';
import { requireAttachment } from '#server/files.ts';
import { error } from '#server/http.ts';

/** Types a browser shows from the app's own origin without running anything the uploader wrote. */
const SHOWN_INLINE = /^(image\/(png|jpeg|gif|webp|avif|bmp)|application\/pdf|text\/plain|(audio|video)\/[\w.+-]+)$/;

// Download attachment
export const GET = defineHandler(async (c) => {
  const { env } = apiContext(c);
  const { denied, att } = await requireAttachment(c);
  if (denied) return denied;
  if (att.is_folder) return error('ファイルが見つかりません', 404);

  const obj = await env.STORAGE.get(att.r2_key!);
  if (!obj) return error('ストレージ上にファイルが見つかりません', 404);

  const contentType = att.content_type || 'application/octet-stream';
  const inline =
    new URL(c.req.url).searchParams.get('download') !== '1' && SHOWN_INLINE.test(contentType.split(';')[0].trim().toLowerCase());
  const headers = new Headers();
  headers.set('Content-Type', contentType);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(att.filename)}`);
  // The uploader chooses the type. HTML or SVG opened as a page of this origin would run its scripts with the reader's session.
  if (!inline) headers.set('Content-Security-Policy', "sandbox; default-src 'none'");
  return new Response(obj.body, { headers });
});
