import { defineEmail, parseEmail, ParseEmailError } from 'void/email';
import { handleInboundEmail, inboundFromParsed } from '#server/inbound-email.ts';
import type { Env } from '#server/types.ts';

export default defineEmail(async (message, env, ctx) => {
  let parsed;
  try {
    parsed = await parseEmail(message);
  } catch (err) {
    if (!(err instanceof ParseEmailError)) throw err;
    console.error(`Inbound mail from ${message.from} was not readable: ${err.code} ${err.message}`);
    message.setReject('Tasklog could not read this message.');
    return;
  }
  const outcome = await handleInboundEmail(inboundFromParsed(message, parsed), env as Env, ctx);
  if ('refused' in outcome) {
    console.warn(`Inbound mail from ${message.from} to ${message.to} was refused: ${outcome.refused}`);
    // One answer for every refusal, so a stranger cannot learn which projects or users exist.
    message.setReject('Tasklog takes mail for a project only from the registered address of one of its members.');
  }
});
