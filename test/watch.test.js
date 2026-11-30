const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const { root, success, withProject } = require('./helpers');

test('inline watch builds initially, rebuilds dependencies, and recovers from errors', async () => {
    await withProject({
        'app.js': 'import { value } from "./value.js"; console.log(value)',
        'value.js': 'export const value = "initial";',
        'static.js': 'console.log("unchanged")',
    }, async project => {
        const child = await project.api(`
            const watcher = await build({
                config: { bundle: true, groups: [
                    { name: 'app', entryPoints: ['app.js'], outfile: 'dist/app.js' },
                    { name: 'static', entryPoints: ['static.js'], outfile: 'dist/static.js' }
                ] },
                watch: true,
                onBuildStart: async group => {
                    await delay(5);
                    process.send({ event: 'start', group: group.name });
                },
                onBuildEnd: async (group, result) => {
                    await delay(5);
                    process.send({ event: 'end', group: group.name, errors: result.errors.length });
                },
                onAllBuildsComplete() { process.send({ event: 'all' }); }
            });
            process.on('message', async message => {
                if (message === 'dispose') {
                    await Promise.all([watcher.dispose(), watcher.dispose()]);
                    await watcher.dispose();
                    process.send({ event: 'disposed' });
                    process.disconnect();
                }
            });
            process.send({ event: 'watching' });
        `, { ipc: true, timeout: 45000 });
        const ends = () => child.messages.filter(message => message.event === 'end');
        await child.waitFor(() => ends().length >= 2 && child.messages.some(message => message.event === 'watching'));
        assert.ok(ends().every(message => message.errors === 0));
        assert.match(await project.read('dist/app.js'), /initial/);
        const staticOutput = await project.read('dist/static.js');

        await project.write('value.js', 'export const value = "updated";');
        await child.waitFor(() => ends().length >= 3);
        assert.equal(ends()[2].group, 'app');
        assert.equal(ends()[2].errors, 0);
        assert.match(await project.read('dist/app.js'), /updated/);

        await project.write('value.js', 'export const = ;');
        await child.waitFor(() => ends().length >= 4);
        assert.equal(ends()[3].group, 'app');
        assert.ok(ends()[3].errors > 0);

        await project.write('value.js', 'export const value = "recovered";');
        await child.waitFor(() => ends().length >= 5);
        assert.equal(ends()[4].group, 'app');
        assert.equal(ends()[4].errors, 0);
        assert.match(await project.read('dist/app.js'), /recovered/);
        assert.equal(await project.read('dist/static.js'), staticOutput);
        assert.equal(ends().filter(message => message.group === 'static').length, 1);
        assert.equal(child.messages.filter(message => message.event === 'start').length, ends().length);
        assert.equal(child.messages.some(message => message.event === 'all'), false);
        const result = await project.start(process.execPath, ['dist/app.js']).done;
        success(result);
        assert.equal(result.stdout.trim(), 'recovered');

        child.child.send('dispose');
        await child.waitFor(() => child.messages.some(message => message.event === 'disposed'));
        success(await child.done);
        await project.write('value.js', 'export const value = "after disposal";');
        await project.write('static.js', 'console.log("after disposal")');
        assert.match(await project.read('dist/app.js'), /recovered/);
        assert.equal(await project.read('dist/static.js'), staticOutput);
    });
});

test('watch disposal waits for an active asynchronous callback to finish', async () => {
    await withProject({ 'app.js': 'console.log(42)' }, async project => {
        const child = await project.api(`
            let signalStarted;
            const started = new Promise(resolve => { signalStarted = resolve; });
            let release;
            const gate = new Promise(resolve => { release = resolve; });
            let callbackFinished = false;
            const watcher = await build({
                config: { groups: [{ entryPoints: ['app.js'], outfile: 'dist/app.js' }] },
                watch: true,
                async onBuildEnd() {
                    signalStarted();
                    await gate;
                    callbackFinished = true;
                }
            });
            await started;
            const disposed = watcher.dispose().then(() => {
                assert.equal(callbackFinished, true);
            });
            release();
            await disposed;
            await fs.access('dist/app.js');
        `);
        success(await child.done);
    });
});

test('CLI --watch honors tags and rebuilds selected inputs', async () => {
    await withProject({ 'app.js': 'console.log("initial")' }, async project => {
        await project.config(`groups: [
            { tags: ['dev'], entryPoints: ['app.js'], outfile: 'dist/selected.js' },
            { tags: ['prod'], entryPoints: ['missing.js'], outfile: 'dist/excluded.js' }
        ]`);
        const child = project.start(process.execPath, [path.join(root, 'src/cli.js'), '--watch', '--tags=dev'], { timeout: 45000 });
        await child.waitFor(() => project.exists('dist/selected.js'));
        assert.match(await project.read('dist/selected.js'), /initial/);
        await project.write('app.js', 'console.log("updated")');
        await child.waitFor(async () => (await project.read('dist/selected.js')).includes('updated'));
        assert.equal(await project.exists('dist/excluded.js'), false);
    });
});
