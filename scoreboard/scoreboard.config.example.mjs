// Settings for the scoreboard. Every line is optional; delete what you do not need.
export default {
  name: 'My project',                       // the title of SCOREBOARD.md
  groups: ['Works', 'Looks right', 'Safe'], // the order areas appear in the report (each check names its own group)
  // fixOrder: ['Safe', 'Works', 'Looks right'],   // "top 10 to fix next" takes one failure from each area in this order
  timeout: 60,                              // seconds a check may take unless it sets its own
  concurrency: 6,                           // checks running at the same time
  server: {                                 // how to start the product for checks that call ctx.server()
    command: 'node server.mjs',             // gets a random free port as PORT (or write {port} in the command)
    health: '/health',                      // a path that answers once it is ready
    env: {},                                // extra settings: stand-in URLs, fake keys. Never real secrets.
  },
};
