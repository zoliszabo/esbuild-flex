const assert = require('node:assert/strict');
const test = require('node:test');
const { success, withProject } = require('./helpers');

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

for (const [name, config, args, expected] of [
    ['missing config', null, [], /Config file not found/],
    ['empty groups', 'groups: []', [], /non-empty array/],
    ['empty entry points', 'groups: [{ entryPoints: [] }]', [], /must not be empty/],
    ['unmatched tags', `groups: [{ entryPoints: ['app.js'], tags: ['dev'] }]`, ['--tags=missing'], /No groups found/],
    ['conflicting verbosity', null, ['--verbose', '--silent'], /both --verbose AND --silent/],
]) {
    test(`CLI reports ${name}`, async () => {
        await withProject({}, async project => {
            if (config) await project.config(config);
            const result = await project.cli(args);
            assert.equal(result.signal, null, result.stderr);
            assert.equal(result.code, 1, result.stderr);
            assert.match(result.stderr, expected);
        });
    });
}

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
