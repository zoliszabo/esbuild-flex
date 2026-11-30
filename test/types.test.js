const test = require('node:test');
const path = require('node:path');
const { root, start, success } = require('./helpers');

test('public declarations compile against installed esbuild BuildOptions', async () => {
    const result = await start(process.execPath, [
        require.resolve('typescript/bin/tsc'),
        '--noEmit', '--strict', '--target', 'es2020', '--module', 'commonjs',
        path.join(__dirname, 'fixtures/types.ts'),
    ], root).done;
    success(result);
});
