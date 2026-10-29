import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeAgentConfig } from '../../src/agentConfig';
import { loadConfig } from '../../src/config';
import type { ConfigSnapshot } from '../../src/configHistory/types';
import { getConfigStatePath, readConfigState } from '../../src/configState';
import {
  createEmptyConfigState,
  createHistoryEntry,
  writeConfigState,
  writeHistoryEntry,
} from '../../src/configState';
import {
  cancelConfig,
  cleanupConfigHistory,
  getConfigWorkflowStatus,
  getWorkflowPaths,
  markConfigApplied,
  prepareConfig,
  prepareHistoryNavigation,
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

  it('prepares undo and redo without applying changes', () => {
    const paths = getWorkflowPaths(homeDirectory);
    const before = loadConfig({ IDLE_DAYS: 'working_days' });
    const after = loadConfig({ IDLE_DAYS: 'weekend' });
    writeAgentConfig(paths.agentConfigPath, before, 5, 'test');
    const state = createEmptyConfigState();
    const entry = createHistoryEntry(
      'agent',
      1,
      beforeSnapshot(before),
      beforeSnapshot(after),
      'manual',
      new Date('2026-10-27T13:00:00.000Z'),
    );
    writeHistoryEntry(
      path.join(homeDirectory, 'Library', 'Application Support', 'brewly', 'history'),
      entry,
    );
    state.agent.undo = [entry.id];
    writeConfigState(getConfigStatePath(homeDirectory), state);
    const undoState = prepareHistoryNavigation('agent', 'undo', { homeDirectory });
    expect(undoState.agent.pending?.source).toBe('undo');
    expect(undoState.agent.pending?.historyId).toBe(entry.id);
    expect(() => prepareHistoryNavigation('agent', 'redo', { homeDirectory })).toThrow(
      'while changes are pending',
    );
    markConfigApplied('agent', { homeDirectory });
    cancelConfig('agent', { homeDirectory });
    state.agent.undo = [];
    writeConfigState(getConfigStatePath(homeDirectory), state);
    expect(() => prepareHistoryNavigation('agent', 'undo', { homeDirectory })).toThrow(
      'No undo history',
    );
    state.agent.undo = ['missing'];
    writeConfigState(getConfigStatePath(homeDirectory), state);
    expect(() => prepareHistoryNavigation('agent', 'undo', { homeDirectory })).toThrow(
      'could not be read',
    );
    state.agent.undo = [];
    state.agent.redo = [entry.id];
    writeConfigState(getConfigStatePath(homeDirectory), state);
    expect(prepareHistoryNavigation('agent', 'redo', { homeDirectory }).agent.pending?.source).toBe(
      'redo',
    );
    markConfigApplied('agent', { homeDirectory });
  });

  it('rejects history navigation when no effective configuration exists', () => {
    const state = createEmptyConfigState();
    const entry = createHistoryEntry(
      'agent',
      1,
      beforeSnapshot(loadConfig()),
      beforeSnapshot(loadConfig({ IDLE_DAYS: 'weekend' })),
      'manual',
      new Date('2026-10-27T13:00:00.000Z'),
    );
    writeHistoryEntry(
      path.join(homeDirectory, 'Library', 'Application Support', 'brewly', 'history'),
      entry,
    );
    state.agent.undo = [entry.id];
    writeConfigState(getConfigStatePath(homeDirectory), state);
    expect(() => prepareHistoryNavigation('agent', 'undo', { homeDirectory })).toThrow(
      'before a configuration is applied',
    );
  });

  it('navigates power history independently from agent history', () => {
    const config = loadConfig();
    writeAgentConfig(getWorkflowPaths(homeDirectory).agentConfigPath, config, 5, 'test');
    const entry = createHistoryEntry(
      'power',
      1,
      beforeSnapshot(config),
      { ...beforeSnapshot(config), powerOnOffsetMinutes: 10 },
      'manual',
      new Date('2026-10-27T14:00:00.000Z'),
    );
    const state = createEmptyConfigState();
    state.power.undo = [entry.id];
    writeHistoryEntry(
      path.join(homeDirectory, 'Library', 'Application Support', 'brewly', 'history'),
      entry,
    );
    writeConfigState(getConfigStatePath(homeDirectory), state);
    expect(
      prepareHistoryNavigation('power', 'undo', { homeDirectory }).power.pending?.config
        .powerOnOffsetMinutes,
    ).toBe(5);
  });

  it('records a successful application and advances undo history', () => {
    const paths = getWorkflowPaths(homeDirectory);
    const config = loadConfig({ IDLE_DAYS: 'working_days' });
    writeAgentConfig(paths.agentConfigPath, config, 5, 'test');
    prepareConfig('agent', { IDLE_DAYS: 'weekend' }, { homeDirectory });
    const state = markConfigApplied('agent', {
      homeDirectory,
      now: new Date('2026-10-27T15:00:00.000Z'),
    });
    expect(state.agent.pending).toBeNull();
    expect(state.agent.undo).toHaveLength(1);
    expect(
      fs.existsSync(
        path.join(
          homeDirectory,
          'Library',
          'Application Support',
          'brewly',
          'history',
          'agent',
          `${state.agent.currentId}.json`,
        ),
      ),
    ).toBe(true);
  });

  it('rejects applying a missing pending change or an unconfigured scope', () => {
    expect(() => markConfigApplied('agent', { homeDirectory })).toThrow('No pending agent');
    prepareConfig('agent', { IDLE_DAYS: 'weekend' }, { homeDirectory });
    expect(() => markConfigApplied('agent', { homeDirectory })).toThrow('effective configuration');
  });

  it('cleans old unreferenced history while protecting navigation entries', () => {
    const historyDirectory = path.join(
      homeDirectory,
      'Library',
      'Application Support',
      'brewly',
      'history',
      'agent',
    );
    fs.mkdirSync(historyDirectory, { recursive: true });
    for (const id of ['100000-000001', '200000-000002', '300000-000003'])
      fs.writeFileSync(path.join(historyDirectory, `${id}.json`), '{}');
    const state = createEmptyConfigState();
    state.agent.undo = ['100000-000001'];
    writeConfigState(getConfigStatePath(homeDirectory), state);
    const result = cleanupConfigHistory('agent', { homeDirectory, keep: 0 });
    expect(result.removed).toEqual(['agent/300000-000003.json', 'agent/200000-000002.json']);
    expect(result.retained).toEqual(['agent/100000-000001.json']);
    expect(cleanupConfigHistory(undefined, { homeDirectory, olderThanMs: 1, keep: 1 }).scope).toBe(
      'all',
    );
  });
});

/**
 * @function beforeSnapshot
 * @description Creates the persisted snapshot shape used by the history navigation test.
 * @param config - Runtime configuration to normalize.
 * @returns A configuration snapshot.
 */
function beforeSnapshot(config: ReturnType<typeof loadConfig>): ConfigSnapshot {
  return {
    intervalMs: config.intervalMs,
    idleThresholdSeconds: config.idleThresholdSeconds,
    startTime: config.startTime,
    endTime: config.endTime,
    days: config.days,
    timezone: config.timezone,
    action: config.action,
    logFile: config.logFile,
    powerOnOffsetMinutes: config.powerOnOffsetMinutes,
  };
}
