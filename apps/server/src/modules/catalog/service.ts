import { platformInputSchema, type Catalog, type Platform, type PlatformInput } from '@poker/shared';
import type { Db } from '../../db/connection.js';
import { mapSqliteError, notFound, writeAudit } from '../../lib/audit.js';
import { parseInput } from '../../lib/errors.js';

interface PlatformRow {
  id: number;
  name: string;
  kind: Platform['kind'];
  is_active: number;
  notes: string | null;
  usage_count: number;
}

export class CatalogService {
  constructor(
    private readonly db: Db,
    private readonly opts: { timezone: string; now: () => string },
  ) {}

  listPlatforms(): Platform[] {
    const rows = this.db
      .prepare(
        `SELECT p.id, p.name, p.kind, p.is_active, p.notes,
                (SELECT COUNT(*) FROM game_sessions g WHERE g.platform_id = p.id)
              + (SELECT COUNT(*) FROM tournaments t WHERE t.platform_id = p.id)
              + (SELECT COUNT(*) FROM bankroll_accounts a WHERE a.platform_id = p.id) AS usage_count
           FROM poker_platforms p ORDER BY p.is_active DESC, p.name COLLATE NOCASE`,
      )
      .all() as PlatformRow[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      isActive: r.is_active === 1,
      notes: r.notes,
      usageCount: r.usage_count,
    }));
  }

  getPlatform(id: number): Platform {
    const p = this.listPlatforms().find((x) => x.id === id);
    if (!p) throw notFound('Plattform');
    return p;
  }

  createPlatform(raw: PlatformInput): Platform {
    const input = parseInput(platformInputSchema, raw);
    const now = this.opts.now();
    try {
      const id = Number(
        this.db
          .prepare(
            `INSERT INTO poker_platforms (name, kind, is_active, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(input.name, input.kind, input.isActive ? 1 : 0, input.notes, now, now).lastInsertRowid,
      );
      writeAudit(this.db, {
        entityType: 'platform',
        entityId: id,
        action: 'create',
        before: null,
        after: input,
        at: now,
      });
      return this.getPlatform(id);
    } catch (e) {
      mapSqliteError(e, 'Eine Plattform mit diesem Namen existiert bereits.');
    }
  }

  updatePlatform(id: number, raw: PlatformInput): Platform {
    const before = this.getPlatform(id);
    const input = parseInput(platformInputSchema, raw);
    const now = this.opts.now();
    try {
      this.db
        .prepare(
          'UPDATE poker_platforms SET name = ?, kind = ?, is_active = ?, notes = ?, updated_at = ? WHERE id = ?',
        )
        .run(input.name, input.kind, input.isActive ? 1 : 0, input.notes, now, id);
    } catch (e) {
      mapSqliteError(e, 'Eine Plattform mit diesem Namen existiert bereits.');
    }
    writeAudit(this.db, {
      entityType: 'platform',
      entityId: id,
      action: 'update',
      before: { ...before },
      after: { ...before, ...input },
      at: now,
    });
    return this.getPlatform(id);
  }

  deletePlatform(id: number): void {
    const p = this.getPlatform(id);
    if (p.usageCount > 0) {
      throw mapSqliteError({ code: 'SQLITE_CONSTRAINT_FOREIGNKEY' });
    }
    this.db.prepare('DELETE FROM poker_platforms WHERE id = ?').run(id);
    writeAudit(this.db, {
      entityType: 'platform',
      entityId: id,
      action: 'delete',
      before: { ...p },
      after: null,
      at: this.opts.now(),
    });
  }

  catalog(): Catalog {
    return {
      platforms: this.listPlatforms(),
      variants: this.db
        .prepare('SELECT id, code, name FROM poker_variants ORDER BY sort_order')
        .all() as Catalog['variants'],
      formats: this.db
        .prepare('SELECT id, code, name, category FROM game_formats ORDER BY sort_order')
        .all() as Catalog['formats'],
      accounts: (
        this.db
          .prepare(
            'SELECT id, name, platform_id, is_archived FROM bankroll_accounts ORDER BY is_archived, sort_order, name COLLATE NOCASE',
          )
          .all() as { id: number; name: string; platform_id: number | null; is_archived: number }[]
      ).map((a) => ({ id: a.id, name: a.name, platformId: a.platform_id, isArchived: a.is_archived === 1 })),
      timezone: this.opts.timezone,
    };
  }
}
