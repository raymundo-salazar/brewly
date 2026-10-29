#!/usr/bin/env node

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { error, header, info, item, section } from '../../src/cliOutput';
import {
  configurationEnvironmentNames,
  parseConfigurationArguments,
} from '../../src/configArguments';
import { checkForUpdate, formatUpdateNotice } from '../../src/updateCheck';
import { runFeedback } from '../../src/feedback';
import {
  cancelConfig,
  cleanupConfigHistory,
  getConfigWorkflowStatus,
  getWorkflowPaths,
  markConfigApplied,
  prepareConfig,
  prepareHistoryNavigation,
} from '../../src/configWorkflow';
import {
  formatFeedbackNotice,
  getFeedbackPrompt,
  getFeedbackReminder,
  getFeedbackReminderStatus,
  recordFeedbackInteraction,
  updateFeedbackReminders,
} from '../../src/feedbackPrompt';
import type { PackageManifest } from './types';
import { readAgentConfig, writeAgentConfig } from '../../src/agentConfig';
import { loadConfig } from '../../src/config';

const packageRoot = path.resolve(__dirname, '..', '..', '..');
const requireModule = createRequire(__filename);
const packageJsonCandidates = [
  path.join(packageRoot, 'package.json'),
  path.resolve(__dirname, '..', '..', 'package.json'),
];
const electronMainPath = path.join(packageRoot, 'dist', 'src', 'main', 'index.js');
const electronBinaryPath = path.join(
  packageRoot,
  'node_modules',
  'electron',
  'dist',
  'Electron.app',
  'Contents',
  'MacOS',
  'Electron',
);

/**
 * @function resolveElectronPath
 * @description Resolves the Electron executable and explains a first-use binary download.
 *
 * @returns The Electron executable path provided by the Electron package.
 * @throws Throws when Electron cannot be loaded or its binary cannot be downloaded.
 *
 * @example
 * // brewly start
 */
function resolveElectronPath(): string {
  if (!fs.existsSync(electronBinaryPath))
    info(
      'Electron runtime',
      'Brewly needs Electron to run the monitor. Downloading the macOS runtime now; this happens only on first use.',
    );
  const electronModule = requireModule('electron') as unknown;
  if (typeof electronModule !== 'string')
    throw new Error('Electron did not provide a usable executable path.');
  return electronModule;
}

/**
 * @function readPackageVersion
 * @description Reads the published package version from the nearest package manifest.
 *
 * @returns The semantic version exposed by the Brewly package.
 * @throws Throws when no package manifest can be found or its version is invalid.
 */
function readPackageVersion(): string {
  for (const packageJsonPath of packageJsonCandidates) {
    if (!fs.existsSync(packageJsonPath)) continue;
    try {
      const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) as PackageManifest;
      if (typeof packageJson.version === 'string' && packageJson.version.length > 0)
        return packageJson.version;
    } catch {
      continue;
    }
  }
  throw new Error('Brewly package manifest does not contain a valid version.');
}

/**
 * @function printVersion
 * @description Prints the installed Brewly package version without starting Electron.
 *
 * @returns Nothing; the version is written to standard output.
 * @throws Does not throw when the package manifest is available.
 *
 * @example
 * // brewly --version
 */
function printVersion(): void {
  console.log('Brewly v' + readPackageVersion());
}

/**
 * @function printHelp
 * @description Prints the global CLI usage and command examples.
 *
 * @returns Nothing; usage text is written to standard output.
 * @throws Does not throw during normal terminal output.
 */
