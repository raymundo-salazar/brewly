import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { getAgentConfigPath, readAgentConfig } from '../agentConfig';
import { snapshotConfig } from '../configHistory';
import { loadConfig } from '../config';
import {
  createPendingConfig,
  getConfigStatePath,
  getConfigHistoryDirectory,
  createHistoryEntry,
  readHistoryEntry,
  readConfigState,
  writeConfigState,
  writeHistoryEntry,
} from '../configState';
import type { ConfigSnapshot } from '../configHistory/types';
import type { ConfigScope, ConfigState } from '../configState/types';
import type { ConfigCleanupResult, ConfigWorkflowOptions, ConfigWorkflowStatus } from './types';

/** Maps persisted configuration values back to the runtime environment names. */
const snapshotEnvironment: Readonly<Record<keyof ConfigSnapshot, string>> = {
  intervalMs: 'IDLE_CHECK_INTERVAL_MS',
  idleThresholdSeconds: 'IDLE_THRESHOLD_SECONDS',
  startTime: 'IDLE_START_TIME',
  endTime: 'IDLE_END_TIME',
  days: 'IDLE_DAYS',
  timezone: 'IDLE_TIMEZONE',
  action: 'IDLE_ACTION',
  logFile: 'IDLE_LOG_FILE',
  powerOnOffsetMinutes: 'POWER_ON_OFFSET_MINUTES',
};

/**
 * @function getWorkflowPaths
 * @description Resolves the state and effective configuration paths for a user home directory.
 * @param homeDirectory - User home directory used to resolve application support files.
 * @returns The configuration workflow paths.
 * @throws Does not throw for a valid path.
 */
export function getWorkflowPaths(homeDirectory: string = os.homedir()): {
  statePath: string;
  agentConfigPath: string;
} {
  return {
    statePath: getConfigStatePath(homeDirectory),
    agentConfigPath: getAgentConfigPath(homeDirectory),
  };
}

/**
 * @function readEffectiveSnapshot
 * @description Reads the installed agent snapshot or derives the default configuration snapshot.
 * @param filePath - Persisted agent configuration path.
 * @returns The effective configuration snapshot, or null when no configuration is installed.
 * @throws Does not throw for missing or malformed persisted configuration.
 */
export function readEffectiveSnapshot(filePath: string): ConfigSnapshot | null {
  const persisted = readAgentConfig(filePath);
  return persisted ? snapshotConfig(persisted.config) : null;
}

/**
 * @function getConfigWorkflowStatus
 * @description Reads effective and pending configuration without modifying the installation.
 * @param options - Optional home directory used by deterministic tests.
 * @returns The current workflow state for agent and power scopes.
 * @throws Does not throw for absent legacy state files.
 */
export function getConfigWorkflowStatus(options: ConfigWorkflowOptions = {}): ConfigWorkflowStatus {
  const paths = getWorkflowPaths(options.homeDirectory);
  const state = readConfigState(paths.statePath);
  const effective = readEffectiveSnapshot(paths.agentConfigPath);
  return {
    state,
    agent: { scope: 'agent', effective, pending: state.agent.pending },
    power: { scope: 'power', effective, pending: state.power.pending },
  };
}

/**
 * @function prepareConfig
 * @description Stores a pending configuration snapshot without applying it to macOS.
 * @param scope - Configuration scope to prepare.
 * @param overrides - Environment-style values supplied by the CLI.
 * @param options - Optional persistence and time settings.
 * @returns The updated workflow state.
 * @throws Throws when power receives unsupported monitor configuration overrides.
 */
export function prepareConfig(
  scope: ConfigScope,
  overrides: Record<string, string>,
  options: ConfigWorkflowOptions = {},
): ConfigState {
  const paths = getWorkflowPaths(options.homeDirectory);
  const state = readConfigState(paths.statePath);
  const effective = readEffectiveSnapshot(paths.agentConfigPath) ?? snapshotConfig(loadConfig());
  if (scope === 'power' && Object.keys(overrides).some((key) => key !== 'POWER_ON_OFFSET_MINUTES'))
    throw new Error('Power configuration only accepts --power-on-offset-minutes.');
  const environment = snapshotToEnvironment(effective);
  Object.assign(environment, overrides);
  const nextConfig = snapshotConfig(loadConfig(environment));
  const current = state[scope];
  const pending = createPendingConfig(scope, nextConfig, 'manual');
  const nextState: ConfigState = { ...state, [scope]: { ...current, pending } };
  writeConfigState(paths.statePath, nextState);
  return nextState;
}

/**
 * @function cancelConfig
 * @description Clears pending changes for one scope or both scopes without changing effective settings.
 * @param scope - Scope to clear, or undefined to clear all pending changes.
 * @param options - Optional persistence settings.
 * @returns The updated workflow state.
 * @throws Does not throw for absent state.
 */
export function cancelConfig(
  scope?: ConfigScope,
  options: ConfigWorkflowOptions = {},
): ConfigState {
  const paths = getWorkflowPaths(options.homeDirectory);
  const state = readConfigState(paths.statePath);
  const clear = (value: ConfigState['agent']): ConfigState['agent'] => ({
    ...value,
    pending: null,
  });
  const nextState = scope
    ? { ...state, [scope]: clear(state[scope]) }
    : { ...state, agent: clear(state.agent), power: clear(state.power) };
  writeConfigState(paths.statePath, nextState);
  return nextState;
}

/**
 * @function prepareHistoryNavigation
 * @description Prepares an undo or redo target without applying it to the operating system.
 * @param scope - Configuration scope to navigate.
 * @param direction - History direction to prepare.
 * @param options - Optional persistence settings.
 * @returns The updated workflow state.
 * @throws Throws when pending changes exist or no history entry is available.
 */
