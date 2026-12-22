#!/usr/bin/env bash
# 分级验证入口：让「改一两个文件」不必每次都跑 release 级全量。
#
# 为什么要有它：`scripts/verify.sh` 会起一次性 MySQL + Redis + Chroma，
# 跑完整套件（含 Spring 上下文与两个 MySQL 集成门禁），十几分钟起步。它是对的，
# 但不该是每次改动的默认动作——反馈成本被摊到每次小修上，人和 Agent 就会用
# 「少跑」换速度，那才是真正降低门禁。这里把「跑什么」显式化：
# 默认只跑受影响的那一小块，全量仍然是 L3（原样交给 verify.sh）。
#
# 四个级别（规则与影响映射见 docs/testing/verification-levels.md）：
#   L0  静态与差异：git 差异摘要 + 受影响语言的编译/类型检查，不跑任何用例
#   L1  定向测试（默认）：指定的 Java 用例与/或 Vitest 文件
#   L2  定向测试 + 一次性 MySQL/Redis/Chroma：给集成套件用
#   L3  发布级全量：直接调 scripts/verify.sh，不在这里重写
#
# 用法：
#   scripts/verify-fast.sh --level L0
#   scripts/verify-fast.sh --java SessionMessageQueueTest
#   scripts/verify-fast.sh --java 'SessionMessageQueueTest#anEvictedWriteNeverReportsSuccess'
#   scripts/verify-fast.sh --web src/lib/agentStream.test.ts
#   scripts/verify-fast.sh --java DiagnosisRunPostgresIntegrationTest --db
#   scripts/verify-fast.sh --level L3
#
# 结果打印成一行 `RESULT: PASS|FAIL|TIMEOUT`，附带代码 SHA 与日志目录。
# 退出码：0 通过；1 失败；124 超时；2 用法错误。
#
# 覆盖：VERIFY_FAST_MYSQL_PORT(已随机端口) / VERIFY_FAST_REDIS_PORT(36389) /
#       VERIFY_FAST_TIMEOUT(900) / MYSQL_IMAGE / REDIS_IMAGE / CHROMA_IMAGE /
#       MVN_FLAGS(-o) / JAVA_HOME / EYE_DOCKER_KEEP(1=保留现场)
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# 镜像版本单一真源；harness 提供 Run ID / 标签 / 命名卷 / teardown / 残留断言。
# shellcheck source=scripts/lib/docker-images.env
. "$ROOT/scripts/lib/docker-images.env"
# shellcheck source=scripts/lib/docker-test-harness.sh
. "$ROOT/scripts/lib/docker-test-harness.sh"

LEVEL="L1"
JAVA_PATTERNS=()
WEB_PATTERNS=()
NEED_DB=0
WITH_STATIC=0
TIMEOUT_PER_STAGE="${VERIFY_FAST_TIMEOUT:-900}"
MVN_FLAGS="${MVN_FLAGS:--o}"
RUN_ID="$$-$(date +%s)"
LOG_DIR="$ROOT/target/verify-fast/$RUN_ID"

usage() {
  sed -n '2,33p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --level)   LEVEL="${2:-}"; shift 2;;
    --java)    JAVA_PATTERNS+=("$2"); shift 2;;
    --web)     WEB_PATTERNS+=("$2"); shift 2;;
    --db)      NEED_DB=1; shift;;
    --static)  WITH_STATIC=1; shift;;
    --timeout) TIMEOUT_PER_STAGE="$2"; shift 2;;
    -h|--help) usage;;
    --) shift; break;;
    *) echo "未知参数：$1" >&2; usage;;
  esac
done
EXTRA_MVN_ARGS=("$@")

case "$LEVEL" in L0|L1|L2|L3) ;; *) echo "--level 只能是 L0/L1/L2/L3" >&2; exit 2;; esac
[[ "$LEVEL" == "L2" ]] && NEED_DB=1
# --db 就是 L2 的意思：级别要如实显示，别让人以为跑的是 L1
[[ $NEED_DB -eq 1 && "$LEVEL" == "L1" ]] && LEVEL="L2"
[[ "$LEVEL" == "L0" ]] && WITH_STATIC=1

if [[ -z "${JAVA_HOME:-}" ]]; then
  JAVA_HOME="/c/Users/yuwen/.jdks/corretto-21.0.7"
