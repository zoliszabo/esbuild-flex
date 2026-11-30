import { build, FlexConfig, FlexGroup, BuildApiOptions } from '../../esbuild-flex.config';
// @ts-expect-error the package does not export a default configuration
import defaultConfig from '../../esbuild-flex.config';
import { BuildOptions } from 'esbuild';

const options: BuildOptions = { bundle: true, minify: true, sourcemap: 'external' };
const group: FlexGroup = {
    ...options,
    name: 'app',
    tags: ['dev'],
    entryPoints: ['src/app.ts'],
    outdir: 'dist',
    plugins: [{
        name: 'typed-plugin',
        setup(context) {
            context.onEnd(result => {
                const errors: string[] = result.errors.map(error => error.text);
                void errors;
            });
        },
    }],
};
const config: FlexConfig = {
    ...options,
    groups: [group, { entryPoints: [{ in: 'src/app.ts', out: 'app' }] }, { entryPoints: { app: 'src/app.ts' } }],
};
const apiOptions: BuildApiOptions = {
    configFile: 'custom.config.cjs',
    watch: true,
    tags: ['dev'],
    async onBuildStart(group) { const name: string | undefined = group.name; void name; },
    async onBuildEnd(group, result) { const name = group.name; const errors = result.errors; void [name, errors]; },
    async onAllBuildsComplete(results) { results.forEach(({ group, result }) => { void [group.tags, result.metafile]; }); },
};
const result: Promise<void> = build(apiOptions);
const inlineOptions: BuildApiOptions = { config, tags: ['dev'] };
const inlineResult: Promise<void> = build(inlineOptions);
void [result, inlineResult, defaultConfig];

// Ensure declaration checking is active and still rejects invalid consumer options.
// @ts-expect-error tags must be an array
const invalidGroup: FlexGroup = { entryPoints: ['app.js'], tags: 'dev' };
// @ts-expect-error unknown options must not be accepted
const invalidConfig: FlexConfig = { groups: [group], unknownOption: true };
// @ts-expect-error configFile must be a string
const invalidConfigFile: BuildApiOptions = { configFile: 42 };
// @ts-expect-error configPath is not a supported option
const invalidConfigPath: BuildApiOptions = { configPath: 'custom.config.cjs' };
// @ts-expect-error inline config must include groups
const invalidInlineConfig: BuildApiOptions = { config: { minify: true } };
void [invalidGroup, invalidConfig, invalidConfigFile, invalidConfigPath, invalidInlineConfig];
