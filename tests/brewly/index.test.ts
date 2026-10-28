import path from 'node:path';
import { execFileSync } from 'node:child_process';

describe('Brewly CLI', () => {
  test('prints help without starting Electron', () => {
    const cli = path.join(__dirname, '..', '..', 'bin', 'brewly', 'index.ts');
    const output = execFileSync(process.execPath, ['-r', 'ts-node/register', cli, 'help'], {
      encoding: 'utf8',
      env: { ...process.env, BREWLY_DISABLE_UPDATE_CHECK: '1' },
    });
    expect(output).toMatch(/brewly start/);
    expect(output).toMatch(/agent/);
    expect(output).toMatch(/power/);
    expect(output).toMatch(/migrate/);
    expect(output).toMatch(/feedback/);
    expect(output).not.toMatch(/launch-agent/);
    expect(output).toMatch(/start \| stop \| pause \| resume/);
    expect(output).toMatch(/--env-file PATH/);
  });

  test.each(['--version', '-v'])('prints the package version for %s', (versionFlag) => {
    const cli = path.join(__dirname, '..', '..', 'bin', 'brewly', 'index.ts');
    const output = execFileSync(process.execPath, ['-r', 'ts-node/register', cli, versionFlag], {
      encoding: 'utf8',
      env: { ...process.env, BREWLY_DISABLE_UPDATE_CHECK: '1' },
    });

    expect(output.trim()).toMatch(/^Brewly v\d+\.\d+\.\d+$/);
  });

  test('prints the explicit feedback card without starting Electron', () => {
    const cli = path.join(__dirname, '..', '..', 'bin', 'brewly', 'index.ts');
    const output = execFileSync(process.execPath, ['-r', 'ts-node/register', cli, 'feedback'], {
      encoding: 'utf8',
      env: { ...process.env, BREWLY_DISABLE_UPDATE_CHECK: '1' },
    });

    expect(output).toMatch(/Thank you for using Brewly!/);
    expect(output).toMatch(/Thank you for using Brewly/);
    expect(output).toMatch(/Brewly · v2\.1\.6/);
    expect(output).not.toMatch(/A fresh update is ready!/);
  });

  test('prints dedicated LaunchAgent help with the nested help flag', () => {
    const manageScript = path.join(
      __dirname,
      '..',
      '..',
      'scripts',
      'manageLaunchAgent',
      'index.ts',
    );
    const output = execFileSync(
      process.execPath,
      ['-r', 'ts-node/register', manageScript, '--help'],
      { encoding: 'utf8' },
    );

    expect(output).toMatch(/Brewly — LaunchAgent help/);
    expect(output).toMatch(/install: Create and load/);
    expect(output).toMatch(/start: Start a stopped service/);
    expect(output).toMatch(/--help, -h/);
  });

  test('rejects the removed launch-agent namespace', () => {
    const cli = path.join(__dirname, '..', '..', 'bin', 'brewly', 'index.ts');

    expect(() =>
      execFileSync(process.execPath, ['-r', 'ts-node/register', cli, 'launch-agent', 'status'], {
        encoding: 'utf8',
        env: { ...process.env, BREWLY_DISABLE_UPDATE_CHECK: '1' },
      }),
    ).toThrow(/Unknown command: launch-agent/);
  });

  test('prints configuration workflow help and legacy status', () => {
    const cli = path.join(__dirname, '..', '..', 'bin', 'brewly', 'index.ts');
    const environment = {
      ...process.env,
      BREWLY_DISABLE_UPDATE_CHECK: '1',
      HOME: '/tmp/brewly-cli-test-home',
    };
    const help = execFileSync(
      process.execPath,
      ['-r', 'ts-node/register', cli, 'config', '--help'],
      {
        encoding: 'utf8',
        env: environment,
      },
    );
    expect(help).toMatch(/Configuration help/);
    const status = execFileSync(process.execPath, ['-r', 'ts-node/register', cli, 'config'], {
      encoding: 'utf8',
      env: environment,
    });
    expect(status).toMatch(/Configuration Status/);
    expect(status).toMatch(/NOT CONFIGURED/);
    const cancelled = execFileSync(
      process.execPath,
      ['-r', 'ts-node/register', cli, 'config', 'cancel', '--yes'],
      { encoding: 'utf8', env: environment },
    );
    expect(cancelled).toMatch(/All pending configuration changes were cancelled/);
  });
});