fi
export JAVA_HOME

mkdir -p "$LOG_DIR"
CODE_SHA="$(git rev-parse --short=12 HEAD 2>/dev/null || echo unknown)"
if [[ -n "$(git status --porcelain 2>/dev/null | head -1)" ]]; then DIRTY_LABEL="dirty"; else DIRTY_LABEL="clean"; fi

echo "==> level=$LEVEL sha=$CODE_SHA tree=$DIRTY_LABEL logs=$LOG_DIR"
echo "    java=${JAVA_PATTERNS[*]:-<none>} web=${WEB_PATTERNS[*]:-<none>} db=$NEED_DB static=$WITH_STATIC timeout=${TIMEOUT_PER_STAGE}s"

# ── 阶段执行：盯着进程本身，不看日志猜 ──────────────────────────────────────
# 不 sleep-poll 日志：那既不知道进程死活，也分不清「还在跑」和「已经挂了」。
# 这里挂 PID：进程结束立刻拿到真实退出码；到点先 TERM 再 KILL，明确报 TIMEOUT。
# TIMEOUT 不算通过——超时的阶段什么也没证明。
kill_tree() {
  local pid=$1
  if command -v taskkill >/dev/null 2>&1; then
    taskkill //PID "$pid" //T //F >/dev/null 2>&1 || true
  else
    kill -TERM "-$pid" >/dev/null 2>&1 || kill -TERM "$pid" >/dev/null 2>&1 || true
  fi
}

run_bounded() {
  local label="$1" log="$2"; shift 2
  local started deadline rc
  started=$(date +%s)
  deadline=$(( started + TIMEOUT_PER_STAGE ))
  echo "==> $label（上限 ${TIMEOUT_PER_STAGE}s）"
  "$@" >"$log" 2>&1 &
  local pid=$!
  while kill -0 "$pid" >/dev/null 2>&1; do
    if [[ $(date +%s) -ge $deadline ]]; then
      kill_tree "$pid"
      wait "$pid" >/dev/null 2>&1
      echo "!!! $label TIMEOUT（${TIMEOUT_PER_STAGE}s，已终止本阶段自己的进程）"
      return 124
    fi
    sleep 1
  done
  wait "$pid"; rc=$?
  local elapsed=$(( $(date +%s) - started ))
  if [[ $rc -eq 0 ]]; then echo "    $label PASS (${elapsed}s)"; else echo "    $label FAIL rc=$rc (${elapsed}s)"; fi
  return $rc
}

FAILED_STAGES=()
TIMED_OUT=0

record_stage() {
  local name="$1" rc="$2"
  if [[ $rc -eq 124 ]]; then TIMED_OUT=1; FAILED_STAGES+=("$name(TIMEOUT)");
  elif [[ $rc -ne 0 ]]; then FAILED_STAGES+=("$name"); fi
}

changed_files() {
  { git diff --name-only HEAD 2>/dev/null; git ls-files -o --exclude-standard 2>/dev/null; } | sort -u
}

# ── L0：差异摘要 + 受影响语言的编译 / 类型检查 ──────────────────────────────
run_static() {
  echo "--- L0 静态与差异检查 ---"
  local changed
  changed="$(changed_files)"
  git --no-pager diff --stat HEAD >"$LOG_DIR/git-diff-stat.log" 2>&1 || true
  echo "    改动文件（$(printf '%s\n' "$changed" | grep -c . || true) 个）："
  printf '%s\n' "$changed" | sed 's/^/      /' | head -15

  local rc_any=0 rc
  if printf '%s\n' "$changed" | grep -qE '^(src/|pom\.xml|algorithm/)'; then
    # test-compile 同时覆盖主代码与测试代码的编译错误，不执行任何用例
    run_bounded "java-compile" "$LOG_DIR/java-compile.log" mvn $MVN_FLAGS -DskipTests test-compile
    rc=$?; record_stage "java-compile" $rc; [[ $rc -ne 0 ]] && { tail -20 "$LOG_DIR/java-compile.log"; rc_any=$rc; }
  else
    echo "    （没有 Java / pom 改动，跳过编译）"
  fi

  if printf '%s\n' "$changed" | grep -qE '^web/'; then
    if [[ -x web/node_modules/.bin/tsc ]]; then
      run_bounded "web-typecheck" "$LOG_DIR/web-typecheck.log" bash -c 'cd web && node_modules/.bin/tsc -b'
      rc=$?; record_stage "web-typecheck" $rc; [[ $rc -ne 0 ]] && { tail -20 "$LOG_DIR/web-typecheck.log"; rc_any=$rc; }
    else
      # 没跑 ≠ 通过：改了 web/ 却连 tsc 都找不到，这次 L0 对前端什么都没证明。
      echo "!!! web 类型检查未执行：web/node_modules/.bin/tsc 不存在（先在 web/ 下 npm ci）"
      record_stage "web-typecheck(NOT_RUN)" 1
      rc_any=1
    fi
  else
    echo "    （没有 web/ 改动，跳过类型检查）"
  fi

  return $rc_any
}

