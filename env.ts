import { defineEnv, string } from 'void/env';

export default defineEnv({
  GITHUB_TOKEN: string().optional(),
  GITHUB_WEBHOOK_SECRET: string().optional(),
  RESEND_API_KEY: string().optional(),
});