export function prepareHistoryNavigation(
  scope: ConfigScope,
  direction: 'undo' | 'redo',
  options: ConfigWorkflowOptions = {},
): ConfigState {
  const paths = getWorkflowPaths(options.homeDirectory);
  const state = readConfigState(paths.statePath);
  const scopeState = state[scope];
  if (scopeState.pending)
    throw new Error(`Cannot ${direction} ${scope} while changes are pending.`);
  const entries = scopeState[direction];
  const historyId = entries.at(-1);
  if (!historyId) throw new Error(`No ${direction} history is available for ${scope}.`);
  const entry = readHistoryEntry(
    getConfigHistoryDirectory(options.homeDirectory),
    scope,
    historyId,
  );
  if (!entry) throw new Error(`History entry ${historyId} could not be read.`);
  const effective = readEffectiveSnapshot(paths.agentConfigPath);
  if (!effective)
    throw new Error(`Cannot ${direction} ${scope} before a configuration is applied.`);
  const config = { ...effective };
  for (const [key, change] of Object.entries(entry.changes)) {
    const value = direction === 'undo' ? change.from : change.to;
    (config as Record<string, unknown>)[key] = Array.isArray(value)
      ? Array.from(value as unknown[])
      : value;
  }
  const pending = { ...createPendingConfig(scope, config, direction), historyId };
  const nextState: ConfigState = { ...state, [scope]: { ...scopeState, pending } };
  writeConfigState(paths.statePath, nextState);
  return nextState;
}

/**
 * @function markConfigApplied
 * @description Records a successfully applied pending configuration and advances history pointers.
 * @param scope - Configuration scope that was applied.
 * @param options - Optional persistence and timestamp settings.
 * @returns The updated workflow state.
 * @throws Throws when no pending configuration or effective snapshot exists.
 */
export function markConfigApplied(
  scope: ConfigScope,
  options: ConfigWorkflowOptions = {},
): ConfigState {
  const paths = getWorkflowPaths(options.homeDirectory);
  const state = readConfigState(paths.statePath);
  const pending = state[scope].pending;
  const before = readEffectiveSnapshot(paths.agentConfigPath);
  if (!pending) throw new Error(`No pending ${scope} configuration is available.`);
  if (!before) throw new Error(`Cannot apply ${scope} before an effective configuration exists.`);
  const entry = createHistoryEntry(
    scope,
    state[scope].nextSequence,
    before,
    pending.config,
    pending.source,
    options.now,
  );
  writeHistoryEntry(getConfigHistoryDirectory(options.homeDirectory), entry);
  const scopeState = state[scope];
  const nextScope = {
    ...scopeState,
    currentId: entry.id,
    pending: null,
    nextSequence: scopeState.nextSequence + 1,
    undo: pending.source === 'undo' ? scopeState.undo.slice(0, -1) : [...scopeState.undo, entry.id],
    redo:
      pending.source === 'redo'
        ? scopeState.redo.slice(0, -1)
        : pending.source === 'manual'
          ? []
          : scopeState.redo,
  };
  const nextState: ConfigState = { ...state, [scope]: nextScope };
  writeConfigState(paths.statePath, nextState);
  return nextState;
}

/**
 * @function cleanupConfigHistory
 * @description Removes unreferenced history files using optional age and retention limits.
 * @param scope - Scope to clean, or undefined to clean both scopes.
 * @param options - Cleanup filters and persistence settings.
 * @returns Removed and retained history file names.
 * @throws Does not throw for missing history directories; filesystem failures are propagated.
 */
export function cleanupConfigHistory(
  scope?: ConfigScope,
  options: ConfigWorkflowOptions & { olderThanMs?: number; keep?: number } = {},
): ConfigCleanupResult {
  const state = readConfigState(getConfigStatePath(options.homeDirectory));
  const scopes = scope ? [scope] : (['agent', 'power'] as const);
  const removed: string[] = [];
  const retained: string[] = [];
  const cutoff = options.olderThanMs === undefined ? undefined : Date.now() - options.olderThanMs;
  for (const currentScope of scopes) {
    const directory = path.join(getConfigHistoryDirectory(options.homeDirectory), currentScope);
    if (!fs.existsSync(directory)) continue;
    const protectedIds = new Set([
      state[currentScope].currentId,
      state[currentScope].pending?.historyId ?? null,
      ...state[currentScope].undo,
      ...state[currentScope].redo,
    ]);
    const files = fs
      .readdirSync(directory)
      .filter((file) => file.endsWith('.json'))
      .sort()
      .reverse();
    const eligible = files.filter((file) => {
      const id = file.slice(0, -5);
      if (protectedIds.has(id)) return false;
      if (cutoff === undefined) return true;
      return fs.statSync(path.join(directory, file)).mtimeMs < cutoff;
    });
    const keep = Math.max(0, options.keep ?? 0);
    const toRemove = eligible.slice(keep);
    for (const file of toRemove) {
      fs.unlinkSync(path.join(directory, file));
      removed.push(`${currentScope}/${file}`);
    }
    retained.push(
      ...files.filter((file) => !toRemove.includes(file)).map((file) => `${currentScope}/${file}`),
    );
  }
  return { scope: scope ?? 'all', removed, retained };
}

function snapshotToEnvironment(snapshot: ConfigSnapshot): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const key of Object.keys(snapshot) as Array<keyof ConfigSnapshot>) {
    const value = snapshot[key];
    environment[snapshotEnvironment[key]] = Array.isArray(value)
      ? value.join(',')
      : String(value ?? '');
  }
  return environment;
}

export type {
  ConfigCleanupResult,
  ConfigScopeStatus,
  ConfigWorkflowOptions,
  ConfigWorkflowStatus,
} from './types';