function printHelp(): void {
  header('Brewly — Command line interface');
  section('Usage');
  item('brewly <command> [options]');
  section('Commands');
  info('start', 'Start the monitor in the current session.');
  info('agent', 'Install and manage the background LaunchAgent.');
  info('power', 'Inspect and manage scheduled macOS wake or power-on events.');
  info('migrate', 'Migrate a legacy installation while preserving its effective configuration.');
  info('logs', 'Show recent application logs or follow them live.');
  info('feedback', 'Show the feedback contact card.');
  info('config', 'Prepare, inspect, or cancel configuration changes.');
  info('--version, -v', 'Show the installed Brewly version.');
  info('help', 'Show this command reference.');
  section('LaunchAgent actions');
  item('agent <action>');
  item('Actions: install | status | logs | start | stop | pause | resume | restart | uninstall');
  section('Power schedule actions');
  item('power: status | enable | disable');
  section('Options');
  info('--env-file PATH', 'Explicitly load a configuration file (optional local override).');
  info('--idle-check-interval-ms N', 'Polling interval in milliseconds.');
  info('--idle-threshold-seconds N', 'Idle threshold in seconds.');
  info('--idle-days VALUE', 'Days: all_week, weekend, working_days, or a list.');
  info('--idle-start-time HH:MM', 'Schedule start time.');
  info('--idle-end-time HH:MM', 'Schedule end time.');
  info('--idle-start-hour H', 'Schedule start hour when no start time is supplied.');
  info('--idle-end-hour H', 'Schedule end hour when no end time is supplied.');
  info('--idle-timezone ZONE', 'IANA timezone used by the monitor.');
  info('--idle-action NAME', 'Operating-system activity action.');
  info('--idle-log-file PATH', 'Application log path, or empty for the default path.');
  info('--power-on-offset-minutes N', 'Minutes before the monitor schedule for power-on.');
  info('--follow', 'Continue displaying new log entries.');
  info('--lines N', 'Display the last N log entries.');
  item('brewly feedback --help');
  item('brewly feedback bug --no-open');
  section('Examples');
  item('brewly start');
  item('brewly agent status');
  item('brewly agent install');
  item('brewly power enable --dry-run');
  item('brewly power status');
  item('brewly agent install --idle-days working_days --idle-start-time 07:00');
  item('brewly agent --help');
  item('brewly logs --follow');
  item('brewly migrate --dry-run');
}

/**
 * @function printStartHelp
 * @description Prints the usage reference for the foreground monitor command.
 *
 * @returns Nothing; usage text is written to standard output.
 * @throws Does not throw during normal terminal output.
 */
function printStartHelp(): void {
  header('Brewly — Start help');
  section('Usage');
  item('brewly start [configuration options]');
  section('Description');
  info('start', 'Run the monitor in the current terminal session.');
  section('Options');
  info('--idle-check-interval-ms N', 'Polling interval in milliseconds.');
  info('--idle-threshold-seconds N', 'Idle threshold in seconds.');
  info('--idle-days VALUE', 'Days: all_week, weekend, working_days, or a list.');
  info('--idle-start-time HH:MM', 'Schedule start time.');
  info('--idle-end-time HH:MM', 'Schedule end time.');
  info('--idle-timezone ZONE', 'IANA timezone used by the monitor.');
  info('--idle-action NAME', 'Operating-system activity action.');
  info('--help, -h', 'Show this command reference.');
}

/**
 * @function run
 * @description Runs a child command while preserving its interactive output.
 *
 * @param command - Executable path to launch.
 * @param args - Arguments passed to the executable.
 * @param environment - Environment passed to the child process.
 * @returns Nothing; the parent process exit code receives the child status.
 * @throws Throws when the child process cannot be started.
 */
