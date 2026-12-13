#!/usr/bin/env node
'use strict';

const os = require('node:os');
const { Bridge } = require('../src/bridge');
const { createServer } = require('../src/server');

const HELP = `Usage: node bin/hidden-agenda-bridge.js [options]

  --port <n>        Web page port (default 8080)
  --console <ip>    PS4/PS5 address, if it is not found by itself
  --broadcast <ip>  Where to send the "anyone there?" ping (default 255.255.255.255)
  --demo            Run against a built-in fake console (no PlayStation needed)
  --verbose         Log every unhandled packet
  --help            Show this text
`;

const DEMO_CONSOLE_PORT = 18890;

function parseArgs(argv) {
  const opts = { port: 8080, console: null, broadcast: '255.255.255.255', verbose: false, demo: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '--port') opts.port = Number(next());
    else if (a === '--console') opts.console = next();
    else if (a === '--broadcast') opts.broadcast = next();
    else if (a === '--demo') opts.demo = true;
    else if (a === '--verbose' || a === '-v') opts.verbose = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`unknown option ${a}`);
  }
  return opts;
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) if (n.family === 'IPv4' && !n.internal) out.push(n.address);
  }
  return out;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err.message + '\n\n' + HELP);
    process.exit(2);
  }
  if (opts.help) {
    console.log(HELP);
    return;
  }

  const time = () => new Date().toTimeString().slice(0, 8);
  const log = (msg) => console.log(`${time()} ${msg}`);
  const bridge = new Bridge({
    consoleHost: opts.demo ? '127.0.0.1' : opts.console,
    broadcastAddress: opts.demo ? null : opts.broadcast,
    ports: opts.demo ? { console: DEMO_CONSOLE_PORT } : {},
    log: opts.verbose ? log : (msg) => !msg.startsWith('unrouted') && !msg.includes('unhandled') && log(msg),
  });

  try {
    await bridge.start();
    if (opts.demo) {
      const { FakeConsole } = require('../src/fake-console');
      const { runDemo } = require('../src/demo');
      const fake = new FakeConsole({
        consolePort: DEMO_CONSOLE_PORT,
        clientPort: bridge.ports.client,
        discovery: { address: '127.0.0.1', port: bridge.ports.discovery },
        name: 'Demo console',
      });
      await fake.start();
      runDemo(fake, log);
      log('Demo mode: using a fake console on this machine.');
    }
  } catch (err) {
    if (err.code === 'EADDRINUSE') {
      console.error(`UDP port ${err.port} is taken. Close any other copy of this bridge (or the app) and try again.`);
      process.exit(1);
    }
    throw err;
  }

  const server = createServer(bridge, { log });
  server.on('error', (err) => {
    console.error(err.code === 'EADDRINUSE' ? `Port ${opts.port} is taken. Try --port 8081.` : err.message);
    process.exit(1);
  });
  server.listen(opts.port, () => {
    log('Hidden Agenda bridge running. On each phone, open:');
    const addrs = lanAddresses();
    for (const a of addrs.length ? addrs : ['localhost']) console.log(`    http://${a}:${opts.port}/`);
    log('Start Hidden Agenda on the console and wait on the "join with your phone" screen.');
  });

  const stop = async () => {
    log('Stopping, leaving the game...');
    for (const key of [...bridge.players.keys()]) bridge.removePlayer(key);
    await new Promise((r) => setTimeout(r, 200));
    await bridge.stop();
    server.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
