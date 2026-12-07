import { UsageError } from '../../spec/client.ts';

export interface FlagSpec {
  /** The long name without the dashes, in kebab-case. */
  name: string;
  /** One-letter alias. */
  short?: string;
  /** Takes no value: `--name` is true and `--no-name` is false. */
  boolean?: boolean;
}

export interface Parsed {
  /** Every value given for a flag, in order, under the flag's long name. */
  flags: Map<string, (string | boolean)[]>;
  positionals: string[];
}

/**
 * Splits command-line arguments into flags and positionals. A flag is written `--name value`,
 * `--name=value` or `-n value`, and `_` in a name reads as `-`. Everything after `--` is positional.
 */
export function parseArgs(argv: readonly string[], specs: readonly FlagSpec[]): Parsed {
  const flags = new Map<string, (string | boolean)[]>();
  const positionals: string[] = [];
  const add = (name: string, value: string | boolean) => flags.set(name, [...(flags.get(name) ?? []), value]);

  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (token === '--') {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (!token.startsWith('-') || token === '-') {
      positionals.push(token);
      continue;
    }

    const equals = token.indexOf('=');
    const written = equals === -1 ? token : token.slice(0, equals);
    const inline = equals === -1 ? undefined : token.slice(equals + 1);
    const long = written.startsWith('--') ? written.slice(2).replaceAll('_', '-') : null;
    const spec = specs.find((candidate) => (long === null ? candidate.short === written.slice(1) : candidate.name === long));
    if (!spec) {
      const negated = long?.startsWith('no-')
        ? specs.find((candidate) => candidate.boolean && candidate.name === long.slice(3))
        : undefined;
      if (!negated || inline !== undefined) throw new UsageError(`不明なオプションです: ${written}`);
      add(negated.name, false);
      continue;
    }
    if (spec.boolean) {
      add(spec.name, inline ?? true);
      continue;
    }
    if (inline === undefined && index + 1 >= argv.length) throw new UsageError(`${written} には値が必要です`);
    add(spec.name, inline ?? argv[++index]);
  }
  return { flags, positionals };
}

/** The last value given for a flag that takes one. */
export function flagValue(parsed: Parsed, name: string): string | undefined {
  const value = parsed.flags.get(name)?.at(-1);
  return value === undefined ? undefined : String(value);
}

/** Whether a boolean flag is on. */
export function flagOn(parsed: Parsed, name: string): boolean {
  const value = parsed.flags.get(name)?.at(-1);
  return value === true || value === 'true' || value === '1';
}
