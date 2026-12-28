import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';

/**
 * Maintains the stored playlist aggregates (`playlist.duration_seconds` and
 * `playlist_preacher`, migration 022) for a set of playlists.
 *
 * Every statement is set-based over the whole affected playlist list and runs
 * on the caller's transaction manager — the recalc is atomic with the mutation
 * that changed playlist membership, and there is no per-playlist loop or
 * incremental counter drift.
 */
@Injectable()
export class PlaylistAggregatesService {
  async recalculatePlaylistAggregates(
    manager: EntityManager,
    playlistIds: string[],
  ): Promise<void> {
    if (!playlistIds.length) {
      return;
    }
    const ids = [...new Set(playlistIds)];

    // duration_seconds — all-or-nothing: COUNT(*) counts every linked sermon,
    // COUNT(s.duration) only the ones with a known duration. If they differ,
    // the total is unknown → NULL (never a partial sum).
    await manager.query(
      `UPDATE playlist
          SET duration_seconds = sub.duration
         FROM (
           SELECT ps."playlistId" AS playlist_id,
                  CASE WHEN COUNT(*) = COUNT(s.duration) THEN COALESCE(SUM(s.duration), 0) ELSE NULL END AS duration
             FROM playlist_sermons_sermon ps
             JOIN sermon s ON s.id = ps."sermonId"
            WHERE ps."playlistId" = ANY($1)
            GROUP BY ps."playlistId"
         ) sub
        WHERE playlist.id = sub.playlist_id`,
      [ids],
    );

    // Playlists with no sermons left (or never any) have duration 0; the
    // subquery above does not touch them at all.
    await manager.query(
      `UPDATE playlist
          SET duration_seconds = 0
        WHERE id = ANY($1)
          AND duration_seconds IS DISTINCT FROM 0
          AND NOT EXISTS (
            SELECT 1 FROM playlist_sermons_sermon ps WHERE ps."playlistId" = playlist.id
          )`,
      [ids],
    );

    // playlist_preacher — replace-set: DELETE then INSERT DISTINCT from the
    // membership graph, one statement each for the whole list.
    await manager.query(
      `DELETE FROM playlist_preacher WHERE playlist_id = ANY($1)`,
      [ids],
    );
    await manager.query(
      `INSERT INTO playlist_preacher (playlist_id, preacher_id)
       SELECT DISTINCT ps."playlistId", sp.preacher_id
         FROM playlist_sermons_sermon ps
         JOIN sermon_preacher sp ON sp.sermon_id = ps."sermonId"
        WHERE ps."playlistId" = ANY($1)`,
      [ids],
    );
  }
}