function run(command: string, args: string[], environment: NodeJS.ProcessEnv = process.env): void {
  const result = spawnSync(command, args, { stdio: 'inherit', env: environment });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

/**
/**
 * @function main
 * @description Dispatches a parsed global CLI command.
 *
 * @param args - Raw arguments after the executable name.
 * @returns Nothing; child commands receive their own process lifecycle.
 * @throws Throws for unknown commands or invalid command arguments.
 *
 * @example
 * // brewly agent status
 */
async function main(args: string[]): Promise<void> {
  await announceUpdate();
  const parsed = parseConfigurationArguments(args);
  const { environment, remaining } = parsed;
  const [command = 'start', ...commandArgs] = remaining;
  if (command === 'feedback') {
    if (commandArgs[0] === 'reminders') {
      handleFeedbackReminders(commandArgs.slice(1));
      return;
    }
    await runFeedback(commandArgs, {
      noOpen: commandArgs.includes('--no-open'),
      onInteraction: () => recordFeedbackInteraction(),
      version: readPackageVersion(),
    });
    return;
  }
  if (command === '--version' || command === '-v' || command === 'version') {
    printVersion();
    return;
  }
  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return;
  }

  if (command === 'start') {
    if (commandArgs.includes('--help') || commandArgs.includes('-h') || commandArgs[0] === 'help') {
      printStartHelp();
      return;
    }
    run(resolveElectronPath(), [electronMainPath, ...commandArgs], environment);
    announceFeedback();
    return;
  }

  if (command === 'config') {
    handleConfigCommand(commandArgs, parsed.configurationOverrides);
    announceFeedback();
    return;
  }

  if (command === 'logs') {
    run(
      process.execPath,
      [path.join(packageRoot, 'dist', 'scripts', 'viewLogs', 'index.js'), ...commandArgs],
      environment,
    );
    announceFeedback();
    return;
  }

  if (command === 'migrate') {
    run(
      process.execPath,
      [path.join(packageRoot, 'dist', 'scripts', 'migrate', 'index.js'), ...commandArgs],
      environment,
    );
    announceFeedback();
    return;
  }

  if (command === 'agent') {
    const [action, ...actionArgs] = commandArgs;
    if (!action)
      throw new Error(`${command} requires an action. Run brewly ${command} --help for usage.`);
    if (action === 'help' || action === '--help' || action === '-h') {
      run(
        process.execPath,
        [path.join(packageRoot, 'dist', 'scripts', 'manageLaunchAgent', 'index.js'), 'help'],
        environment,
      );
      return;
    }
    if (action === 'install' || action === 'restart') {
      environment.IDLE_CONFIG_SOURCE = 'global';
      for (const key of configurationEnvironmentNames) delete environment[key];
      delete environment.IDLE_ENV_FILE;
      delete environment.IDLE_ENV_FILE_EXPLICIT;
      for (const key of Object.keys(parsed.configurationOverrides)) {
        environment[key] = parsed.configurationOverrides[key];
      }
      if (parsed.hasExplicitEnvironmentFile) {
        environment.IDLE_ENV_FILE = parsed.environment.IDLE_ENV_FILE;
        environment.IDLE_ENV_FILE_EXPLICIT = '1';
      }
    }
    if (action === 'install') {
      resolveElectronPath();
      run(
        process.execPath,
        [path.join(packageRoot, 'dist', 'scripts', 'installLaunchAgent', 'index.js')],
        environment,
      );
      announceFeedback();
      return;
    }
    if (action === 'logs') {
      run(
        process.execPath,
        [path.join(packageRoot, 'dist', 'scripts', 'viewLogs', 'index.js'), ...actionArgs],
        environment,
      );
      announceFeedback();
      return;
    }
    run(
      process.execPath,
      [
        path.join(packageRoot, 'dist', 'scripts', 'manageLaunchAgent', 'index.js'),
        action,
        ...actionArgs,
      ],
      environment,
    );
    announceFeedback();
    return;
  }

  if (command === 'power') {
    const [action, ...actionArgs] = commandArgs;
    if (!action) throw new Error('power requires an action. Run brewly power --help for usage.');
    if (action === 'help' || action === '--help' || action === '-h') {
      run(
        process.execPath,
        [path.join(packageRoot, 'dist', 'scripts', 'managePower', 'index.js'), 'help'],
        environment,
      );
      return;
    }
    run(
      process.execPath,
      [path.join(packageRoot, 'dist', 'scripts', 'managePower', 'index.js'), action, ...actionArgs],
      environment,
    );
    announceFeedback();
    return;
  }

  throw new Error(`Unknown command: ${command}. Run brewly help for usage.`);
}

/**
 * @function handleConfigCommand
 * @description Handles configuration status, preparation, and cancellation commands.
 * @param args - Configuration command arguments after `config`.
 * @param overrides - Parsed configuration values supplied by the caller.
 * @returns Nothing; the selected workflow response is printed to standard output.
 * @throws Throws when an unsupported action or scope is supplied.
 */
