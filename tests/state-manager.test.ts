import { describe, it, expect } from 'vitest';
import { StateManager, computeStats, createEmptyState } from '../src/state/state-manager.js';
import type { StateBackend } from '../src/state/backend.js';
import type { ImportState } from '../src/types/state.js';
import type { ScannedFile } from '../src/scanner/file-scanner.js';

class FakeBackend implements StateBackend {
  saved: ImportState | undefined;
  saveCount = 0;
  constructor(private initial?: ImportState) {}
  async load(): Promise<ImportState | undefined> {
    return this.initial;
  }
  async save(state: ImportState): Promise<void> {
    this.saveCount += 1;
    // Deep clone to simulate a real serialize/deserialize round-trip.
    this.saved = JSON.parse(JSON.stringify(state));
  }
  async close(): Promise<void> {}
}

function scanned(name: string, dataType: ScannedFile['dataType'] = 'gpx'): ScannedFile {
  return {
    filePath: `/data/${name}`,
    fileName: name,
    size: 100,
    mtimeMs: 1000,
    extension: dataType,
    dataType,
  };
}

async function newManager(backend: StateBackend = new FakeBackend()): Promise<StateManager> {
  return StateManager.create(backend, { sourceDir: '/data', minIntervalMs: 0 });
}

describe('computeStats', () => {
  it('counts statuses and retries', () => {
    const state = createEmptyState('/data');
    state.records['/a'] = {
      filePath: '/a',
      fileName: 'a',
      size: 1,
      checksum: 'x',
      dataType: 'gpx',
      status: 'uploaded',
      attempts: 3,
    };
    state.records['/b'] = {
      filePath: '/b',
      fileName: 'b',
      size: 1,
      checksum: 'y',
      dataType: 'gpx',
      status: 'failed',
      attempts: 1,
    };
    const stats = computeStats(state);
    expect(stats.total).toBe(2);
    expect(stats.uploaded).toBe(1);
    expect(stats.failed).toBe(1);
    expect(stats.retries).toBe(2); // (3-1) + (1-1)
  });
});

describe('StateManager', () => {
  it('registers new files as pending without duplicating', async () => {
    const manager = await newManager();
    expect(manager.registerFiles([scanned('a.gpx'), scanned('b.tcx', 'tcx')])).toBe(2);
    expect(manager.registerFiles([scanned('a.gpx')])).toBe(0); // already present
    const stats = manager.getStats();
    expect(stats.total).toBe(2);
    expect(stats.pending).toBe(2);
  });

  it('marks a file uploaded and indexes its checksum for dedup', async () => {
    const manager = await newManager();
    manager.registerFiles([scanned('a.gpx')]);
    manager.setChecksum('/data/a.gpx', 'sum-1');
    manager.incrementAttempt('/data/a.gpx');
    manager.markStarted('/data/a.gpx');
    manager.markUploaded('/data/a.gpx', { uploadId: 10, activityId: 99 });

    const record = manager.getRecord('/data/a.gpx');
    expect(record?.status).toBe('uploaded');
    expect(record?.activityId).toBe(99);
    expect(manager.findUploadedByChecksum('sum-1')).toMatchObject({ activityId: 99 });
    expect(manager.getWorkQueue()).toHaveLength(0);
  });

  it('includes failed records in the queue only when requested', async () => {
    const manager = await newManager();
    manager.registerFiles([scanned('a.gpx')]);
    manager.markFailed('/data/a.gpx', 'network');
    expect(manager.getWorkQueue()).toHaveLength(0);
    expect(manager.getWorkQueue({ includeFailed: true })).toHaveLength(1);
  });

  it('treats interrupted (uploading) records as resumable work', async () => {
    const manager = await newManager();
    manager.registerFiles([scanned('a.gpx')]);
    manager.setUploadId('/data/a.gpx', 55);
    manager.markStarted('/data/a.gpx');
    const queue = manager.getWorkQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].uploadId).toBe(55);
  });

  it('persists on flush and can be reloaded (resume)', async () => {
    const backend = new FakeBackend();
    const manager = await newManager(backend);
    manager.registerFiles([scanned('a.gpx')]);
    manager.setChecksum('/data/a.gpx', 'sum-1');
    manager.markUploaded('/data/a.gpx', { uploadId: 1, activityId: 2 });
    await manager.flush();
    expect(backend.saved).toBeDefined();

    const resumed = await StateManager.create(new FakeBackend(backend.saved), {
      sourceDir: '/data',
    });
    expect(resumed.getStats().uploaded).toBe(1);
    expect(resumed.findUploadedByChecksum('sum-1')).toBeDefined();
  });

  it('throws when updating an unknown record', async () => {
    const manager = await newManager();
    expect(() => manager.markUploaded('/data/missing.gpx', {})).toThrow(/No record/);
  });
});
