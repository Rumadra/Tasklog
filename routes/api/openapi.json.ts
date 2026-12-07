import { defineHandler } from 'void';
import { json } from '#server/http.ts';
import { buildOpenApi } from '../../spec/openapi.ts';
import { VERSION } from '../../spec/version.ts';

// The machine-readable description of this API. It holds nothing that depends on the caller.
export const GET = defineHandler((c) =>
  json(buildOpenApi({ version: VERSION, serverUrl: new URL(c.req.url).origin }), 200, { 'Cache-Control': 'public, max-age=300' })
);