# ── 一次性 PostgreSQL(pgvector) + Redis（L2 / --db） ───────────────────────
# 供给与 scripts/verify-pg.sh 同口径：iris_verify 主库（bootstrap 角色）+
# business_test + coordination_poc，导出 PG_IT_* / BUSINESS_TEST_* 全套 PG 变量。
# 旧实现起 MySQL+Chroma 只会让 PG 套件整类跳过或方言失败（L2 在 PG 线不可用），故整体替换。
# 生命周期统一走 scripts/lib/docker-test-harness.sh：容器/卷带 eye.run-id 标签，退出回收并断言无残留。
PG_CID=""; REDIS_CID=""

cleanup_db() {
  # 只回收本次 run-id 的资源；L0/L1 没开 DB（未初始化）就什么都不做。
  [[ $NEED_DB -eq 1 && -n "${EYE_DOCKER_RUN_ID:-}" ]] || return 0
  eye_docker_teardown
}

start_db() {
  command -v docker >/dev/null || { echo "docker is required for --db" >&2; return 1; }
  EYE_DOCKER_KIND=test eye_docker_init
  eye_docker_require || return 1
  eye_docker_require_image "$PGVECTOR_IMAGE"
  eye_docker_require_image "$REDIS_IMAGE"

  PG_CID="$(eye_docker_container_name iris-pg)"
  REDIS_CID="$(eye_docker_container_name redis)"
  local pg_vol redis_vol
  pg_vol="$(eye_docker_volume_name pg-data)"
  redis_vol="$(eye_docker_volume_name redis-data)"
  eye_docker_volume_create "$pg_vol"
  eye_docker_volume_create "$redis_vol"

  local app_password="verify-app-password" migrator_password="verify-migrator-password"
  local superuser_password="verify-superuser-password" db="iris_verify"

  echo "==> 起一次性 PostgreSQL(pgvector) + Redis"
  eye_docker_run_named "$REDIS_CID" -d -p 0:6379 \
    --mount "type=volume,src=${redis_vol},dst=/data" \
    "$REDIS_IMAGE" >/dev/null || return 1
  eye_docker_run_named "$PG_CID" -d \
    -e POSTGRES_DB="$db" \
    -e POSTGRES_PASSWORD="$superuser_password" \
    -e IRIS_MIGRATOR_PASSWORD="$migrator_password" \
    -e IRIS_APP_PASSWORD="$app_password" \
    -p 0:5432 \
    --mount "type=volume,src=${pg_vol},dst=/var/lib/postgresql" \
    "$PGVECTOR_IMAGE" >/dev/null || return 1

  local pg_port redis_port
  pg_port="$(eye_docker_host_port "$PG_CID" 5432)"
  redis_port="$(eye_docker_host_port "$REDIS_CID" 6379)"
  [[ -n "$pg_port" && -n "$redis_port" ]] || { echo "一次性容器端口未分配" >&2; return 1; }

  # 必须探 TCP 而非 unix socket：镜像 init 临时服务器会先报 ready 再关机（同 verify-pg.sh）。
  eye_docker_wait_ready 60 docker exec "$PG_CID" pg_isready -h 127.0.0.1 -U postgres -d "$db" \
    || { echo "PostgreSQL 未就绪" >&2; return 1; }
  eye_docker_wait_ready 30 docker exec "$REDIS_CID" redis-cli ping \
    || { echo "Redis 未就绪" >&2; return 1; }

  docker exec -i -e PGPASSWORD="$superuser_password" "$PG_CID" \
    psql -U postgres -d "$db" -v ON_ERROR_STOP=1 \
    -v migrator_password="$migrator_password" -v app_password="$app_password" \
    -f - < scripts/postgresql/bootstrap-roles.sql >/dev/null || return 1
  docker exec -i -e PGPASSWORD="$superuser_password" "$PG_CID" \
    psql -U postgres -d postgres -v ON_ERROR_STOP=1 >/dev/null <<'SQL' || return 1
CREATE DATABASE business_test;
CREATE ROLE poc LOGIN PASSWORD 'poc';
CREATE DATABASE coordination_poc OWNER poc;
SQL

  local url="jdbc:postgresql://127.0.0.1:${pg_port}/${db}?currentSchema=diagnosis,rag,public&stringtype=unspecified"
  export SPRING_PROFILES_ACTIVE=ci
  export SPRING_DATASOURCE_URL="$url"
  export SPRING_DATASOURCE_USERNAME=iris_app
  export SPRING_DATASOURCE_PASSWORD="$app_password"
  export IRIS_FLYWAY_USER=iris_migrator IRIS_FLYWAY_PASSWORD="$migrator_password"
  export PG_IT_URL="$url" PG_IT_APP_USER=iris_app PG_IT_APP_PASSWORD="$app_password"
  export PG_IT_MIGRATOR_USER=iris_migrator PG_IT_MIGRATOR_PASSWORD="$migrator_password"
  export BUSINESS_TEST_URL="jdbc:postgresql://127.0.0.1:${pg_port}/business_test"
  export COORDINATION_POC_URL="jdbc:postgresql://127.0.0.1:${pg_port}/coordination_poc"
  export COORDINATION_POC_USER=poc COORDINATION_POC_PASSWORD=poc
  export PG_TEST_USER=postgres PG_TEST_PASSWORD="$superuser_password"
  export SPRING_DATA_REDIS_HOST=127.0.0.1
  export SPRING_DATA_REDIS_PORT="$redis_port"
  # SQL 侧 NOW(6) 与 JVM 侧 Timestamp 会进同一列比较，时区必须一致
  export JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:-} -Duser.timezone=UTC"
  return 0
}

