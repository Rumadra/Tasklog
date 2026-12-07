import manifest from '../package.json' with { type: 'json' };

/** The version of this Tasklog build, reported by the OpenAPI document, the CLI and the MCP server. */
export const VERSION: string = manifest.version;
