import type { Rule } from '../rule.ts';

// The copyright, registered and trademark signs are pictographic to Unicode but are ordinary text.
const BANNED = /[\u2014\u2015]|(?![\u00A9\u00AE\u2122])\p{Extended_Pictographic}/gu;

const rule: Rule = {
  meta: {
    type: 'suggestion',
    docs: { description: 'No emoji and no em dash in code, comments or displayed text.' },
    messages: {
      emoji: 'Emoji "{{char}}" in the source. Use words, or an icon from the icon set.',
      dash: 'Em dash in the source. Use a comma, a colon or a hyphen.',
    },
  },
  create(context) {
    const { sourceCode } = context;
    return {
      Program() {
        for (const match of sourceCode.text.matchAll(BANNED)) {
          const char = match[0];
          const loc = { start: sourceCode.getLocFromIndex(match.index), end: sourceCode.getLocFromIndex(match.index + char.length) };
          context.report({ loc, messageId: /[\u2014\u2015]/.test(char) ? 'dash' : 'emoji', data: { char } });
        }
      },
    };
  },
};

export default rule;
