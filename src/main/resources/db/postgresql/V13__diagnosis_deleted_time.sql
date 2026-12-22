-- V13（PG 线）：判读逻辑删除时间。保留期清理按删除时间计算，不再拿 createtime 代替，
-- 避免「创建很久、刚删除」的记录在次日被提前物理清除。
ALTER TABLE t_diagnosis ADD COLUMN IF NOT EXISTS deletedtime TIMESTAMPTZ(0);
COMMENT ON COLUMN t_diagnosis.deletedtime IS '逻辑删除时间；保留期清理按此列计算，存量逻辑删行为 NULL（不自动清理）';
