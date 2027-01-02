// Ordered schema migrations. Never edit a shipped migration; append a new one.
export const MIGRATIONS: string[] = [
  /* 1 */ `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    subject TEXT NOT NULL,
    authors TEXT NOT NULL DEFAULT '[]',
    language TEXT NOT NULL DEFAULT 'it',
    audience TEXT NOT NULL DEFAULT '',
    goals TEXT NOT NULL DEFAULT '',
    options TEXT NOT NULL DEFAULT '{}',
    stage TEXT NOT NULL DEFAULT 'sources',
    outline_rev_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    archived_at TEXT
  );

  CREATE TABLE resources (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    role TEXT NOT NULL,
    filename TEXT NOT NULL,
    url TEXT,
    sha256 TEXT NOT NULL,
    size INTEGER NOT NULL DEFAULT 0,
    path TEXT NOT NULL,
    included INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'queued',
    error TEXT,
    page_count INTEGER NOT NULL DEFAULT 0,
    meta TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX resources_project_sha ON resources(project_id, sha256);

  CREATE TABLE pages (
    id TEXT PRIMARY KEY,
    resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,
    label TEXT NOT NULL,
    text TEXT NOT NULL,
    quality TEXT NOT NULL,
    transcript TEXT,
    transcript_model TEXT,
    transcript_at TEXT
  );
  CREATE UNIQUE INDEX pages_resource_idx ON pages(resource_id, idx);
  -- Search over native text and transcripts. rowid mirrors pages.rowid.
  CREATE VIRTUAL TABLE pages_fts USING fts5(text, transcript, tokenize = 'unicode61 remove_diacritics 2');

  CREATE TABLE source_indexes (
    resource_id TEXT PRIMARY KEY REFERENCES resources(id) ON DELETE CASCADE,
    origin TEXT NOT NULL,
    entries TEXT NOT NULL
  );

  CREATE TABLE topics (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    aliases TEXT NOT NULL DEFAULT '[]',
    description TEXT NOT NULL DEFAULT '',
    prerequisites TEXT NOT NULL DEFAULT '[]',
    sources TEXT NOT NULL DEFAULT '[]',
    exam_sessions INTEGER NOT NULL DEFAULT 0,
    priority TEXT NOT NULL DEFAULT 'normal'
  );

  CREATE TABLE questions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    origin TEXT NOT NULL,
    resource_id TEXT,
    page_from INTEGER,
    page_to INTEGER,
    exam_group TEXT,
    exam_date TEXT,
    number TEXT,
    statement TEXT NOT NULL DEFAULT '',
    hint TEXT NOT NULL DEFAULT '',
    solution TEXT NOT NULL DEFAULT '',
    difficulty TEXT NOT NULL DEFAULT 'medio',
    topic_ids TEXT NOT NULL DEFAULT '[]',
    chapter_id TEXT,
    status TEXT NOT NULL DEFAULT 'draft',
    checks TEXT NOT NULL DEFAULT '[]',
    rev INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX questions_project ON questions(project_id, kind);

  CREATE TABLE outline_revisions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    outline TEXT NOT NULL,
    origin TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    approved_at TEXT
  );

  CREATE TABLE content_revisions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    node_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    markdown TEXT NOT NULL,
    origin TEXT NOT NULL,
    model TEXT,
    parent_rev_id TEXT,
    status TEXT NOT NULL,
    citations TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );
  CREATE INDEX content_node ON content_revisions(project_id, node_id, status);

  CREATE TABLE evidence_packets (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    node_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    query TEXT NOT NULL,
    answer TEXT NOT NULL,
    notes TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX evidence_node ON evidence_packets(project_id, node_id);

  CREATE TABLE assets (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    node_id TEXT,
    filename TEXT NOT NULL,
    mime TEXT NOT NULL,
    path TEXT NOT NULL,
    origin TEXT NOT NULL,
    spec TEXT,
    caption TEXT NOT NULL DEFAULT '',
    alt TEXT NOT NULL DEFAULT '',
    checks TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  CREATE TABLE enrichments (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    node_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    checks TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    snapshot TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    finished_at TEXT
  );

  CREATE TABLE tasks (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    label TEXT NOT NULL,
    -- Unique per run; lets handlers enqueue idempotently.
    key TEXT NOT NULL,
    input TEXT NOT NULL DEFAULT '{}',
    state TEXT NOT NULL DEFAULT 'queued',
    pool TEXT NOT NULL DEFAULT 'local',
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    lease_owner TEXT,
    lease_until INTEGER,
    retry_at INTEGER,
    provider TEXT,
    result TEXT,
    error TEXT,
    wait_reason TEXT,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
  );
  CREATE UNIQUE INDEX tasks_run_key ON tasks(run_id, key);
  CREATE INDEX tasks_state ON tasks(state);

  CREATE TABLE task_deps (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    dep_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    PRIMARY KEY (task_id, dep_id)
  );

  CREATE TABLE events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT,
    run_id TEXT,
    task_id TEXT,
    type TEXT NOT NULL,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT,
    run_id TEXT,
    task_id TEXT,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    role TEXT NOT NULL,
    input_tokens INTEGER,
    output_tokens INTEGER,
    ms INTEGER NOT NULL,
    ok INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE review_issues (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    node_id TEXT,
    question_id TEXT,
    rev_id TEXT,
    source TEXT NOT NULL,
    severity TEXT NOT NULL,
    category TEXT NOT NULL,
    quote TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL,
    suggestion TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open',
    resolution TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX issues_project ON review_issues(project_id, status);

  CREATE TABLE exports (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    path TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    size INTEGER NOT NULL,
    approved INTEGER NOT NULL,
    report TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE notebooks (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    remote_id TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE notebook_sources (
    resource_id TEXT PRIMARY KEY REFERENCES resources(id) ON DELETE CASCADE,
    notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
    remote_source_id TEXT,
    sha256 TEXT NOT NULL,
    -- 'uploading' is recorded before the remote call so a crash leaves an ambiguous, checkable state.
    status TEXT NOT NULL
  );
  `,
  // 2: producing task on AI revisions (checkpoint), topic-map fingerprint.
  `
  ALTER TABLE content_revisions ADD COLUMN task_id TEXT;
  CREATE INDEX content_task ON content_revisions(task_id) WHERE task_id IS NOT NULL;
  ALTER TABLE projects ADD COLUMN topic_fingerprint TEXT;
  `,
  // 3: question provenance. imported_at: the statement/solution were read from the source pages (set by question import).
  // edited_at: the author changed statement, hint or solution by hand; such text is never re-imported.
  `
  ALTER TABLE questions ADD COLUMN imported_at TEXT;
  ALTER TABLE questions ADD COLUMN edited_at TEXT;
  UPDATE questions SET imported_at = updated_at WHERE origin = 'authentic' AND checks LIKE '%"detail":"imported"%';
  -- Issues left waiting on a proposal that was superseded or is gone: open again.
  UPDATE review_issues SET status = 'open', resolution = ''
    WHERE status = 'proposed' AND resolution LIKE 'Proposal %'
      AND substr(resolution, 10) NOT IN (SELECT id FROM content_revisions WHERE status = 'proposal');
  `,
  // 4: a priority the author set by hand survives recomputation.
  `
  ALTER TABLE topics ADD COLUMN priority_locked INTEGER NOT NULL DEFAULT 0;
  `,
  // 5: the course program (parsed items and exam format) and alignment reports of a book against it.
  `
  CREATE TABLE course_programs (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    text TEXT NOT NULL DEFAULT '',
    url TEXT,
    source_text TEXT NOT NULL DEFAULT '',
    items TEXT NOT NULL DEFAULT '[]',
    exam_format TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'idle',
    error TEXT,
    parsed_at TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE alignment_reports (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    outline_rev_id TEXT NOT NULL,
    coverage TEXT NOT NULL DEFAULT '[]',
    findings TEXT NOT NULL DEFAULT '[]',
    model TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    applied_at TEXT,
    applied TEXT NOT NULL DEFAULT '[]',
    removed TEXT NOT NULL DEFAULT '[]',
    inputs TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX alignment_project ON alignment_reports(project_id);
  `,
  // 6: what a model call cost and how it ended. Rows from before stay valid: the new columns are NULL there.
  // attempt counts the calls of one runRole() invocation (1 first call, 2 repair or next route). fallback is 1 when the call ran on the role's fallback route.
  `
  ALTER TABLE usage ADD COLUMN cached_input_tokens INTEGER;
  ALTER TABLE usage ADD COLUMN cache_creation_tokens INTEGER;
  ALTER TABLE usage ADD COLUMN error_kind TEXT;
  ALTER TABLE usage ADD COLUMN attempt INTEGER;
  ALTER TABLE usage ADD COLUMN fallback INTEGER;
  `,
  // 7: the revision a Restore copied, so History can say that a version is a restore and which one. Null on every other revision, and on restores made before this.
  `
  ALTER TABLE content_revisions ADD COLUMN restored_from TEXT;
  `,
  // 8: every write of a question's text after it was split from its file, so an audit can see who changed what. The old_*
  // columns are NULL on the row that records a generated or author-made question's first text. origin: generated, imported
  // (read from the pages), revised (AI fix), author, backport (a fix carried back from the books repo), format (code repair), reference-dropped (a removed formula's reference
  // taken out). model is the model that wrote the text, when one did.
  `
  CREATE TABLE question_revisions (
    id TEXT PRIMARY KEY,
    question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    old_statement TEXT,
    old_hint TEXT,
    old_solution TEXT,
    statement TEXT NOT NULL,
    hint TEXT NOT NULL,
    solution TEXT NOT NULL,
    origin TEXT NOT NULL,
    model TEXT,
    task_id TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX question_revisions_question ON question_revisions(question_id, created_at);
  `,
  // 9: graph lint findings the author accepted, as "code:trace" keys (see lintKey in @smartbuilder/content).
  `
  ALTER TABLE enrichments ADD COLUMN lint_accepted TEXT NOT NULL DEFAULT '[]';
  `,
  // 10: the typed spec a graph was drawn from (GraphSpec in @smartbuilder/content), with the section quote of each trace. NULL on graphs drawn before.
  `
  ALTER TABLE enrichments ADD COLUMN spec TEXT;
  `,
  // 11: the section revision (content_revisions.id) the independent checker read when it last checked a graph. NULL when it never did.
  `
  ALTER TABLE enrichments ADD COLUMN checked_rev_id TEXT;
  `,
  // 12: chapter teaching plan produced before drafting a chapter's sections (thread, notation, per-section opening/ownership/examples/misconceptions).
  `
  CREATE TABLE chapter_plans (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    chapter_id TEXT NOT NULL,
    outline_rev_id TEXT NOT NULL,
    plan TEXT NOT NULL,
    model TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (project_id, chapter_id)
  );
  `,
  // 13: links found in a file's pages (annotations and printed addresses), one row per address and page. child_id is the
  // resource read from the link. details holds the archived copy of a dead link, the document a cover page offers and
  // whether the address was repaired from the page image. ticked_by_owner and public_by_owner record that the owner set
  // ticked or public himself, so the builder's defaults no longer change them. The file's links go with it; its child
  // resources are removed by deleteResource, which knows about the files on disk. resources.from_link marks a source that
  // exists only because a link created it: it goes when no link uses it any more, and an upload or an address the owner
  // adds with the same content clears it, so the source is his from then on.
  `
  CREATE TABLE resource_links (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    resource_id TEXT NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
    page INTEGER NOT NULL,
    key TEXT NOT NULL,
    origin TEXT NOT NULL,
    address TEXT,
    printed TEXT NOT NULL DEFAULT '',
    anchor TEXT NOT NULL DEFAULT '',
    ticked INTEGER NOT NULL,
    guess TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL,
    reason TEXT,
    http_status INTEGER,
    needs_login INTEGER NOT NULL DEFAULT 0,
    public INTEGER NOT NULL DEFAULT 0,
    ticked_by_owner INTEGER NOT NULL DEFAULT 0,
    public_by_owner INTEGER NOT NULL DEFAULT 0,
    child_id TEXT REFERENCES resources(id) ON DELETE SET NULL,
    read_from TEXT,
    details TEXT NOT NULL DEFAULT '{}',
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX resource_links_key ON resource_links(resource_id, page, key);
  CREATE INDEX resource_links_project ON resource_links(project_id);
  CREATE INDEX resource_links_child ON resource_links(child_id);
  ALTER TABLE resources ADD COLUMN from_link INTEGER NOT NULL DEFAULT 0;
  `,
  // 14: reading a page with the vision model after the author asks. vision_state is queued, reading or failed, and NULL
  // when no reading waits or failed (the transcript column says whether one succeeded). vision_retry_at is when a reading
  // stopped by the usage limit is tried again.
  `
  ALTER TABLE pages ADD COLUMN vision_state TEXT;
  ALTER TABLE pages ADD COLUMN vision_error TEXT;
  ALTER TABLE pages ADD COLUMN vision_retry_at TEXT;
  `,
  // 15: the sources the last topic map was made from (topicSourceSet), so the Sources screen can say when they changed since.
  `
  ALTER TABLE projects ADD COLUMN topic_sources TEXT;
  `,
  // 16: the file name of the figure an issue is about, for the issues that are about one plot. Two plots of a section can have the same caption.
  `
  ALTER TABLE review_issues ADD COLUMN figure TEXT;
  `,
  // 17: the review state of a book reads the results of its chapter reviews. Without this index the books list read every finished task of every book.
  `
  CREATE INDEX tasks_project_kind ON tasks(project_id, kind, state);
  `,
  // 18: every passage or question the AI changed for the author, with its text before and after (AiChange in @smartbuilder/domain).
  // state is new until the author keeps or undoes it. Changes made before this migration have no row, so they carry no mark.
  `
  CREATE TABLE ai_changes (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    node_id TEXT,
    question_id TEXT REFERENCES questions(id) ON DELETE CASCADE,
    rev_id TEXT,
    run_id TEXT,
    task_id TEXT,
    reason TEXT NOT NULL,
    issue_ids TEXT NOT NULL DEFAULT '[]',
    model TEXT,
    field TEXT,
    before TEXT NOT NULL,
    after TEXT NOT NULL,
    -- The block the passage had when it was written: where to look first when the same text is in the section twice.
    block INTEGER,
    state TEXT NOT NULL DEFAULT 'new',
    created_at TEXT NOT NULL,
    decided_at TEXT
  );
  CREATE INDEX ai_changes_project ON ai_changes(project_id, state, created_at);
  CREATE INDEX ai_changes_node ON ai_changes(node_id, state);
  CREATE INDEX ai_changes_run ON ai_changes(run_id);
  `,
  // 19: what following a passage through later saves needs (repo/changeTracking.ts), and why a rewrite waits for the author.
  // block is the place of the passage in the current text from now on.
  `
  -- A live change holds the blocks [block, block_end) of the current text.
  ALTER TABLE ai_changes ADD COLUMN block_end INTEGER NOT NULL DEFAULT 0;
  -- The later AI changes that rewrote part of it, as [{id, head, tail}]: how many blocks of that change's "before" stand before and after this passage.
  ALTER TABLE ai_changes ADD COLUMN covered_by TEXT;
  -- The order of the live changes of a section in the text. Two removed passages can share one place.
  ALTER TABLE ai_changes ADD COLUMN ord INTEGER NOT NULL DEFAULT 0;
  -- The evidence notes of the blocks of "before", keyed by block within it, so Undo puts them back too.
  ALTER TABLE ai_changes ADD COLUMN citations TEXT NOT NULL DEFAULT '{}';
  CREATE INDEX ai_changes_question ON ai_changes(question_id, state);
  ALTER TABLE content_revisions ADD COLUMN wait_reason TEXT;
  `,
  // 20: when an accepted proposal became the current text. Null for text that was current from the moment it was written.
  `
  ALTER TABLE content_revisions ADD COLUMN applied_at TEXT;
  -- Finds the latest one without reading the texts, which are long.
  CREATE INDEX content_applied ON content_revisions(project_id, applied_at) WHERE applied_at IS NOT NULL;
  `,
];
