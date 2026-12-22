-- V12（PG 线，下一个可用号）：判读行记录原图 SHA-256，供删除时定位推理缓存行。
-- 存量行为 NULL：删除时无法按图定位缓存的存量记录不在此回填（需回读 COS 对象，
-- 超出迁移职责）；新判读写入后删除链路即完整。
ALTER TABLE t_diagnosis ADD COLUMN IF NOT EXISTS imageHash VARCHAR(64);
COMMENT ON COLUMN t_diagnosis.imageHash IS '原图 SHA-256；删除判读时据此失效推理缓存（无引用时）';
