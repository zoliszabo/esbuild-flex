const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createRequire } = require('node:module');
const test = require('node:test');
const { root, success, withProject } = require('./helpers');

// This suite intentionally uses the registry. Keep it separate from npm test.
test('packed package installs and builds normally and without optional dependencies', async () => {
    const npmCli = process.env.npm_execpath;
    assert.ok(npmCli, 'Run this suite with npm run test:package');
    const name = require('../package.json').name;
    const esbuildVersion = require('esbuild/package.json').version;

    await withProject({}, async packing => {
        const packed = await packing.start(process.execPath, [
            npmCli, 'pack', root, '--json', '--pack-destination', packing.directory,
        ], { timeout: 120000 }).done;
        success(packed);
        const [metadata] = JSON.parse(packed.stdout);
        const packedFiles = new Set(metadata.files.map(file => file.path));
        const rootFiles = new Set(['package.json', 'README.md', 'LICENSE', 'esbuild-flex.config.d.ts']);
        for (const filename of [...rootFiles, 'src/index.js', 'src/cli.js', 'src/logger.d.ts']) {
            assert.ok(packedFiles.has(filename), `Package is missing ${filename}`);
        }
        for (const filename of packedFiles) {
            assert.ok(rootFiles.has(filename) || filename.startsWith('src/'),
                `Package contains an unexpected file: ${filename}`);
        }
        const tarball = packing.path(metadata.filename);

        for (const omitOptional of [false, true]) {
            await withProject({
                'package.json': JSON.stringify({
                    name: 'esbuild-flex-consumer', version: '1.0.0', private: true,
                    scripts: { smoke: 'esbuild-flex && node smoke.cjs' },
                    dependencies: { [name]: `file:${tarball}` },
                    // Test a candidate version even while the published range excludes it.
                    overrides: { esbuild: esbuildVersion },
                }),
                'app.ts': 'const value: number = 42; console.log(value);',
                'esbuild-flex.config.js': `module.exports = {
                    groups: [{ entryPoints: ['app.ts'], outfile: 'dist/cli.js', bundle: true }]
                };`,
                'api.config.cjs': `module.exports = {
                    groups: [{ entryPoints: ['app.ts'], outfile: 'dist/api.js', bundle: true }]
                };`,
                'smoke.cjs': `
                    const assert = require('node:assert/strict');
                    const api = require(${JSON.stringify(name)});
                    assert.equal(typeof api.build, 'function');
                    assert.equal('default' in api, false);
                    const { build } = api;
                    async function smoke() {
                        await build({ configFile: './api.config.cjs', onAllBuildsComplete(results) {
                            assert.equal(results.length, 1);
                            assert.equal(results[0].result.errors.length, 0);
                        } });
                        await build({ config: {
                            groups: [{ entryPoints: ['app.ts'], outfile: 'dist/inline.js', bundle: true }]
                        } });
                        const watcher = await build({ watch: true, config: {
                            groups: [{ entryPoints: ['app.ts'], outfile: 'dist/watch.js', bundle: true }]
                        } });
                        await watcher.dispose();
                    }
                    smoke().catch(error => { console.error(error); process.exitCode = 1; });
                `,
            }, async consumer => {
                const installed = await consumer.start(process.execPath, [
                    npmCli, 'install', '--no-package-lock', '--no-audit', '--no-fund',
                    ...(omitOptional ? ['--omit=optional'] : []),
                ], { timeout: 120000 }).done;
                success(installed);
                const consumerRequire = createRequire(consumer.path('package.json'));
                const wrapperRequire = createRequire(consumerRequire.resolve(name));
                assert.equal(wrapperRequire('esbuild/package.json').version, esbuildVersion);
                success(await consumer.start(process.execPath, [npmCli, 'run', 'smoke'], { timeout: 30000 }).done);
                for (const filename of ['dist/cli.js', 'dist/api.js', 'dist/inline.js']) {
                    const output = await consumer.start(process.execPath, [filename]).done;
                    success(output);
                    assert.equal(output.stdout.trim(), '42');
                }

                // Compile against the declarations that actually shipped in the tarball.
                const fixture = await fs.readFile(path.join(__dirname, 'fixtures/types.ts'), 'utf8');
                await consumer.write('types.ts', fixture.replaceAll('../../esbuild-flex.config', name));
                success(await consumer.start(process.execPath, [
                    require.resolve('typescript/bin/tsc'),
                    '--noEmit', '--strict', '--target', 'es2020', '--module', 'commonjs', 'types.ts',
                ]).done);
            });
        }
    });
});
