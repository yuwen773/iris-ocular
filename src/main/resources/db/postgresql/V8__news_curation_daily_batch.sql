CREATE TABLE t_news_curation_batch_control (
    id integer PRIMARY KEY CHECK (id = 1),
    pauseReason varchar(128),
    updatedBy varchar(128) NOT NULL,
    updatedAt timestamptz NOT NULL DEFAULT now()
);

INSERT INTO t_news_curation_batch_control (id, updatedBy) VALUES (1, 'system');

CREATE TABLE t_news_curation_daily_batch (
    batchDay date PRIMARY KEY,
    status varchar(16) NOT NULL CHECK (status IN ('RUNNING', 'COMPLETE', 'CAPACITY', 'PAUSED', 'FAULT')),
    sent integer NOT NULL DEFAULT 0 CHECK (sent BETWEEN 0 AND 10),
    reason varchar(128),
    startedAt timestamptz NOT NULL DEFAULT now(),
    finishedAt timestamptz
);

CREATE UNIQUE INDEX uq_news_curation_one_running_batch
    ON t_news_curation_daily_batch ((1)) WHERE status = 'RUNNING';
