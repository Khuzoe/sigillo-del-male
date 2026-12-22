// Headless stand-in. No file, network, account or browser access.
if (process.argv[2] !== '--desktop' || process.cwd().split(/[\\/]/).at(-1) !== 'fixtures') {
  process.exitCode = 1;
} else {
  console.log('http://127.0.0.1:47842/#' + 'a'.repeat(64));
  process.stdin.once('end', () => {
    // Let the test observe both the shutdown request and stderr handling.
    console.error('EADDRINUSE');
    process.exitCode = 0;
  });
  process.stdin.resume();
}
