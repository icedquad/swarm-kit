export default {
  name: 'Fixture',
  groups: ['Works', 'Looks right', 'Safe', 'Design'],
  timeout: 20,
  server: { command: 'node server.mjs', health: '/health' },
};
