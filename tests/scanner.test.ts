import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inferDataType, normalizeExtensions, scanFiles } from '../src/scanner/file-scanner.js';

describe('inferDataType', () => {
  it('detects supported extensions case-insensitively', () => {
    expect(inferDataType('ride.gpx')).toBe('gpx');
    expect(inferDataType('RIDE.GPX')).toBe('gpx');
    expect(inferDataType('a.tcx')).toBe('tcx');
    expect(inferDataType('b.fit')).toBe('fit');
    expect(inferDataType('c.gpx.gz')).toBe('gpx.gz');
    expect(inferDataType('d.tcx.gz')).toBe('tcx.gz');
    expect(inferDataType('e.fit.gz')).toBe('fit.gz');
  });

  it('returns undefined for unsupported files', () => {
    expect(inferDataType('notes.txt')).toBeUndefined();
    expect(inferDataType('archive.zip')).toBeUndefined();
    expect(inferDataType('fitbit')).toBeUndefined();
    expect(inferDataType('noextension')).toBeUndefined();
  });
});

describe('normalizeExtensions', () => {
  it('defaults to all base types', () => {
    expect(normalizeExtensions()).toEqual(['gpx', 'tcx', 'fit']);
    expect(normalizeExtensions([])).toEqual(['gpx', 'tcx', 'fit']);
  });

  it('normalizes tokens and strips dots/gz', () => {
    expect(normalizeExtensions(['GPX', '.fit'])).toEqual(['gpx', 'fit']);
    expect(normalizeExtensions(['gpx.gz'])).toEqual(['gpx']);
  });

  it('throws when no valid extension is provided', () => {
    expect(() => normalizeExtensions(['zip', 'mp3'])).toThrow(/supported extensions/i);
  });
});

describe('scanFiles', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sbi-scan-'));
    await fs.mkdir(path.join(dir, 'sub'), { recursive: true });
    await fs.writeFile(path.join(dir, 'a.gpx'), '<gpx/>');
    await fs.writeFile(path.join(dir, 'b.tcx'), '<tcx/>');
    await fs.writeFile(path.join(dir, 'ignore.txt'), 'nope');
    await fs.writeFile(path.join(dir, 'sub', 'c.fit'), 'FIT');
    await fs.writeFile(path.join(dir, 'sub', 'd.gpx.gz'), 'gz');
    const old = new Date('2000-01-01T00:00:00Z');
    await fs.utimes(path.join(dir, 'b.tcx'), old, old);
  });

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('recursively finds supported files and ignores others', async () => {
    const files = await scanFiles(dir);
    const names = files.map((f) => f.fileName).sort();
    expect(names).toEqual(['a.gpx', 'b.tcx', 'c.fit', 'd.gpx.gz']);
  });

  it('honors recursive: false', async () => {
    const files = await scanFiles(dir, { recursive: false });
    const names = files.map((f) => f.fileName).sort();
    expect(names).toEqual(['a.gpx', 'b.tcx']);
  });

  it('filters by extension subset', async () => {
    const files = await scanFiles(dir, { extensions: ['gpx'] });
    const names = files.map((f) => f.fileName).sort();
    expect(names).toEqual(['a.gpx', 'd.gpx.gz']);
  });

  it('filters by modification time', async () => {
    const files = await scanFiles(dir, { newerThan: new Date('2020-01-01T00:00:00Z') });
    const names = files.map((f) => f.fileName);
    expect(names).not.toContain('b.tcx');
    expect(names).toContain('a.gpx');
  });

  it('supports an explicit match glob', async () => {
    const files = await scanFiles(dir, { match: '**/c.*' });
    expect(files.map((f) => f.fileName)).toEqual(['c.fit']);
  });

  it('throws for a missing directory', async () => {
    await expect(scanFiles(path.join(dir, 'does-not-exist'))).rejects.toThrow(/does not exist/i);
  });
});
