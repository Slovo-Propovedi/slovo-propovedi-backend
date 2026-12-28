import { Test, TestingModule } from '@nestjs/testing';
import { EntityManager } from 'typeorm';
import { PlaylistAggregatesService } from './playlist-aggregates.service';

describe('PlaylistAggregatesService', () => {
  let service: PlaylistAggregatesService;
  let manager: { query: jest.Mock };

  beforeEach(async () => {
    manager = { query: jest.fn().mockResolvedValue([]) };
    const module: TestingModule = await Test.createTestingModule({
      providers: [PlaylistAggregatesService],
    }).compile();
    service = module.get(PlaylistAggregatesService);
  });

  const asEntityManager = () => manager as unknown as EntityManager;
  const queries = (): Array<{ sql: string; params: unknown[] }> =>
    manager.query.mock.calls.map(([sql, params]: [string, unknown[]]) => ({
      sql,
      params,
    }));

  it('is a no-op for an empty playlist list (no SQL is sent)', async () => {
    await service.recalculatePlaylistAggregates(asEntityManager(), []);

    expect(manager.query).not.toHaveBeenCalled();
  });

  it('sends the same deduplicated playlist id list to every statement', async () => {
    await service.recalculatePlaylistAggregates(asEntityManager(), [
      'p-1',
      'p-1',
      'p-2',
    ]);

    const statements = queries();
    expect(statements).toHaveLength(4);
    for (const statement of statements) {
      expect(statement.params).toEqual([['p-1', 'p-2']]);
      expect(statement.sql).toContain('ANY($1)');
    }
  });

  it('recomputes duration_seconds all-or-nothing from the sermon membership', async () => {
    await service.recalculatePlaylistAggregates(asEntityManager(), ['p-1']);

    const [durationUpdate] = queries();
    // Fully-known durations sum up; a single unknown duration makes the whole
    // playlist duration NULL (never a partial sum).
    expect(durationUpdate.sql).toContain(
      'CASE WHEN COUNT(*) = COUNT(s.duration) THEN COALESCE(SUM(s.duration), 0) ELSE NULL END',
    );
    expect(durationUpdate.sql).toContain('playlist_sermons_sermon');
    expect(durationUpdate.sql).toContain('s."sermonId"');
    expect(durationUpdate.sql).toContain('WHERE playlist.id = sub.playlist_id');
  });

  it('sets duration_seconds to 0 for playlists without sermons', async () => {
    await service.recalculatePlaylistAggregates(asEntityManager(), ['p-1']);

    const emptyPlaylistUpdate = queries()[1];
    expect(emptyPlaylistUpdate.sql).toContain('SET duration_seconds = 0');
    expect(emptyPlaylistUpdate.sql).toContain(
      'duration_seconds IS DISTINCT FROM 0',
    );
    expect(emptyPlaylistUpdate.sql).toContain('NOT EXISTS');
    expect(emptyPlaylistUpdate.sql).toContain('playlist_sermons_sermon');
  });

  it('partially-null durations produce NULL while a fully-filled playlist sums up', async () => {
    await service.recalculatePlaylistAggregates(asEntityManager(), ['p-1']);

    const durationSql = queries()[0].sql;
    // COUNT(*) counts every linked sermon, COUNT(s.duration) only the known
    // ones: equality means every sermon has a duration → SUM is safe.
    expect(durationSql).toContain('COUNT(*) = COUNT(s.duration)');
    expect(durationSql).toContain('ELSE NULL');
    expect(durationSql).toContain('COALESCE(SUM(s.duration), 0)');
  });

  it('replaces playlist_preacher with DELETE followed by INSERT DISTINCT', async () => {
    await service.recalculatePlaylistAggregates(asEntityManager(), ['p-1']);

    const [, , deleteStatement, insertStatement] = queries();
    expect(deleteStatement.sql).toContain(
      'DELETE FROM playlist_preacher WHERE playlist_id = ANY($1)',
    );
    expect(insertStatement.sql).toContain(
      'INSERT INTO playlist_preacher (playlist_id, preacher_id)',
    );
    expect(insertStatement.sql).toContain('SELECT DISTINCT');
    expect(insertStatement.sql).toContain('sermon_preacher');
    expect(insertStatement.sql).toContain('sp.sermon_id = ps."sermonId"');
  });
});