# ── Java 定向测试 ───────────────────────────────────────────────────────────
run_java() {
  local pattern
  pattern="$(IFS=,; echo "${JAVA_PATTERNS[*]}")"
  local started; started=$(date +%s)
  echo "--- Java 定向测试：$pattern ---"
  run_bounded "java:$pattern" "$LOG_DIR/java.log" \
    mvn $MVN_FLAGS test -Dtest="$pattern" -DfailIfNoTests=false \
      -Dsurefire.failIfNoSpecifiedTests=false "${EXTRA_MVN_ARGS[@]}"
  local rc=$?
  if [[ $rc -eq 0 ]]; then
    # 名字写错 / 整类 @Disabled / 陈旧 XML 都会让退出码为 0 而实际没跑
    # PYTHONIOENCODING：控制台是 GBK 时 Python 默认按 GBK 写管道，中文提示会花
    PYTHONIOENCODING=utf-8 python scripts/check_surefire_result.py --classes "$pattern" \
      --reports target/surefire-reports --since "$started" --log "$LOG_DIR/java.log" || rc=$?
  fi
  [[ $rc -ne 0 ]] && tail -25 "$LOG_DIR/java.log"
  record_stage "java" $rc
  return $rc
}

# ── Web 定向测试 ────────────────────────────────────────────────────────────
run_web() {
  local files
  files="$(IFS=' '; echo "${WEB_PATTERNS[*]}")"
  echo "--- Web 定向测试：$files ---"
  if [[ ! -x web/node_modules/.bin/vitest ]]; then
    echo "!!! web/node_modules 不存在：先在 web/ 下 npm ci（这一步不在本脚本里做，避免偷偷装依赖）"
    record_stage "web" 1; return 1
  fi
  run_bounded "web:$files" "$LOG_DIR/web.log" \
    bash -c "cd web && node_modules/.bin/vitest run $files"
  local rc=$?
  if [[ $rc -eq 0 ]]; then
    # vitest 对「没有测试文件」和「全被 skip」都可能返回 0：跳过不等于通过
    if grep -qE "No test files found" "$LOG_DIR/web.log"; then
      echo "!!! 指定的前端用例没有被执行（No test files found）"; rc=1
    elif grep -qE "^ *Tests +[0-9]* skipped" "$LOG_DIR/web.log" && ! grep -qE "^ *Tests +[1-9][0-9]* passed" "$LOG_DIR/web.log"; then
      echo "!!! 前端用例全部被跳过：跳过不等于通过"; rc=1
    fi
  fi
  [[ $rc -ne 0 ]] && tail -25 "$LOG_DIR/web.log"
  record_stage "web" $rc
  return $rc
}

