const assert = require('node:assert/strict');
const test = require('node:test');
const { success, withProject } = require('./helpers');

test('inline config builds without a config file and supports defaults, overrides, and tags', async () => {
    await withProject({ 'app.ts': 'const value: number = 42; console.log(FLAVOR, value);' }, async project => {
        const child = await project.api(`
            const completed = await build({
                config: {
                    bundle: true,
                    define: { FLAVOR: '"global"' },
                    groups: [
                        { tags: ['selected'], entryPoints: ['app.ts'], outfile: 'dist/global.js' },
                        { tags: ['selected'], entryPoints: ['app.ts'], outfile: 'dist/override.js',
                          define: { FLAVOR: '"group"' } },
                        { tags: ['excluded'], entryPoints: ['missing.ts'], outfile: 'dist/excluded.js' }
                    ]
                },
                tags: ['selected'],
                onAllBuildsComplete(results) { assert.equal(results.length, 2); }
            });
            assert.equal(completed, undefined);
        `);
        success(await child.done);
        for (const [file, expected] of [['global', 'global 42'], ['override', 'group 42']]) {
            const result = await project.start(process.execPath, ['dist/' + file + '.js']).done;
            success(result);
            assert.equal(result.stdout.trim(), expected);
        }
        assert.equal(await project.exists('dist/excluded.js'), false);
    });
});

for (const absolute of [false, true]) {
    test(`API configFile selects a custom config using ${absolute ? 'an absolute' : 'a relative'} path`, async () => {
        await withProject({ 'app.js': 'console.log("selected")' }, async project => {
            await project.config(`groups: [{ entryPoints: ['app.js'], outfile: 'dist/default.js' }]`);
            await project.config(`groups: [{ name: 'selected', entryPoints: ['app.js'], outfile: 'dist/selected.js' }]`, 'custom.config.cjs');
            const configFile = absolute ? project.path('custom.config.cjs') : './custom.config.cjs';
            const child = await project.api(`
                await build({ configFile: ${JSON.stringify(configFile)}, onAllBuildsComplete(results) {
                    assert.equal(results.length, 1);
                    assert.equal(results[0].group.name, 'selected');
                } });
            `);
            success(await child.done);
            assert.equal(await project.exists('dist/default.js'), false);
            const result = await project.start(process.execPath, ['dist/selected.js']).done;
            success(result);
            assert.equal(result.stdout.trim(), 'selected');
        });
    });
}

test('builds multiple JS/TS and CSS groups with global defaults and group overrides', async () => {
    await withProject({
        'src/value.ts': 'export const value: number = 42;',
        'src/app.ts': 'import { value } from "./value"; console.log(FLAVOR, value);',
        'src/theme.css': '.example { color: #ffffff; padding: 0px; }',
    }, async project => {
        await project.config(`
            bundle: true, format: 'cjs', sourcemap: true,
            define: { FLAVOR: '"global"' },
            groups: [
                { name: 'default', entryPoints: ['src/app.ts'], outdir: 'dist/default' },
                { name: 'override', entryPoints: ['src/app.ts'], outdir: 'dist/override',
                  minify: false, sourcemap: false, define: { FLAVOR: '"group"' } },
                { name: 'css', entryPoints: ['src/theme.css'], outdir: 'dist/css' }
            ]
        `);
        success(await project.cli());
        const globalOutput = await project.start(process.execPath, ['dist/default/app.js']).done;
        const groupOutput = await project.start(process.execPath, ['dist/override/app.js']).done;
        success(globalOutput);
        success(groupOutput);
        assert.equal(globalOutput.stdout.trim(), 'global 42');
        assert.equal(groupOutput.stdout.trim(), 'group 42');
        assert.ok((await project.read('dist/override/app.js')).length > (await project.read('dist/default/app.js')).length);
        assert.ok(await project.exists('dist/default/app.js.map'));
        assert.equal(await project.exists('dist/override/app.js.map'), false);
        assert.ok((JSON.parse(await project.read('dist/default/app.js.map'))).sources.some(source => source.endsWith('app.ts')));
        assert.ok((await project.read('dist/css/theme.css')).trim().length > 0);
    });
});

test('supports entry point arrays, explicit pairs, records, globs, and output naming', async () => {
    await withProject({ 'src/a.js': 'console.log("a")', 'src/b.js': 'console.log("b")' }, async project => {
        await project.config(`
            groups: [
                { entryPoints: ['src/a.js'], outdir: 'dist/array' },
                { entryPoints: [{ in: 'src/a.js', out: 'named' }], outdir: 'dist/pairs' },
                { entryPoints: { renamed: 'src/b.js' }, outdir: 'dist/record' },
                { entryPoints: ['src/*.js'], outdir: 'dist/glob', entryNames: '[name]-built' }
            ]
        `);
        success(await project.cli());
        for (const output of ['array/a.js', 'pairs/named.js', 'record/renamed.js', 'glob/a-built.js', 'glob/b-built.js']) {
            assert.ok(await project.exists(`dist/${output}`), output);
        }
    });
});

