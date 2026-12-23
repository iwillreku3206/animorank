-- Export every replay as one JSONL file per practice session.
--
-- A replay is a PracticeSession with at least one SessionHistoryEntry. Each
-- file is named `<session-id>.jsonl` in `replay_dir` (below). The files are
-- written by psql, the client, using the permissions of the user running
-- psql -- the database role needs no file privileges.
--
-- Line 1 of each file is the session metadata needed to rebuild the replay
-- base; every later line is one history entry, in write order (`sequence`),
-- the order the session-replay plugin applies them.
--
-- Requires: `replay_dir` to exist on the machine running psql and to be
-- writable by the user running psql. The script does not create it. psql 13
-- or later is required for the per-query \g options used to generate the
-- command file.
--
-- Run with psql, from the repository root:
--   psql "$DATABASE_URL" -f scripts/export-replays.sql
-- or paste the whole file into an interactive psql session.
--
-- Exact bytes: the COPY below uses a CSV format whose delimiter (0x01) and
-- quote (0x02) never occur in JSONB's text output, so no field is ever
-- quoted or escaped and each row is written as its exact JSON text plus a
-- newline. Do not replace it with the default text format: that format
-- doubles backslashes, turning `\n` inside a JSON string into `\\n`.
--
-- psql has no loop construct, so the script first writes one
-- `COPY ... TO STDOUT` command per replay into a scratch file on the
-- client, then executes that file with `\i`. Each generated command ends
-- with `\g <file>`, making psql write the COPY stream to that client-side
-- file; `COPY ... TO STDOUT` needs no file privileges. The scratch file
-- itself is produced with per-query `\g` options, so no global \pset state
-- is changed.

\set ON_ERROR_STOP on

-- Output directory on the machine running psql. This is the only line to
-- change; keep it quoted.
\set replay_dir '/tmp/replays'

-- One write-out command per replay, as raw single-column text (no headers,
-- footers, or padding).
SELECT format(
$cmd$COPY (
  SELECT line
  FROM (
    -- The replay's base: the problem this session was for, the template
    -- frozen at session creation, and the session's saved sections.
    SELECT jsonb_build_object(
             'kind', 'session',
             'session_id', ps.id,
             'problem_id', ps.problem_id,
             'problem_name', p.name,
             'language', p.language,
             'uses_slots', p.uses_slots,
             'student_id', ps.student_id,
             'starter_code_snapshot', ps.starter_code_snapshot,
             'previous_state', ps.previous_state,
             'created_at', ps.created_at,
             'updated_at', ps.updated_at,
             'done', ps.done
           )::text AS line,
           0 AS ord,
           NULL::bigint AS seq
    FROM "PracticeSession" ps
    JOIN "Problem" p ON p.id = ps.problem_id
    WHERE ps.id = %1$L

    UNION ALL

    -- One line per recorded entry, in the order the replay applies them.
    SELECT jsonb_build_object(
             'id', e.id,
             'sequence', e.sequence,
             'timestamp', e.timestamp,
             'type', e.type,
             'data', e.data
           )::text,
           1,
           e.sequence
    FROM "SessionHistoryEntry" e
    WHERE e.practice_session_id = %1$L
  ) lines
  ORDER BY ord, seq
) TO STDOUT (
  FORMAT csv,
  DELIMITER E'\x01',
  QUOTE E'\x02',
  ESCAPE E'\x02'
)
\g %2$L$cmd$,
  s.session_id,
  :'replay_dir' || '/' || s.session_id::text || '.jsonl'
)
FROM (
  SELECT DISTINCT practice_session_id AS session_id
  FROM "SessionHistoryEntry"
) s
ORDER BY s.session_id
\g (format=unaligned tuples_only=on) /tmp/animorank-export.commands.sql

-- One file per replay, written by psql from the generated commands.
\i /tmp/animorank-export.commands.sql

-- The generated commands are no longer needed.
\! rm -f /tmp/animorank-export.commands.sql

SELECT count(DISTINCT practice_session_id) AS exported
FROM "SessionHistoryEntry" \gset
\echo 'exported' :exported 'replay(s) to' :replay_dir
