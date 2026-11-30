const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const root = path.resolve(__dirname, '..');

// Run real processes so tests also catch leaked esbuild contexts and CLI exit codes.
function start(command, args, cwd, options = {}) {
    const child = spawn(command, args, {
        cwd,
        env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
        stdio: ['ignore', 'pipe', 'pipe', ...(options.ipc ? ['ipc'] : [])],
    });
    let stdout = '';
    let stderr = '';
    let closed = false;
    const messages = [];
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    child.on('message', message => messages.push(message));
    const done = new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code, signal) => {
            closed = true;
            resolve({ code, signal, stdout, stderr });
        });
    });
    const timeout = setTimeout(() => child.kill('SIGKILL'), options.timeout || 15000);
    done.finally(() => clearTimeout(timeout)).catch(() => {});

    return {
        child,
        done,
        messages,
        async waitFor(predicate) {
            const deadline = Date.now() + 10000;
            while (!await predicate(messages)) {
                if (closed || Date.now() > deadline) {
                    throw new Error(`Child stopped or timed out waiting for a watch build.\n${stdout}\n${stderr}`);
                }
                await delay(25);
            }
        },
        async stop() {
            if (!closed) child.kill('SIGKILL');
            await done;
        },
    };
}

function success(result) {
    assert.equal(result.signal, null, `Process was killed (possibly timed out).\n${result.stdout}\n${result.stderr}`);
    assert.equal(result.code, 0, `${result.stdout}\n${result.stderr}`);
}

async function withProject(files, callback) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'esbuild-flex-'));
    const processes = [];
    const project = {
        directory,
        path: filename => path.join(directory, filename),
        async write(filename, content) {
            const target = this.path(filename);
            await fs.mkdir(path.dirname(target), { recursive: true });
            await fs.writeFile(target, content);
        },
        read(filename) { return fs.readFile(this.path(filename), 'utf8'); },
        async exists(filename) {
            return fs.access(this.path(filename)).then(() => true, () => false);
        },
        config(source, filename = 'esbuild-flex.config.js') {
            return this.write(filename, `module.exports = { absWorkingDir: __dirname, ${source} };\n`);
        },
        start(command, args, options) {
            const process = start(command, args, directory, options);
            processes.push(process);
            return process;
        },
        cli(args = []) {
            return this.start(process.execPath, [path.join(root, 'src/cli.js'), ...args]).done;
        },
        async api(source, options) {
            await this.write('runner.cjs', `
                const assert = require('node:assert/strict');
                const fs = require('node:fs/promises');
                const { setTimeout: delay } = require('node:timers/promises');
                const { build } = require(${JSON.stringify(root)});
                const logging = require(${JSON.stringify(path.join(root, 'src/logger.js'))});
                (async () => { ${source} })().catch(error => {
                    console.error(error);
                    process.exitCode = 1;
                });
            `);
            return this.start(process.execPath, ['runner.cjs'], options);
        },
    };
    try {
        for (const [filename, content] of Object.entries(files)) {
            await project.write(filename, content);
        }
        return await callback(project);
    } finally {
        await Promise.all(processes.map(process => process.stop()));
        await fs.rm(directory, { recursive: true, force: true });
    }
}

module.exports = { root, start, success, withProject };
