import type { ConfigSnapshot } from '../configHistory/types';

/** Identifies the configuration area managed by a pending change. */
export type ConfigScope = 'agent' | 'power';

/** Identifies how a pending change was created. */
export type ConfigChangeSource = 'manual' | 'undo' | 'redo';

/** Stores a single field difference in a history record. */
export interface ConfigFieldChange {
  from: unknown;
  to: unknown;
}

/** Stores one applied configuration change outside the main configuration snapshot. */
export interface ConfigHistoryEntry {
  id: string;
  scope: ConfigScope;
  createdAt: string;
  source: ConfigChangeSource;
  changes: Record<string, ConfigFieldChange>;
}

/** Stores a configuration prepared for application but not yet applied. */
export interface PendingConfig {
  scope: ConfigScope;
  createdAt: string;
  source: ConfigChangeSource;
  historyId?: string;
  config: ConfigSnapshot;
}

/** Stores pointers and navigation state for one configuration scope. */
export interface ConfigScopeState {
  currentId: string | null;
  pending: PendingConfig | null;
  undo: string[];
  redo: string[];
  nextSequence: number;
}

/** Stores optional configuration workflow state for both scopes. */
export interface ConfigState {
  version: 1;
  agent: ConfigScopeState;
  power: ConfigScopeState;
}
