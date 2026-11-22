// Example 4: no passwords, keys or tokens in the files or anywhere in the git history.
import { scanTree, scanHistory } from '../lib/secrets.mjs';
import { pass, fail } from '../lib/core.mjs';

const some = hits => `${hits.length} possible secret${hits.length === 1 ? '' : 's'}: ${hits.slice(0, 3).join('; ')}`;
export default [
  { id: 'no-secrets-in-files', group: 'Safe',
    title: 'No passwords, keys or tokens in the project files',
    async run(ctx) { const r = await scanTree(ctx.root); return r.hits.length ? fail(some(r.hits)) : pass(`${r.files} files scanned`); } },
  { id: 'no-secrets-in-history', group: 'Safe', timeout: 120,
    title: 'No passwords, keys or tokens anywhere in the git history',
    async run(ctx) { const r = await scanHistory(ctx.root); if (r.error) return fail(r.error); return r.hits.length ? fail(some(r.hits)) : pass(`${r.commits} commits scanned`); } },
];
