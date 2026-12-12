-- A board kept only in MySpec: its cards never go to GitHub.
CREATE TABLE local_boards (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    next_number INTEGER NOT NULL DEFAULT 1, -- the number the next card gets; never goes back
    created_at  TEXT NOT NULL
) STRICT;

-- The repositories a local board manages. A repository is on any number of
-- local boards, and leaves them when it leaves MySpec.
CREATE TABLE local_board_repositories (
    board_id      TEXT NOT NULL REFERENCES local_boards (id) ON DELETE CASCADE,
    repository_id TEXT NOT NULL REFERENCES repositories (id) ON DELETE CASCADE,
    PRIMARY KEY (board_id, repository_id)
) STRICT;

-- The cards of a local board. The repository is kept by name, with no foreign
-- key: a card stays on the board when its repository leaves it.
CREATE TABLE local_cards (
    board_id   TEXT NOT NULL REFERENCES local_boards (id) ON DELETE CASCADE,
    number     INTEGER NOT NULL,
    owner      TEXT NOT NULL,
    name       TEXT NOT NULL,
    title      TEXT NOT NULL,
    body       TEXT NOT NULL DEFAULT '',
    status     TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'in_progress', 'done')), -- an epic's own is derived, never read
    epic       INTEGER,                    -- the number of its epic on the same board; NULL without one
    epic_draft INTEGER NOT NULL DEFAULT 0, -- 1: recorded from an epic draft, so an epic even without cards
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (board_id, number)
) STRICT;

-- What a card of a local board depends on, in the order the discussions added it.
CREATE TABLE local_card_dependencies (
    board_id   TEXT NOT NULL,
    number     INTEGER NOT NULL,
    depends_on INTEGER NOT NULL,
    position   INTEGER NOT NULL,
    PRIMARY KEY (board_id, number, depends_on),
    FOREIGN KEY (board_id, number) REFERENCES local_cards (board_id, number) ON DELETE CASCADE,
    FOREIGN KEY (board_id, depends_on) REFERENCES local_cards (board_id, number) ON DELETE CASCADE
) STRICT;

-- The card of a task may be a card of a local board: number is then the
-- number on that board, url is ''.
ALTER TABLE task_cards ADD COLUMN local INTEGER NOT NULL DEFAULT 0;

-- The kind of the board of a discussion, fixed at its creation.
ALTER TABLE discussions ADD COLUMN board_kind TEXT NOT NULL DEFAULT 'github'
    CHECK (board_kind IN ('github', 'local'));

-- A draft of the New discussion dialog may be of a local board, so it no
-- longer has a foreign key to boards: removing a board deletes its drafts.
CREATE TABLE new_discussion_drafts_any (
    id         TEXT PRIMARY KEY,
    board_id   TEXT NOT NULL,  -- a board of either kind
    title      TEXT NOT NULL,  -- as the user typed it; '' for none
    text       TEXT NOT NULL,  -- what to discuss, as typed; '' for none
    created_at TEXT NOT NULL,
    saved_at   TEXT NOT NULL
) STRICT;
INSERT INTO new_discussion_drafts_any (id, board_id, title, text, created_at, saved_at)
    SELECT id, board_id, title, text, created_at, saved_at FROM new_discussion_drafts;
DROP TABLE new_discussion_drafts;
ALTER TABLE new_discussion_drafts_any RENAME TO new_discussion_drafts;

CREATE INDEX new_discussion_drafts_board ON new_discussion_drafts (board_id);