function handleConfigCommand(args: string[], overrides: Record<string, string>): void {
  const [scopeOrAction, action] = args;
  if (args.includes('--help') || args.includes('-h') || scopeOrAction === 'help') {
    header('Brewly — Configuration help');
    section('Usage');
    item('brewly config');
    item('brewly config agent [configuration options]');
    item('brewly config power [--power-on-offset-minutes N]');
    item('brewly config apply | cancel | undo | redo | cleanup');
    section('Description');
    info('config', 'Prepare changes first, then apply them explicitly.');
    info('status', 'Show effective and pending agent and power settings.');
    return;
  }
  if (!scopeOrAction || scopeOrAction === 'status') {
    printConfigStatus();
    return;
  }
  if (scopeOrAction === 'cleanup') {
    if (!args.includes('--yes') && !args.includes('-y'))
      throw new Error(
        'Cleaning configuration history is destructive. Re-run with --yes or -y to confirm.',
      );
    const cleanupScope = action === 'agent' || action === 'power' ? action : undefined;
    const filterArgs = cleanupScope ? args.slice(2) : args.slice(1);
    const olderThanIndex = filterArgs.indexOf('--older-than');
    const keepIndex = filterArgs.indexOf('--keep');
    const olderThanMs =
      olderThanIndex >= 0 ? parseDuration(filterArgs[olderThanIndex + 1]) : undefined;
    const keep =
      keepIndex >= 0 ? parseNonNegativeInteger(filterArgs[keepIndex + 1], '--keep') : undefined;
    const result = cleanupConfigHistory(cleanupScope, { olderThanMs, keep });
    console.log(
      `Configuration history cleanup completed. Removed: ${result.removed.length}. Retained: ${result.retained.length}.`,
    );
    return;
  }
  if (scopeOrAction === 'cancel' || scopeOrAction === 'apply') {
    if (!args.includes('--yes') && !args.includes('-y'))
      throw new Error(
        `Applying or cancelling all configuration changes is destructive. Re-run config ${scopeOrAction} with --yes or -y to confirm.`,
      );
    if (scopeOrAction === 'cancel') {
      cancelConfig();
      console.log('All pending configuration changes were cancelled.');
      return;
    }
    const status = getConfigWorkflowStatus();
    const scopes = (['agent', 'power'] as const).filter((scope) => status[scope].pending);
    if (scopes.length === 0) throw new Error('No pending configuration changes are available.');
    for (const scope of scopes) applyConfig(scope);
    console.log('All pending configuration changes were applied.');
    return;
  }
  if (scopeOrAction !== 'agent' && scopeOrAction !== 'power')
    throw new Error(`Unknown config scope or action: ${scopeOrAction}. Run brewly config --help.`);
  if (action === 'cancel') {
    if (!args.includes('--yes') && !args.includes('-y'))
      throw new Error(
        `Cancelling pending ${scopeOrAction} changes is destructive. Re-run with --yes or -y to confirm.`,
      );
    cancelConfig(scopeOrAction);
    console.log(`Pending ${scopeOrAction} configuration changes cancelled.`);
    return;
  }
  if (action === 'apply') {
    if (!args.includes('--yes') && !args.includes('-y'))
      throw new Error(
        'Applying configuration changes modifies the active setup. Re-run with --yes or -y to confirm.',
      );
    applyConfig(scopeOrAction);
    return;
  }
  if (action === 'undo' || action === 'redo') {
    if (!args.includes('--yes') && !args.includes('-y'))
      throw new Error(
        `config ${action} changes pending state. Re-run with --yes or -y to confirm.`,
      );
    prepareHistoryNavigation(scopeOrAction, action);
    console.log(
      `Pending ${scopeOrAction} ${action} prepared. Run brewly config ${scopeOrAction} apply when ready.`,
    );
    return;
  }
  if (action && action !== 'status')
    throw new Error(`Unknown config action: ${action}. Run brewly config --help.`);
  if (Object.keys(overrides).length === 0) {
    printConfigStatus();
    return;
  }
  prepareConfig(scopeOrAction, overrides);
  console.log(
    `Pending ${scopeOrAction} configuration prepared. Run brewly config ${scopeOrAction} apply when ready.`,
  );
}

