import { contains, type Node, type Rule } from '../rule.ts';

interface Options {
  /** Lookup function to the guard that runs it after the sign-in check and answers the 404. */
  lookups: Record<string, string>;
}

const rule: Rule = {
  meta: {
    type: 'suggestion',
    docs: { description: 'A handler gets the record its `:key` segment names from the shared guard instead of repeating the guard.' },
    messages: {
      handRolled:
        'This looks up the record of the `:key` segment by hand. `{{guard}}(c)` does that after the sign-in check and answers the 404.',
    },
    schema: [
      {
        type: 'object',
        properties: { lookups: { type: 'object', additionalProperties: { type: 'string' } } },
        additionalProperties: false,
      },
    ],
    defaultOptions: [{ lookups: {} }],
  },
  create(context) {
    const { lookups } = context.options[0] as unknown as Options;
    const { sourceCode } = context;
    const isKeyParam = (node: Node) => node.type === 'CallExpression' && /^rawParam\(\w+, 'key'\)$/.test(sourceCode.getText(node));

    /** What the constant `name`, as seen from `from`, was initialised with. */
    function initializerOf(name: string, from: Node): Node | null {
      for (let scope: ReturnType<typeof sourceCode.getScope> | null = sourceCode.getScope(from); scope; scope = scope.upper) {
        const declarator = scope.variables.find((variable) => variable.name === name)?.defs[0]?.node;
        if (declarator) return declarator.type === 'VariableDeclarator' ? declarator.init : null;
      }
      return null;
    }

    return {
      CallExpression(node) {
        if (node.callee.type !== 'Identifier') return;
        const guard = lookups[node.callee.name];
        if (!guard) return;
        // The key reaches the lookup directly or through a constant that holds it.
        const takesKey = node.arguments.some((argument) => {
          const value = argument.type === 'Identifier' ? initializerOf(argument.name, node) : argument;
          return value !== null && contains(value, isKeyParam);
        });
        if (takesKey) context.report({ node, messageId: 'handRolled', data: { guard } });
      },
    };
  },
};

export default rule;
