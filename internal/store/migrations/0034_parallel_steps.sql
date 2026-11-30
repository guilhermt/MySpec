-- A step runs in a worktree of its own, next to the worktree of its task: a
-- worktree is now keyed by its item and its step, 0 for the worktree of the
-- item itself.
CREATE TABLE worktrees_of_step (
    item_id    TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
    step       INTEGER NOT NULL DEFAULT 0, -- 0: the worktree of the item; n: the place of step n
    repo_path  TEXT NOT NULL,              -- the clone git runs in for this worktree
    path       TEXT NOT NULL,
    branch     TEXT NOT NULL,              -- '' for a worktree on a detached HEAD
    base       TEXT NOT NULL DEFAULT '',   -- the ref the branch was created from: origin/dev, or the branch of the task for a step
    created_at TEXT NOT NULL,
    PRIMARY KEY (item_id, step)
) STRICT;
INSERT INTO worktrees_of_step (item_id, step, repo_path, path, branch, base, created_at)
    SELECT item_id, 0, repo_path, path, branch, base, created_at FROM worktrees;
DROP TABLE worktrees;
ALTER TABLE worktrees_of_step RENAME TO worktrees;

-- A divergence belongs to a conversation: several steps of a task may each
-- have one open.
CREATE TABLE divergences_of_stage (
    item_id    TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
    stage      TEXT NOT NULL,  -- the conversation it belongs to, as session.Key.Stage
    kind       TEXT NOT NULL,  -- divergence.Kind
    facts      TEXT NOT NULL,  -- divergence.Facts as JSON
    started_at TEXT NOT NULL,
    PRIMARY KEY (item_id, stage)
) STRICT;
INSERT INTO divergences_of_stage (item_id, stage, kind, facts, started_at)
    SELECT item_id, stage, kind, facts, started_at FROM divergences;
DROP TABLE divergences;
ALTER TABLE divergences_of_stage RENAME TO divergences;

-- The conflict of a step whose commit did not go onto the branch of the task.
ALTER TABLE steps ADD COLUMN conflict_commit TEXT NOT NULL DEFAULT '';  -- the commit of the step that conflicted
ALTER TABLE steps ADD COLUMN conflict_base   TEXT NOT NULL DEFAULT '';  -- the commit the step had started on
ALTER TABLE steps ADD COLUMN conflict_files  TEXT NOT NULL DEFAULT '';  -- JSON array of the paths in conflict; kept after the resolution for the pass that reviews it
ALTER TABLE steps ADD COLUMN conflict_asked  INTEGER NOT NULL DEFAULT 0; -- the app asked the implementer to resolve it
ALTER TABLE steps ADD COLUMN resolution_review INTEGER NOT NULL DEFAULT 0; -- agent review: the next pass reviews a resolution
ALTER TABLE steps ADD COLUMN conflict_passes INTEGER NOT NULL DEFAULT 0;  -- passes that reviewed a resolution, which count as no round

-- A step already running when places came in finishes in the worktree of its
-- task; every other step without a place has none yet.
ALTER TABLE steps ADD COLUMN in_task_worktree INTEGER NOT NULL DEFAULT 0;
UPDATE steps SET in_task_worktree = 1 WHERE status IN ('started', 'committing', 'conflicted');

-- The pause of a task in implementation, which holds every step; '' when it
-- is not paused.
ALTER TABLE tasks ADD COLUMN paused_at TEXT NOT NULL DEFAULT '';
