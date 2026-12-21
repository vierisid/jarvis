// `collab-jarvis`, the collab engine that comes with Jarvis, built on the
// shared collab connector code. The brain runs it as its own process
// (../engine-process.ts):
//   collab-jarvis mcp                the MCP server on stdio
//   collab-jarvis <collab command>   the collab CLI commands (reads with --json)

export {};

const argv = process.argv.slice(2);

if (argv[0] === 'mcp') {
  try {
    const { startJarvisMcpServer } = await import('./server.ts');
    await startJarvisMcpServer();
  } catch (error) {
    // stdout belongs to the protocol: report on stderr, by name only.
    process.stderr.write(`collab-jarvis mcp: failed to start (${error instanceof Error ? error.name : 'error'})\n`);
    process.exit(1);
  }
} else {
  const { runConnectorCli } = await import('./cli.ts');
  const code = await runConnectorCli(argv);
  process.exitCode = code;
  // Let stdout drain, then make sure nothing left keeps a short-lived process alive.
  process.stdout.write('', () => {
    setTimeout(() => process.exit(code), 100).unref();
  });
}
