import type { ConfigSnapshot } from '../configHistory/types';
import type { ConfigScope, ConfigState, PendingConfig } from '../configState/types';

/** Describes the values and state used by the configuration workflow. */
export interface ConfigWorkflowOptions {
  homeDirectory?: string;
  now?: Date;
}

/** Describes a scope's effective and pending configuration. */
export interface ConfigScopeStatus {
  scope: ConfigScope;
  effective: ConfigSnapshot | null;
  pending: PendingConfig | null;
}

/** Describes the complete configuration workflow status. */
export interface ConfigWorkflowStatus {
  state: ConfigState;
  agent: ConfigScopeStatus;
  power: ConfigScopeStatus;
}

/** Describes the result of removing unreferenced configuration history files. */
export interface ConfigCleanupResult {
  scope: ConfigScope | 'all';
  removed: string[];
  retained: string[];
}
