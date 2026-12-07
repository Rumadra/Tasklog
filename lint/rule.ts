import type { RuleTester } from 'oxlint/plugins-dev';

/** oxlint exports the plugin API types only through `RuleTester`. */
export type Rule = Parameters<RuleTester['run']>[1];

type Visitor = ReturnType<NonNullable<Rule['create']>>;

/** Any node of the syntax tree. */
export type Node = Parameters<NonNullable<Visitor['CatchClause']>>[0]['parent'];

/** Whether `test` holds for `node` or anything below it. */
export function contains(node: Node, test: (node: Node) => boolean): boolean {
  if (test(node)) return true;
  return Object.entries(node).some(
    ([key, value]) => key !== 'parent' && [value].flat().some((child) => isNode(child) && contains(child, test))
  );
}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string';
}
