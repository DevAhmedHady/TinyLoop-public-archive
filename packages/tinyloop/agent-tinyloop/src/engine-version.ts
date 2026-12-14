import cli from 'tinyloop/package.json' with { type: 'json' }

/** Release of the TinyLoop CLI package (packages/tinyloop/cli) whose engine this plugin runs. */
export const ENGINE_VERSION: string = cli.version
