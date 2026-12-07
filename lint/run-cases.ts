import { describe, it } from 'node:test';
import { RuleTester } from 'oxlint/plugins-dev';
import { cases } from './cases.ts';
import plugin from './plugin.ts';

// RuleTester parses with an API only Node has, so `tests/unit/lint.test.ts` runs this file with `node --test`.
RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });
for (const name of Object.keys(cases) as (keyof typeof cases)[]) tester.run(name, plugin.rules[name], cases[name]);
