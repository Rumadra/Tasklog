import { noFeatureFlagEnv, noUnusedEnv } from './rules/env.ts';
import noEmojiOrEmDash from './rules/no-emoji-or-em-dash.ts';
import noHistoryComments from './rules/no-history-comments.ts';
import noRepeatedStatements from './rules/no-repeated-statements.ts';
import noSilentCatch from './rules/no-silent-catch.ts';
import requireRouteAuth from './rules/require-route-auth.ts';
import useRouteGuard from './rules/use-route-guard.ts';

export default {
  meta: { name: 'tasklog' },
  rules: {
    'no-emoji-or-em-dash': noEmojiOrEmDash,
    'no-feature-flag-env': noFeatureFlagEnv,
    'no-history-comments': noHistoryComments,
    'no-repeated-statements': noRepeatedStatements,
    'no-silent-catch': noSilentCatch,
    'no-unused-env': noUnusedEnv,
    'require-route-auth': requireRouteAuth,
    'use-route-guard': useRouteGuard,
  },
};
