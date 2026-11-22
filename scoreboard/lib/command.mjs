// "Run this command; the check passes when it exits 0."
//   import { commandCheck } from '../lib/command.mjs';
//   export default commandCheck({ id: 'tests', group: 'Works', title: 'The automated tests pass', command: 'npm test' });
import { exec, lastLines, pass, fail } from './core.mjs';

/** Run a shell command in the project. Returns { ok, code, out, err, timedOut, tail }. */
export async function runCommand(command, { cwd, env, timeout = 120 } = {}) {
  const r = await exec(command, [], { cwd, env, shell: true, timeout: timeout * 1000 });
  return { ...r, ok: r.code === 0 && !r.timedOut, tail: lastLines(r.err.trim() ? r.out + '\n' + r.err : r.out) };
}

/** A whole check from one command. `passReason(result)` and `failReason(result)` are optional. */
export function commandCheck({ id, group, title, command, timeout = 120, env, passReason, failReason, ...rest }) {
  return { id, group, title, timeout: timeout + 5, ...rest,
    async run(ctx) {
      const r = await runCommand(command, { cwd: ctx.root, env, timeout });
      if (r.ok) return pass(passReason ? passReason(r) : `\`${command}\` succeeded`);
      if (r.timedOut) return fail(`\`${command}\` was still running after ${timeout} s`);
      return fail(failReason ? failReason(r) : `\`${command}\` exited with code ${r.code}: ${r.tail || 'no output'}`);
    } };
}
