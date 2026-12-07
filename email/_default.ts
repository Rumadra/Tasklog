import { defineEmail } from 'void/email';
import { handleInboundEmail } from '#server/inbound-email.ts';
import type { Env } from '#server/types.ts';

export default defineEmail((message, env, ctx) => handleInboundEmail(message, env as Env, ctx));
