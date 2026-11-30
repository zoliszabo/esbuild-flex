const assert = require('node:assert/strict');
const test = require('node:test');
const { success, withProject } = require('./helpers');

test('inline config validation and conflicting config sources reject and allow recovery', async () => {
    await withProject({ 'app.js': 'console.log(42)' }, async project => {
        await project.config(`groups: [{ entryPoints: ['app.js'], outfile: 'dist/file.js' }]`);
        const child = await project.api(`
            const config = { groups: [{ entryPoints: ['app.js'], outfile: 'dist/inline.js' }] };
            for (const watch of [false, true]) {
                await assert.rejects(build({ config, configFile: 'missing.cjs', watch }),
                    /Specify either config or configFile, not both/);
            }
            for (const invalidConfig of [null, {}, { groups: [] }]) {
                await assert.rejects(build({ config: invalidConfig }), /config.groups must be a non-empty array/);
            }
            await assert.rejects(build({ config: { groups: [{}] } }), /must have an 'entryPoints' property/);
            // Undefined fields from spread/default options do not conflict.
            await build({ config, configFile: undefined });
            await fs.access('dist/inline.js');
            await build({ config: undefined, configFile: './esbuild-flex.config.js' });
            await fs.access('dist/file.js');
        `);
        success(await child.done);
    });
});

for (const [name, files, config, expected] of [
    ['missing input', {}, `groups: [{ entryPoints: ['missing.js'], outfile: 'dist/app.js' }]`, /Could not resolve/],
    ['syntax error', { 'app.js': 'export const = ;' }, `groups: [{ entryPoints: ['app.js'], outfile: 'dist/app.js' }]`, /Expected|Unexpected/],
    ['invalid esbuild option', { 'app.js': 'console.log(42)' }, `groups: [{ entryPoints: ['app.js'], outfile: 'dist/app.js', unknownOption: true }]`, /Invalid option/],
]) {
    test(`${name} rejects the API without hanging and fails the CLI`, async () => {
        await withProject(files, async project => {
            await project.config(config);
            const child = await project.api(`
                let completed = false;
                const results = [];
                await assert.rejects(build({
                    onBuildEnd(group, result) { results.push(result); },
                    onAllBuildsComplete() { completed = true; }
                }), ${expected.toString()});
                assert.equal(completed, false);
                ${name === 'invalid esbuild option' ? '' : 'assert.equal(results.length, 1); assert.ok(results[0].errors.length > 0);'}
            `);
            success(await child.done);
            const result = await project.cli();
            assert.equal(result.signal, null, result.stderr);
            assert.equal(result.code, 1, result.stderr);
            assert.match(result.stderr, expected);
            assert.equal(await project.exists('dist/app.js'), false);
        });
    });
}

for (const callback of ['onBuildStart', 'onBuildEnd', 'onAllBuildsComplete']) {
    test(`rejected ${callback} callback rejects the API and releases its contexts`, async () => {
        await withProject({ 'app.js': 'console.log(42)' }, async project => {
            await project.config(`groups: [{ entryPoints: ['app.js'], outfile: 'dist/app.js' }]`);
            const child = await project.api(`
                await assert.rejects(build({
                    ${callback}: async () => { await delay(5); throw new Error('callback failed'); }
                }), /callback failed/);
            `);
            success(await child.done);
        });
    });
}

test('watch setup failure releases already-created contexts', async () => {
    await withProject({ 'app.js': 'console.log(42)' }, async project => {
        await project.config(`groups: [
            { entryPoints: ['app.js'], outfile: 'dist/first.js' },
            { entryPoints: ['app.js'], outfile: 'dist/second.js', unknownOption: true }
        ]`);
        const child = await project.api(`await assert.rejects(build({ watch: true }), /Invalid option/);`);
        success(await child.done);
    });
});

for (const [name, config, expected] of [
    ['missing config', null, /Config file not found/],
    ['malformed config', 'groups: [', /Invalid config file/],
    ['throwing config', `groups: (() => { throw new Error('config execution failed'); })()`, /config execution failed/],
    ['missing config dependency', `groups: require('./missing-dependency.cjs')`, /Cannot find module/],
    ['missing groups', '', /non-empty array/],
    ['non-array groups', 'groups: {}', /non-empty array/],
    ['empty groups', 'groups: []', /non-empty array/],
    ['missing entry points', 'groups: [{}]', /must have an 'entryPoints' property/],
    ['invalid entry points', `groups: [{ entryPoints: 'app.js' }]`, /must be an array or object/],
    ['empty entry point array', 'groups: [{ entryPoints: [] }]', /must not be empty/],
    ['empty entry point record', 'groups: [{ entryPoints: {} }]', /must not be empty/],
    ['unmatched tags', `groups: [{ entryPoints: ['app.js'], tags: ['dev'] }]`, /No groups found/],
]) {
    test(`${name} rejects the API, allows recovery, and fails the CLI`, async () => {
        await withProject({ 'app.js': 'console.log(42)' }, async project => {
            if (config !== null) await project.config(config);
            await project.config(`groups: [{ entryPoints: ['app.js'], outfile: 'dist/recovered.js' }]`, 'recovery.config.cjs');
            const options = name === 'unmatched tags' ? { tags: ['missing'] } : {};
            const child = await project.api(`
                await assert.rejects(build(${JSON.stringify(options)}), ${expected.toString()});
                await build({ configFile: './recovery.config.cjs' });
                await fs.access('dist/recovered.js');
            `);
            success(await child.done);
            const args = name === 'unmatched tags' ? ['--tags=missing'] : [];
            const result = await project.cli(args);
            assert.equal(result.signal, null, result.stderr);
            assert.equal(result.code, 1, result.stderr);
            assert.match(result.stderr, expected);
        });
    });
}

test('CLI reports conflicting verbosity', async () => {
    await withProject({}, async project => {
        const result = await project.cli(['--verbose', '--silent']);
        assert.equal(result.signal, null, result.stderr);
        assert.equal(result.code, 1, result.stderr);
        assert.match(result.stderr, /both --verbose AND --silent/);
    });
});

test('allowOverwrite:true is passed through to esbuild', async () => {
    const source = 'const originalValue = 42; console.log(originalValue);\n';
    await withProject({ 'app.js': source }, async project => {
        await project.config(`groups: [{ entryPoints: ['app.js'], outfile: 'app.js', allowOverwrite: true }]`);
        success(await project.cli());
        assert.notEqual(await project.read('app.js'), source);
        const result = await project.start(process.execPath, ['app.js']).done;
        success(result);
        assert.equal(result.stdout.trim(), '42');
    });
});
