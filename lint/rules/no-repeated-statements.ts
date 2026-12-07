import type { Node, Rule } from '../rule.ts';

const rule: Rule = {
  meta: {
    type: 'suggestion',
    docs: { description: 'A run of statements appears once per file; a second copy becomes a function.' },
    messages: {
      repeated: 'These {{count}} statements repeat the ones at line {{line}}. Move them into one function that both places call.',
    },
    schema: [{ type: 'object', properties: { min: { type: 'integer', minimum: 2 } }, additionalProperties: false }],
    defaultOptions: [{ min: 5 }],
  },
  create(context) {
    const { min } = context.options[0] as { min: number };
    const { sourceCode } = context;
    const firstLineOf = new Map<string, number>();

    function check(statements: Node[]) {
      const texts = statements.map((statement) => sourceCode.getText(statement).replace(/\s+/g, ' '));
      let reportedUntil = -1;
      for (let i = 0; i + min <= statements.length; i++) {
        const run = texts.slice(i, i + min).join('\n');
        const line = firstLineOf.get(run);
        if (line === undefined) {
          firstLineOf.set(run, sourceCode.getLoc(statements[i]).start.line);
        } else if (i > reportedUntil) {
          context.report({ node: statements[i], messageId: 'repeated', data: { count: min, line } });
          reportedUntil = i + min - 1;
        }
      }
    }

    return {
      Program: (node) => check(node.body),
      BlockStatement: (node) => check(node.body),
    };
  },
};

export default rule;
