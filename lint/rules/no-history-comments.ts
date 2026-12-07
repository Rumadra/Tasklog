import type { Rule } from '../rule.ts';

// Words that tell how the code came to be instead of what it does now.
const HISTORY =
  /\b(legacy|formerly|(migrated|ported) from|before the (migration|rewrite|refactor)|old (implementation|version|router|code|behaviou?r))\b|以前は|旧実装|移行前|元々は|かつては|から移行|に変更した|を修正した/i;

const rule: Rule = {
  meta: {
    type: 'suggestion',
    docs: { description: 'Comments state what the code does now; how it got there belongs in the pull request.' },
    messages: {
      history: 'This comment tells the history ("{{word}}"). Say what the code guarantees now, and move the history to the pull request.',
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const word = HISTORY.exec(comment.value)?.[0];
          if (word) context.report({ node: comment, messageId: 'history', data: { word } });
        }
      },
    };
  },
};

export default rule;
