-- The deploys of a local board: whether the user turned them on.
CREATE TABLE local_board_deploys (
    board_id TEXT PRIMARY KEY REFERENCES local_boards (id) ON DELETE CASCADE,
    enabled  INTEGER NOT NULL DEFAULT 0   -- 1 when the board shows in Deploys
) STRICT;

-- The repositories whose deploys a local board manages. A repository marked
-- here is on the board and on no board of GitHub; store.pruneLocalDeploys
-- deletes the marks that stop being so.
CREATE TABLE local_deploy_repositories (
    board_id      TEXT NOT NULL REFERENCES local_boards (id) ON DELETE CASCADE,
    repository_id TEXT NOT NULL REFERENCES repositories (id) ON DELETE CASCADE,
    PRIMARY KEY (board_id, repository_id)
) STRICT;

CREATE INDEX local_deploy_repositories_repository ON local_deploy_repositories (repository_id);

-- The environments of a repository whose deploys only local boards manage,
-- shared by every local board that marks it. It exists while one marks it
-- (store.pruneLocalDeploys deletes it after the last mark).
CREATE TABLE local_deploy_environments (
    repository_id TEXT PRIMARY KEY REFERENCES repositories (id) ON DELETE CASCADE,
    environments  TEXT NOT NULL   -- JSON []deploys.Environment, in order; two at least
) STRICT;
