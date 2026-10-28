import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createEmptyConfigState,
  createHistoryEntry,
  createPendingConfig,
  getConfigHistoryDirectory,
  getConfigStateDirectory,
  getConfigStatePath,
  readConfigState,
  readHistoryEntry,
  writeConfigState,
  writeHistoryEntry,
} from '../../src/configState';
import type { ConfigSnapshot } from '../../src/configHistory/types';

const snapshot: ConfigSnapshot = {
  intervalMs: 600000,
  idleThresholdSeconds: 540,
  startTime: '07:00',
  endTime: '17:00',
  days: [1, 3, 4, 5],
  timezone: 'America/Monterrey',
  action: 'hid-event',
  logFile: null,
  powerOnOffsetMinutes: 5,
};

describe('configState', () => {
  test('resolves managed paths and provides backward-compatible state', () => {
    expect(getConfigStateDirectory('/Users/example')).toBe(
      '/Users/example/Library/Application Support/brewly',
    );
    expect(getConfigStatePath('/Users/example')).toContain('config-state.json');
    expect(getConfigHistoryDirectory('/Users/example')).toContain('/history');
    expect(createEmptyConfigState().agent.pending).toBeNull();
    expect(readConfigState(path.join(os.tmpdir(), 'missing-config-state.json')).version).toBe(1);
    expect(getConfigStateDirectory()).toContain('Application Support/brewly');
    expect(getConfigStatePath()).toContain('config-state.json');
    expect(getConfigHistoryDirectory()).toContain('/history');
  });

  test('persists compact state and pending changes', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'brewly-config-state-'));
    const filePath = path.join(directory, 'config-state.json');
    const state = createEmptyConfigState();
    state.agent.pending = createPendingConfig('agent', snapshot);
    writeConfigState(filePath, state);
    expect(readConfigState(filePath).agent.pending?.config).toEqual(snapshot);
    expect(fs.readFileSync(filePath, 'utf8')).not.toContain('\n  ');
  });

  test('falls back when persisted state is malformed or incomplete', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'brewly-config-invalid-'));
    const filePath = path.join(directory, 'config-state.json');
    fs.writeFileSync(filePath, '{invalid');
    expect(readConfigState(filePath).agent.undo).toEqual([]);
    fs.writeFileSync(filePath, JSON.stringify({ version: 2 }));
    expect(readConfigState(filePath).power.redo).toEqual([]);
    fs.writeFileSync(
      filePath,
      JSON.stringify({ version: 1, agent: {}, power: createEmptyConfigState().power }),
    );
    expect(readConfigState(filePath).agent.pending).toBeNull();
    fs.writeFileSync(filePath, 'null');
    expect(readConfigState(filePath).power.pending).toBeNull();
  });

  test('creates and writes compact timestamped history entries', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'brewly-config-history-'));
    const changed = { ...snapshot, days: [1, 2, 3, 4, 5] };
    const entry = createHistoryEntry(
      'agent',
      1,
      snapshot,
      changed,
      'manual',
      new Date('2026-10-27T13:26:48.451Z'),
    );
    expect(entry.id).toBe('1793107608451-000001');
    expect(entry.changes.days).toEqual({ from: [1, 3, 4, 5], to: [1, 2, 3, 4, 5] });
    const filePath = writeHistoryEntry(directory, entry);
    expect(filePath).toContain('/agent/1793107608451-000001.json');
    expect(JSON.parse(fs.readFileSync(filePath, 'utf8')).scope).toBe('agent');
    expect(readHistoryEntry(directory, 'agent', entry.id)).toEqual(entry);
    expect(readHistoryEntry(directory, 'power', entry.id)).toBeNull();
    fs.writeFileSync(path.join(directory, 'agent', 'invalid.json'), '{invalid');
    expect(readHistoryEntry(directory, 'agent', 'invalid')).toBeNull();
    fs.writeFileSync(
      path.join(directory, 'agent', 'wrong.json'),
      JSON.stringify({ id: 'other', scope: 'agent', changes: {} }),
    );
    expect(readHistoryEntry(directory, 'agent', 'wrong')).toBeNull();
    expect(createHistoryEntry('agent', 2, snapshot, snapshot, 'manual').changes).toEqual({});
  });
});
