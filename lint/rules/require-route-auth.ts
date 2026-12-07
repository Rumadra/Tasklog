import path from 'node:path';
import { contains, type Node, type Rule } from '../rule.ts';

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

interface Options {
  /** Functions that check the caller. A handler calls one of them, or a function of its file that does. */
  guards: string[];
  /** Route files, relative to the working directory, that answer anyone. */
  publicRoutes: string[];
}

type Identifier = Extract<Node, { type: 'Identifier' }>;

const rule: Rule = {
  meta: {
    type: 'problem',
    docs: { description: 'Every handler a route file exports checks the caller, or the file is listed as public.' },
    messages: {
      unguarded:
        '{{method}} answers without checking the caller. Call one of {{guards}} and return its `denied`, or list this file in `publicRoutes`.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          guards: { type: 'array', items: { type: 'string' } },
          publicRoutes: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
    ],
    defaultOptions: [{ guards: [], publicRoutes: [] }],
  },
  create(context) {
    const { guards, publicRoutes } = context.options[0] as unknown as Options;
    if (publicRoutes.includes(path.relative(context.cwd, context.filename))) return {};

    const locals = new Map<string, Node>();
    const exported: { id: Identifier; init: Node }[] = [];

    function checksCaller(node: Node, visited = new Set<Node>()): boolean {
      return contains(node, (inner) => {
        if (inner.type !== 'CallExpression' || inner.callee.type !== 'Identifier') return false;
        // A guard whose result is thrown away checks nothing.
        const user = inner.parent.type === 'AwaitExpression' ? inner.parent.parent : inner.parent;
        if (user.type === 'ExpressionStatement') return false;
        if (guards.includes(inner.callee.name)) return true;
        const local = locals.get(inner.callee.name);
        return !!local && !visited.has(local) && checksCaller(local, visited.add(local));
      });
    }

    return {
      FunctionDeclaration(node) {
        if (node.parent.type === 'Program' && node.id) locals.set(node.id.name, node);
      },
      VariableDeclarator(node) {
        const { id, init } = node;
        if (id.type !== 'Identifier' || !init) return;
        const declaredIn = node.parent.parent?.type;
        if (declaredIn === 'Program') locals.set(id.name, init);
        if (declaredIn === 'ExportNamedDeclaration' && METHODS.has(id.name)) exported.push({ id, init });
      },
      'Program:exit'() {
        for (const { id, init } of exported) {
          const named = init.type === 'Identifier' ? init.name : null;
          const handler = named === null ? init : locals.get(named);
          const guarded = (named !== null && guards.includes(named)) || (!!handler && checksCaller(handler));
          if (!guarded) context.report({ node: id, messageId: 'unguarded', data: { method: id.name, guards: guards.join(', ') } });
        }
      },
    };
  },
};

export default rule;