# ── 主流程 ──────────────────────────────────────────────────────────────────
trap cleanup_db EXIT INT TERM

case "$LEVEL" in
  L0)
    run_static; record_stage "static" $?
    ;;
  L3)
    # 2026-11-28 起 Java 线是 PostgreSQL 线：L3 全量交给 verify-pg.sh --full。
    # verify.sh 仍保留在仓库里作退役 MySQL 线的历史，但它会在启动时就 fail-fast。
    if [ -d src/main/resources/db/postgresql ]; then
      # verify-pg.sh 不接受额外的 mvn 参数（它会把未知参数当错误退出），所以这里
      # 只能丢弃；但要出声，免得调用方以为 `-- -Dfoo` 生效了。
      if [[ ${#EXTRA_MVN_ARGS[@]} -gt 0 ]]; then
        echo "warning: L3(PostgreSQL) 不转发额外 mvn 参数，以下参数被忽略：${EXTRA_MVN_ARGS[*]}" >&2
      fi
      echo "==> L3：PostgreSQL 线，交给 scripts/verify-pg.sh --full（发布级全量）"
      bash scripts/verify-pg.sh --full
      record_stage "verify-pg.sh" $?
    else
      echo "==> L3：交给 scripts/verify.sh（发布级全量，不在本脚本里重写）"
      bash scripts/verify.sh "${EXTRA_MVN_ARGS[@]}"
      record_stage "verify.sh" $?
    fi
    ;;
  L1|L2)
    if [[ ${#JAVA_PATTERNS[@]} -eq 0 && ${#WEB_PATTERNS[@]} -eq 0 ]]; then
      echo "L1/L2 需要 --java 或 --web：显式说明这次改动影响了哪些用例。" >&2
      echo "不知道该跑什么 → docs/testing/verification-levels.md 的影响映射表；" >&2
      echo "确实需要全量 → --level L3。" >&2
      exit 2
    fi
    if [[ $WITH_STATIC -eq 1 ]]; then run_static; record_stage "static" $?; fi
    if [[ $NEED_DB -eq 1 ]]; then
      start_db || { echo "!!! 数据库环境没起来" >&2; echo "RESULT: FAIL — 环境准备失败（不是测试失败）"; exit 1; }
    fi
    [[ ${#JAVA_PATTERNS[@]} -gt 0 ]] && run_java
    [[ ${#WEB_PATTERNS[@]} -gt 0 ]] && run_web
    ;;
esac

# 资源回收属于验收的一部分：删干净并断言，不以测试绿代替；失败/中断路径由 trap 兜底。
if [[ $NEED_DB -eq 1 && -n "${EYE_DOCKER_RUN_ID:-}" ]]; then
  eye_docker_teardown
  if [[ "${EYE_DOCKER_KEEP:-0}" != 1 ]]; then
    eye_docker_assert_clean || record_stage "docker-clean" 1
  fi
fi

echo
echo "------------------------------------------------------------"
echo "level=$LEVEL sha=$CODE_SHA tree=$DIRTY_LABEL logs=$LOG_DIR"
if [[ ${#FAILED_STAGES[@]} -gt 0 ]]; then
  if [[ $TIMED_OUT -eq 1 ]]; then
    echo "RESULT: TIMEOUT — 未通过：${FAILED_STAGES[*]}"
    echo "（超时的阶段没有被证明过，不能当通过）"
    exit 124
  fi
  echo "RESULT: FAIL — 未通过：${FAILED_STAGES[*]}"
  exit 1
fi
echo "RESULT: PASS — $LEVEL"
echo "下一步：跨模块 / 权限 / 迁移 / 证据类改动 → L2（--db）；准备合并 → L3（scripts/verify.sh）"
exit 0
