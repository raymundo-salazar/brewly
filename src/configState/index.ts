import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ConfigSnapshot } from '../configHistory/types';
import type {
  ConfigChangeSource,
  ConfigHistoryEntry,
  ConfigScope,
  ConfigScopeState,
  ConfigState,
  PendingConfig,
} from './types';

const directoryName = 'brewly';
const stateFileName = 'config-state.json';
const historyDirectoryName = 'history';

/**
 * @function getConfigStateDirectory
 * @description Resolves the managed configuration workflow directory.
 *
 * @param homeDirectory - User home directory used to build the application-support path.
 * @returns The absolute Brewly application-support directory.
 * @throws Does not throw for a valid home directory path.
 */
export function getConfigStateDirectory(homeDirectory: string = os.homedir()): string {
  return path.join(homeDirectory, 'Library', 'Application Support', directoryName);
}

/**
 * @function getConfigStatePath
 * @description Resolves the optional configuration workflow state file.
 *
 * @param homeDirectory - User home directory used to build the state path.
 * @returns The absolute state file path.
 * @throws Does not throw for a valid home directory path.
 */
export function getConfigStatePath(homeDirectory: string = os.homedir()): string {
  return path.join(getConfigStateDirectory(homeDirectory), stateFileName);
}

/**
 * @function getConfigHistoryDirectory
 * @description Resolves the history root used by configuration changes.
 *
 * @param homeDirectory - User home directory used to build the history path.
 * @returns The absolute history directory path.
 * @throws Does not throw for a valid home directory path.
 */
export function getConfigHistoryDirectory(homeDirectory: string = os.homedir()): string {
  return path.join(getConfigStateDirectory(homeDirectory), historyDirectoryName);
}

/**
 * @function createEmptyConfigState
 * @description Creates backward-compatible empty workflow state for both scopes.
 *
 * @returns A new state without pending changes or history pointers.
 * @throws Does not throw for the built-in state shape.
 */
export function createEmptyConfigState(): ConfigState {
  return {
    version: 1,
    agent: createEmptyScopeState(),
    power: createEmptyScopeState(),
  };
}

/**
 * @function readConfigState
 * @description Reads optional workflow state and falls back safely for older installations.
 *
 * @param filePath - State file to read.
 * @returns Stored state or an empty compatible state when unavailable or invalid.
 * @throws Does not throw for filesystem or JSON errors.
 */
export function readConfigState(filePath: string): ConfigState {
  try {
    const value = JSON.parse(fs.readFileSync(filePath, 'utf8')) as ConfigState;
    if (value.version !== 1 || !isScopeState(value.agent) || !isScopeState(value.power))
      return createEmptyConfigState();
    return value;
  } catch {
    return createEmptyConfigState();
  }
}

/**
 * @function writeConfigState
 * @description Persists workflow state using compact JSON in the managed support directory.
 *
 * @param filePath - State file destination.
 * @param state - State to serialize.
 * @returns Nothing.
 * @throws Throws when the state directory cannot be created or written.
 */
export function writeConfigState(filePath: string, state: ConfigState): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(state)}\n`);
}

/**
 * @function createPendingConfig
 * @description Creates a pending configuration snapshot without applying it.
 *
 * @param scope - Configuration area being prepared.
 * @param config - Normalized configuration snapshot.
 * @param source - Origin of the pending change.
 * @returns A pending configuration record.
 * @throws Does not throw for valid scope, snapshot, and source values.
 */
export function createPendingConfig(
  scope: ConfigScope,
  config: ConfigSnapshot,
  source: ConfigChangeSource = 'manual',
): PendingConfig {
  return { scope, createdAt: new Date().toISOString(), source, config };
}

/**
 * @function createHistoryEntry
 * @description Creates a compact history record containing only changed fields.
 *
 * @param scope - Configuration area that changed.
 * @param sequence - Monotonic sequence for the scope.
 * @param before - Previously applied configuration.
 * @param after - Newly applied configuration.
 * @param source - Origin of the applied change.
 * @param now - Timestamp used for deterministic tests.
 * @returns A history entry with a Unix timestamp and scope sequence.
 * @throws Does not throw for valid snapshots.
 */
export function createHistoryEntry(
  scope: ConfigScope,
  sequence: number,
  before: ConfigSnapshot,
  after: ConfigSnapshot,
  source: ConfigChangeSource,
  now: Date = new Date(),
): ConfigHistoryEntry {
  const changes: ConfigHistoryEntry['changes'] = {};
  for (const key of Object.keys(after) as Array<keyof ConfigSnapshot>) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key]))
      changes[key] = { from: before[key], to: after[key] };
  }
  return {
    id: `${now.getTime()}-${String(sequence).padStart(6, '0')}`,
    scope,
    createdAt: now.toISOString(),
    source,
    changes,
  };
}

/**
 * @function writeHistoryEntry
 * @description Writes one compact history entry in its scope-specific directory.
 *
 * @param rootDirectory - History root directory.
 * @param entry - Entry to persist.
 * @returns The written file path.
 * @throws Throws when the history directory cannot be created or written.
 */
export function writeHistoryEntry(rootDirectory: string, entry: ConfigHistoryEntry): string {
  const directory = path.join(rootDirectory, entry.scope);
  const filePath = path.join(directory, `${entry.id}.json`);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(entry)}\n`);
  return filePath;
}

/**
 * @function readHistoryEntry
 * @description Reads one compact history entry from its scope-specific file.
 * @param rootDirectory - History root directory.
 * @param scope - Configuration scope of the entry.
 * @param id - History entry identifier.
 * @returns The stored entry, or null when it is missing or invalid.
 * @throws Does not throw for missing or malformed history files.
 */
export function readHistoryEntry(
  rootDirectory: string,
  scope: ConfigScope,
  id: string,
): ConfigHistoryEntry | null {
  try {
    const value = JSON.parse(
      fs.readFileSync(path.join(rootDirectory, scope, `${id}.json`), 'utf8'),
    ) as ConfigHistoryEntry;
    if (
      value.id !== id ||
      value.scope !== scope ||
      !value.changes ||
      typeof value.changes !== 'object'
    )
      return null;
    return value;
  } catch {
    return null;
  }
}

function createEmptyScopeState(): ConfigScopeState {
  return { currentId: null, pending: null, undo: [], redo: [], nextSequence: 1 };
}

function isScopeState(value: unknown): value is ConfigScopeState {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as ConfigScopeState;
  return (
    (candidate.currentId === null || typeof candidate.currentId === 'string') &&
    (candidate.pending === null || typeof candidate.pending === 'object') &&
    Array.isArray(candidate.undo) &&
    Array.isArray(candidate.redo) &&
    Number.isInteger(candidate.nextSequence) &&
    candidate.nextSequence > 0
  );
}

export type {
  ConfigChangeSource,
  ConfigHistoryEntry,
  ConfigScope,
  ConfigScopeState,
  ConfigState,
  PendingConfig,
} from './types';
