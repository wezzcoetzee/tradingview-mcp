import { expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/launch_tv_debug_linux.sh', import.meta.url));

it.skipIf(process.platform === 'win32')('restarts a Flatpak install through flatpak without killing other apps', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tv-flatpak-'));
  const calls = join(dir, 'calls');
  const stub = (name: string, body = '') =>
    writeFileSync(join(dir, name), `#!/bin/bash\necho "${name} $*" >> "${calls}"\n${body}\n`, { mode: 0o755 });
  try {
    stub('flatpak', '[ "$1" = list ] && printf "com.microsoft.Edge\\ncom.tradingview.tradingview\\n"; exit 0');
    stub('pkill');
    stub('sleep');
    // CDP answers only once the app has been launched.
    stub('curl', `grep -q "^flatpak run" "${calls}"`);

    const { status, stdout } = spawnSync('bash', [script, '9333'], {
      env: { PATH: `${dir}:/usr/bin:/bin`, HOME: dir }, encoding: 'utf8',
    });

    expect(stdout).toContain('CDP ready at http://localhost:9333');
    expect(status).toBe(0);
    const log = readFileSync(calls, 'utf8').split('\n');
    const kill = log.indexOf('flatpak kill com.tradingview.tradingview');
    const run = log.indexOf('flatpak run com.tradingview.tradingview --remote-debugging-port=9333');
    expect(kill).toBeGreaterThan(-1);
    expect(run).toBeGreaterThan(kill);
    expect(log.filter((l) => l.startsWith('pkill'))).toEqual(['pkill -x -i tradingview']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
