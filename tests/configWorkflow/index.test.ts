import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeAgentConfig } from '../../src/agentConfig';
import { loadConfig } from '../../src/config';
import { getConfigStatePath, readConfigState } from '../../src/configState';
import {
  cancelConfig,
  getConfigWorkflowStatus,
  getWorkflowPaths,
  prepareConfig,
  readEffectiveSnapshot,
} from '../../src/configWorkflow';

describe('config workflow', () => {
  let homeDirectory: string;

  beforeEach(() => {
    homeDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'brewly-config-workflow-'));
  });

  it('resolves paths and reports an unconfigured legacy installation', () => {
    const paths = getWorkflowPaths(homeDirectory);
    expect(paths.statePath).toBe(getConfigStatePath(homeDirectory));
    expect(readEffectiveSnapshot(paths.agentConfigPath)).toBeNull();
    expect(getConfigWorkflowStatus({ homeDirectory }).agent.effective).toBeNull();
  });

  it('prepares agent changes without changing the effective snapshot', () => {
    const paths = getWorkflowPaths(homeDirectory);
    const config = loadConfig({ IDLE_DAYS: 'working_days' });
    writeAgentConfig(paths.agentConfigPath, config, 5, 'test');

    const state = prepareConfig('agent', { IDLE_DAYS: 'mon,tue,fri' }, { homeDirectory });
    expect(state.agent.pending?.config.days).toEqual([1, 2, 5]);
    expect(readEffectiveSnapshot(paths.agentConfigPath)?.days).toEqual([1, 2, 3, 4, 5]);
    expect(readConfigState(getConfigStatePath(homeDirectory)).agent.pending?.source).toBe('manual');
  });

  it('prepares power changes and rejects monitor-only overrides', () => {
    expect(() => prepareConfig('power', { IDLE_DAYS: 'weekend' }, { homeDirectory })).toThrow(
      'Power configuration only accepts --power-on-offset-minutes.',
    );
    const state = prepareConfig('power', { POWER_ON_OFFSET_MINUTES: '10' }, { homeDirectory });
    expect(state.power.pending?.config.powerOnOffsetMinutes).toBe(10);
  });

  it('cancels one scope or all pending changes', () => {
    prepareConfig('agent', { IDLE_DAYS: 'weekend' }, { homeDirectory });
    prepareConfig('power', { POWER_ON_OFFSET_MINUTES: '10' }, { homeDirectory });
    cancelConfig('agent', { homeDirectory });
    expect(getConfigWorkflowStatus({ homeDirectory }).agent.pending).toBeNull();
    expect(getConfigWorkflowStatus({ homeDirectory }).power.pending).not.toBeNull();
    cancelConfig(undefined, { homeDirectory });
    expect(getConfigWorkflowStatus({ homeDirectory }).power.pending).toBeNull();
  });
});