/**
 * @function applyConfig
 * @description Applies one pending configuration scope and commits its history only after success.
 * @param scope - Configuration scope to apply.
 * @returns Nothing; the applied result is printed to standard output.
 * @throws Throws when the child operation fails or no pending change exists.
 */
function applyConfig(scope: 'agent' | 'power'): void {
  const status = getConfigWorkflowStatus();
  const pending = status[scope].pending;
  if (!pending) throw new Error(`No pending ${scope} configuration is available.`);
  const paths = getWorkflowPaths();
  const environment: NodeJS.ProcessEnv = { ...process.env, IDLE_CONFIG_SOURCE: 'global' };
  const values = pending.config;
  environment.IDLE_CHECK_INTERVAL_MS = String(values.intervalMs);
  environment.IDLE_THRESHOLD_SECONDS = String(values.idleThresholdSeconds);
  environment.IDLE_START_TIME = values.startTime;
  environment.IDLE_END_TIME = values.endTime;
  environment.IDLE_DAYS = values.days.join(',');
  environment.IDLE_TIMEZONE = values.timezone;
  environment.IDLE_ACTION = values.action;
  environment.IDLE_LOG_FILE = values.logFile ?? '';
  environment.POWER_ON_OFFSET_MINUTES = String(values.powerOnOffsetMinutes);
  delete environment.IDLE_ENV_FILE;
  delete environment.IDLE_ENV_FILE_EXPLICIT;
  const scriptPath =
    scope === 'agent'
      ? path.join(packageRoot, 'dist', 'scripts', 'installLaunchAgent', 'index.js')
      : path.join(packageRoot, 'dist', 'scripts', 'managePower', 'index.js');
  if (scope === 'power') {
    const previous = readAgentConfig(paths.agentConfigPath);
    writeAgentConfig(
      paths.agentConfigPath,
      loadConfig(environment),
      values.powerOnOffsetMinutes,
      'config apply',
    );
    const result = spawnSync(process.execPath, [scriptPath, 'enable'], {
      stdio: 'inherit',
      env: environment,
    });
    if (result.status !== 0) {
      if (previous)
        writeAgentConfig(
          paths.agentConfigPath,
          previous.config,
          previous.powerOnOffsetMinutes,
          previous.source,
        );
      throw new Error('Power configuration was not applied. Pending changes were preserved.');
    }
  } else {
    const result = spawnSync(process.execPath, [scriptPath], {
      stdio: 'inherit',
      env: environment,
    });
    if (result.status !== 0)
      throw new Error('Agent configuration was not applied. Pending changes were preserved.');
  }
  markConfigApplied(scope);
  console.log(`Configuration applied successfully for ${scope}.`);
}

/**
 * @function printConfigStatus
 * @description Prints effective and pending workflow state for both configuration scopes.
 * @returns Nothing; status is written to standard output.
 * @throws Does not throw for a readable legacy installation.
 */
function printConfigStatus(): void {
  const status = getConfigWorkflowStatus();
  header('Brewly — Configuration Status');
  for (const scope of ['agent', 'power'] as const) {
    section(scope === 'agent' ? 'Agent' : 'Power');
    info('Effective', status[scope].effective ? 'CONFIGURED' : 'NOT CONFIGURED');
    info('Pending', status[scope].pending ? `YES (${status[scope].pending.source})` : 'NO');
    if (status[scope].pending) {
      item(`Prepared at: ${status[scope].pending.createdAt}`);
      item(`Target: ${JSON.stringify(status[scope].pending.config)}`);
    }
  }
}

/**
 * @function parseDuration
 * @description Parses a positive duration such as `5d`, `12h`, or `30m`.
 * @param value - Duration text supplied by the CLI.
 * @returns Duration in milliseconds.
 * @throws Throws when the duration format is invalid.
 */
function parseDuration(value: string | undefined): number {
  const match = /^(\d+)([smhd])$/.exec(value ?? '');
  if (!match) throw new Error('Expected --older-than as a duration such as 5d, 12h, or 30m.');
  const unit = { s: 1000, m: 60000, h: 3600000, d: 86400000 }[match[2] as 's' | 'm' | 'h' | 'd'];
  return Number(match[1]) * unit;
}

