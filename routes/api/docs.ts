import { defineHandler } from 'void';
import { renderDocs } from '../../spec/docs.ts';
import { VERSION } from '../../spec/version.ts';

// The API reference page. It holds nothing that depends on the caller.
export const GET = defineHandler(
  (c) =>
    new Response(renderDocs({ version: VERSION, origin: new URL(c.req.url).origin }), {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
    })
);
