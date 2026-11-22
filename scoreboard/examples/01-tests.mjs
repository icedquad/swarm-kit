// Example 1: a command must succeed. Here: the project's own automated tests.
import { commandCheck } from '../lib/command.mjs';

export default commandCheck({
  id: 'tests-pass', group: 'Works',
  title: 'The automated tests pass',
  command: 'npm test', timeout: 300,
});