test('CLI custom config and tags build only matching groups', async () => {
    await withProject({ 'app.js': 'console.log(42)' }, async project => {
        await project.config(`groups: [
            { name: 'selected', tags: ['dev', 'js'], entryPoints: ['app.js'], outfile: 'dist/selected.js' },
            { tags: ['production'], entryPoints: ['app.js'], outfile: 'dist/excluded.js' },
            { entryPoints: ['app.js'], outfile: 'dist/untagged.js' }
        ]`, 'custom.config.cjs');
        success(await project.cli(['--config=custom.config.cjs', '--tags=js,css']));
        assert.ok(await project.exists('dist/selected.js'));
        assert.equal(await project.exists('dist/excluded.js'), false);
        assert.equal(await project.exists('dist/untagged.js'), false);
    });
});

test('shared plugins and async callbacks run once per group, without mutating reusable inline config', async () => {
    await withProject({ 'app.js': 'import { value } from "virtual:value"; console.log(value)' }, async project => {
        await project.config(`
            bundle: true,
            plugins: [{
                name: 'virtual-source',
                setup(build) {
                    build.onResolve({ filter: /^virtual:/ }, args => ({ path: args.path, namespace: 'virtual' }));
                    build.onLoad({ filter: /.*/, namespace: 'virtual' }, () => ({ contents: 'export const value = 42' }));
                }
            }],
            groups: [
                { name: 'first', entryPoints: ['app.js'], outfile: 'dist/first.js' },
                { name: 'second', entryPoints: ['app.js'], outfile: 'dist/second.js' }
            ]
        `);
        const child = await project.api(`
            const config = require('./esbuild-flex.config.js');
            const events = [];
            await build({
                config,
                onBuildStart: async group => {
                    await delay(5);
                    events.push('start:' + group.name);
                },
                onBuildEnd: async (group, result) => {
                    await delay(5);
                    assert.equal(result.errors.length, 0);
                    assert.ok(result.metafile.outputs);
                    events.push('end:' + group.name);
                },
                onAllBuildsComplete: async results => {
                    await delay(5);
                    assert.deepEqual(results.map(item => item.group.name), ['first', 'second']);
                    assert.ok(results.every(item => item.result.errors.length === 0));
                    events.push('all');
                }
            });
            assert.deepEqual(events, ['start:first', 'end:first', 'start:second', 'end:second', 'all']);
            assert.equal(config.plugins.length, 1);
            // The same inline config must remain usable on subsequent builds.
            await build({ config });
            assert.equal(config.plugins.length, 1);
        `);
        success(await child.done);
        const output = await project.start(process.execPath, ['dist/second.js']).done;
        success(output);
        assert.equal(output.stdout.trim(), '42');
    });
});

test('write:false returns output files to callbacks and metafile:false uses fallback logging', async () => {
    await withProject({ 'app.js': 'console.log(42)' }, async project => {
        await project.config(`write: false, metafile: false,
            groups: [{ entryPoints: { app: 'app.js' }, outdir: 'dist' }]`);
        const child = await project.api(`
            const messages = [];
            logging.setLogger({ log: text => messages.push(text), info() {}, warn() {}, error() {} });
            logging.setLoggerVerbosity(logging.VERBOSITY_VERBOSE);
            await build({ onBuildEnd(group, result) {
                assert.equal(result.metafile, undefined);
                assert.equal(result.outputFiles.length, 1);
                assert.match(result.outputFiles[0].text, /console.log\\(42\\)/);
            } });
            assert.ok(messages.some(message => message && message.includes('Built 1 entry point(s)')));
        `);
        success(await child.done);
        assert.equal(await project.exists('dist'), false);
    });
});

test('warnings reach callbacks and CLI logging respects verbosity', async () => {
    await withProject({ 'app.js': 'console.log(42)' }, async project => {
        await project.config(`
            plugins: [{ name: 'warning-fixture', setup(build) {
                build.onStart(() => ({ warnings: [{ text: 'compatibility-warning' }] }));
            } }],
            groups: [{ name: 'warning group', entryPoints: ['app.js'], outfile: 'dist/app.js' }]
        `);
        const child = await project.api(`
            await build({ onBuildEnd(group, result) {
                assert.equal(result.warnings.length, 1);
                assert.equal(result.warnings[0].text, 'compatibility-warning');
            } });
        `);
        success(await child.done);
        for (const mode of ['normal', 'silent', 'verbose']) {
            const result = await project.cli(mode === 'normal' ? [] : ['--' + mode]);
            success(result);
            assert.match(result.stderr, /Build completed.*with warning/);
            if (mode === 'verbose') {
                assert.match(result.stderr, /compatibility-warning/);
                assert.match(result.stdout, /dist[\\/]app\.js/);
            } else {
                assert.doesNotMatch(result.stderr, /compatibility-warning/);
                assert.doesNotMatch(result.stdout, /dist[\\/]app\.js/);
            }
        }
    });
});