/**
 * @function parseNonNegativeInteger
 * @description Parses a non-negative integer option.
 * @param value - Numeric text supplied by the CLI.
 * @param option - Option name used in the error message.
 * @returns The parsed integer.
 * @throws Throws when the value is missing or invalid.
 */
function parseNonNegativeInteger(value: string | undefined, option: string): number {
  if (!/^\d+$/.test(value ?? '')) throw new Error(`${option} requires a non-negative integer.`);
  return Number(value);
}

/**
 * @function handleFeedbackReminders
 * @description Handles feedback reminder status and lifecycle commands.
 *
 * @param args - Reminder action arguments.
 * @returns Nothing.
 * @throws Throws when an unknown reminder action is provided.
 */
function handleFeedbackReminders(args: string[]): void {
  const action = args[0];
  if (action === '--help' || action === '-h') {
    console.log(
      'Brewly — Feedback reminder help\n\nUsage\n  brewly feedback reminders [status|enable|disable|reset]',
    );
    return;
  }
  if (!action || action === 'status') {
    const status = getFeedbackReminderStatus();
    console.log('☕ BREWLY · Feedback Reminders\n');
    console.log(`Status              ${status.enabled ? 'Enabled' : 'Disabled'}`);
    console.log(`First reminder      ${status.firstReminder}`);
    console.log(`Repeat interval     ${status.repeatInterval}`);
    console.log(`Max per cycle       ${status.maxPerWindow} reminders`);
    console.log(`Minimum interval    ${status.minimumInterval}`);
    console.log(`Display window      ${status.window}`);
    console.log(`\nLast reminder       ${status.lastReminder ?? 'Not yet shown'}`);
    console.log(`Next eligible       ${status.nextEligible ?? 'After first use + 7 days'}`);
    console.log(
      '\nManage reminders:\n  brewly feedback reminders enable\n  brewly feedback reminders disable\n  brewly feedback reminders reset',
    );
    return;
  }
  if (action !== 'enable' && action !== 'disable' && action !== 'reset')
    throw new Error(`Unknown reminder action: ${action}`);
  updateFeedbackReminders(action);
  if (action === 'disable')
    console.log(
      "✓ Feedback reminders disabled.\n\n  You won't see feedback reminders again\n  unless you choose to enable them.\n\n  To enable them again:\n  brewly feedback reminders enable",
    );
  if (action === 'enable')
    console.log(
      '✓ Feedback reminders enabled.\n\n  Your next reminder will appear after\n  30 days of eligible usage.',
    );
  if (action === 'reset')
    console.log(
      '✓ Feedback reminder cycle reset.\n\n  The first reminder will be eligible after 7 days.',
    );
}

/**
 * @function announceFeedback
 * @description Shows the 30-day feedback reminder only during interactive CLI usage.
 * Background Electron and LaunchAgent processes do not execute this CLI path.
 *
 * @returns Nothing; the notice is written to standard output when due.
 * @throws Does not throw for unavailable reminder state.
 */
function announceFeedback(): void {
  const prompt =
    process.env.BREWLY_FEEDBACK_TEST === '1'
      ? getFeedbackReminder()
      : getFeedbackPrompt({
          interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
        });
  if (process.exitCode && process.exitCode !== 0) return;
  if (prompt) process.stderr.write(`\n${formatFeedbackNotice(prompt)}\n\n`);
}

/**
 * @function announceUpdate
 * @description Checks for a newer published version and prints an installation instruction when available.
 * The check is opt-out for tests and never blocks or fails the requested command.
 *
 * @returns A promise that resolves after the optional registry check completes.
 * @throws Does not throw; update-check failures are intentionally ignored.
 */
async function announceUpdate(): Promise<void> {
  if (process.env.BREWLY_DISABLE_UPDATE_CHECK === '1') return;
  const update = await checkForUpdate(readPackageVersion());
  if (update) console.log(`\n${formatUpdateNotice(update)}\n`);
}

void main(process.argv.slice(2)).catch((cause: unknown) => {
  error(`Command failed: ${cause instanceof Error ? cause.message : String(cause)}`);
  process.exitCode = 1;
});

export type { ParsedEnvironmentArguments } from './types';
