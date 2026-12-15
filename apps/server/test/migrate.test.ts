import { copyFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { currentSchemaVersion, loadMigrations, migrate } from '../src/db/migrate.js';
import { LATEST_SCHEMA, MIGRATIONS_DIR, removeDir, tempDir } from './helpers.js';

const dirs: string[] = [];
const newDir = () => {
  const d = tempDir();
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach(removeDir));

describe('Migrationen', () => {
  it('legen das Basisschema inkl. Stammdaten an', async () => {
    const db = openDatabase(':memory:');
    const result = await migrate(db, loadMigrations(MIGRATIONS_DIR));
    expect(result.applied).toEqual(Array.from({ length: LATEST_SCHEMA }, (_, i) => i + 1));
    expect(currentSchemaVersion(db)).toBe(LATEST_SCHEMA);
    const variants = db.prepare('SELECT code FROM poker_variants ORDER BY sort_order').all();
    expect(variants).toEqual([{ code: 'NLH' }, { code: 'PLO' }]);
    const formats = db.prepare('SELECT code, category FROM game_formats ORDER BY sort_order').all();
    expect(formats).toEqual([
      { code: 'CASH', category: 'cash' },
      { code: 'MTT', category: 'tournament' },
      { code: 'SNG', category: 'tournament' },
      { code: 'SPIN', category: 'tournament' },
    ]);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    db.close();
  });

  it('sind idempotent', async () => {
    const db = openDatabase(':memory:');
    await migrate(db, loadMigrations(MIGRATIONS_DIR));
    const second = await migrate(db, loadMigrations(MIGRATIONS_DIR));
    expect(second.applied).toEqual([]);
    expect(second.backupFile).toBeNull();
    db.close();
  });

  it('brechen ab, wenn eine angewendete Migration nachträglich verändert wurde', async () => {
    const dir = newDir();
    writeFileSync(join(dir, '001_test.sql'), 'CREATE TABLE a (id INTEGER);');
    const db = openDatabase(':memory:');
    await migrate(db, loadMigrations(dir));
    writeFileSync(join(dir, '001_test.sql'), 'CREATE TABLE a (id INTEGER, x TEXT);');
    await expect(migrate(db, loadMigrations(dir))).rejects.toThrow(/Prüfsumme/);
    db.close();
  });

  it('lehnen eine Datenbank mit unbekannter, neuerer Schema-Version ab', async () => {
    const dir = newDir();
    writeFileSync(join(dir, '001_a.sql'), 'CREATE TABLE a (id INTEGER);');
    writeFileSync(join(dir, '002_b.sql'), 'CREATE TABLE b (id INTEGER);');
    const db = openDatabase(':memory:');
    await migrate(db, loadMigrations(dir));
    const older = newDir();
    copyFileSync(join(dir, '001_a.sql'), join(older, '001_a.sql'));
    await expect(migrate(db, loadMigrations(older))).rejects.toThrow(/neuere App-Version/);
    db.close();
  });

  it('verlangen lückenlose Nummerierung', () => {
    const dir = newDir();
    writeFileSync(join(dir, '001_a.sql'), 'SELECT 1;');
    writeFileSync(join(dir, '003_c.sql'), 'SELECT 1;');
    expect(() => loadMigrations(dir)).toThrow(/lückenlos/);
  });

  it('rollen eine fehlerhafte Migration vollständig zurück', async () => {
    const dir = newDir();
    writeFileSync(join(dir, '001_a.sql'), 'CREATE TABLE a (id INTEGER); INSERT INTO gibtsnicht VALUES (1);');
    const db = openDatabase(':memory:');
    await expect(migrate(db, loadMigrations(dir))).rejects.toThrow();
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'a'").get()).toBeUndefined();
    expect(currentSchemaVersion(db)).toBe(0);
    db.close();
  });

  it('sichern eine bestehende Datenbank vor neuen Migrationen', async () => {
    const dir = newDir();
    const data = newDir();
    writeFileSync(join(dir, '001_a.sql'), 'CREATE TABLE a (id INTEGER); INSERT INTO a VALUES (42);');
    const dbFile = join(data, 'db', 'poker.db');
    const backupDir = join(data, 'backups');
    let db = openDatabase(dbFile);
    const first = await migrate(db, loadMigrations(dir), { backupDir });
    expect(first.backupFile).toBeNull(); // neue DB: keine Sicherung nötig
    db.close();

    writeFileSync(join(dir, '002_b.sql'), 'CREATE TABLE b (id INTEGER);');
    db = openDatabase(dbFile);
    const second = await migrate(db, loadMigrations(dir), { backupDir });
    db.close();
    expect(second.applied).toEqual([2]);
    expect(second.backupFile).not.toBeNull();
    expect(existsSync(second.backupFile!)).toBe(true);
    expect(readdirSync(backupDir)).toHaveLength(1);

    const backup = openDatabase(second.backupFile!);
    expect(currentSchemaVersion(backup)).toBe(1);
    expect(backup.prepare('SELECT id FROM a').get()).toEqual({ id: 42 });
    backup.close();
  });
});
