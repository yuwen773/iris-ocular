#!/usr/bin/env bash
# Run the browser smoke suite against an isolated instance of the real app.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

. scripts/lib/docker-images.env
. scripts/lib/docker-test-harness.sh
eye_docker_init
eye_docker_trap_teardown

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) windows=true ;;
  *) windows=false ;;
esac

stop_process() {
  local pid="$1" winpid
  [ -n "$pid" ] || return 0
  if [ "$windows" = true ]; then
    winpid="$(ps -p "$pid" | awk 'NR == 2 {print $4}')"
    if [[ "$winpid" =~ ^[0-9]+$ ]]; then
      MSYS_NO_PATHCONV=1 taskkill.exe /PID "$winpid" /T /F >/dev/null 2>&1 || true
    fi
  else
    kill "$pid" 2>/dev/null || true
  fi
  wait "$pid" 2>/dev/null || true
}

backend_pid=''
frontend_pid=''
cleanup() {
  local status=$?
  stop_process "$frontend_pid"
  stop_process "$backend_pid"
  eye_docker_teardown
  if [ "${EYE_DOCKER_KEEP:-0}" != 1 ]; then
    eye_docker_assert_clean || status=1
  fi
  exit "$status"
}
trap cleanup EXIT

output_dir="$(pwd)/target/web-smoke/$EYE_DOCKER_RUN_ID"
mkdir -p "$output_dir"
echo "Smoke reports: $output_dir"
python_bin=python3
if ! "$python_bin" -c 'pass' >/dev/null 2>&1; then
  python_bin=python
fi
java_bin=java
if [ -n "${JAVA_HOME:-}" ] && [ -x "$JAVA_HOME/bin/java" ]; then
  java_bin="$JAVA_HOME/bin/java"
fi

# Every credential belongs to this disposable stack. Avoid developer profiles and live providers.
db_name=iris_smoke_test
db_password="$("$python_bin" -c 'import secrets; print(secrets.token_hex(16))')"
app_password="$("$python_bin" -c 'import secrets; print(secrets.token_hex(16))')"
migrator_password="$("$python_bin" -c 'import secrets; print(secrets.token_hex(16))')"
export E2E_USER="irisSmokeFixture$("$python_bin" -c 'import secrets; print(secrets.token_hex(4))')"
export E2E_PASSWORD="$("$python_bin" -c 'import secrets; print(secrets.token_hex(16))')"

pg_name="$(eye_docker_container_name iris-web-smoke-pg)"
redis_name="$(eye_docker_container_name iris-web-smoke-redis)"
eye_docker_require_image "$PGVECTOR_IMAGE"
eye_docker_require_image "$REDIS_IMAGE"
eye_docker_run_named "$pg_name" -d -p 127.0.0.1::5432 \
  -e POSTGRES_DB="$db_name" -e POSTGRES_PASSWORD="$db_password" "$PGVECTOR_IMAGE" >/dev/null
eye_docker_run_named "$redis_name" -d -p 127.0.0.1::6379 "$REDIS_IMAGE" >/dev/null
pg_port="$(eye_docker_host_port "$pg_name" 5432)"
redis_port="$(eye_docker_host_port "$redis_name" 6379)"
eye_docker_wait_ready 60 docker exec "$pg_name" pg_isready -h 127.0.0.1 -U postgres -d "$db_name"
eye_docker_wait_ready 30 docker exec "$redis_name" redis-cli ping

docker exec -i -e PGPASSWORD="$db_password" "$pg_name" \
  psql -U postgres -d "$db_name" -v ON_ERROR_STOP=1 \
  -v migrator_password="$migrator_password" -v app_password="$app_password" \
  -f - < scripts/postgresql/bootstrap-roles.sql >/dev/null

mvn -B -Dmaven.test.skip=true package
shopt -s nullglob
jars=(target/eye-diagnosis-*.jar)
if [ "${#jars[@]}" -ne 1 ]; then
  echo "Expected one executable eye-diagnosis JAR in target" >&2
  exit 1
fi
backend_jar="${jars[0]}"
SPRING_PROFILES_ACTIVE=ci \
SPRING_CONFIG_ADDITIONAL_LOCATION=file:src/test/resources/application-ci.yml \
SPRING_DATASOURCE_URL="jdbc:postgresql://127.0.0.1:$pg_port/$db_name?currentSchema=diagnosis,rag,public&stringtype=unspecified" \
SPRING_DATASOURCE_USERNAME=iris_app SPRING_DATASOURCE_PASSWORD="$app_password" \
IRIS_FLYWAY_USER=iris_migrator IRIS_FLYWAY_PASSWORD="$migrator_password" \
SPRING_DATA_REDIS_HOST=127.0.0.1 SPRING_DATA_REDIS_PORT="$redis_port" \
  "$java_bin" -jar "$backend_jar" \
  --server.address=127.0.0.1 --server.port=0 > "$output_dir/backend.log" 2>&1 &
backend_pid=$!
api=''
for ((attempt = 0; attempt < 90; attempt++)); do
  kill -0 "$backend_pid" 2>/dev/null || break
  port="$(sed -nE 's/.*Tomcat started on port ([0-9]+).*/\1/p' "$output_dir/backend.log" | tail -1)"
  if [ -n "$port" ] && curl --silent --fail --max-time 2 "http://127.0.0.1:$port/api/user/get/login" >/dev/null; then
    api="http://127.0.0.1:$port"
    break
  fi
  sleep 1
done
if [ -z "$api" ]; then
  tail -60 "$output_dir/backend.log" >&2
  exit 1
fi

"$python_bin" -c 'import json, os; pw = os.environ["E2E_PASSWORD"]; print(json.dumps({"userAccount": os.environ["E2E_USER"], "userPassword": pw, "checkPassword": pw}))' |
  curl --silent --show-error --fail --max-time 20 -H "Origin: $api" \
    -H 'Content-Type: application/json' --data-binary @- "$api/api/user/register" |
  "$python_bin" -c 'import json, sys; response = json.load(sys.stdin); sys.exit(0 if response["code"] == 0 and response["data"] else "Smoke account registration failed")'

docker exec -i -e PGPASSWORD="$db_password" "$pg_name" \
  psql -U postgres -d "$db_name" -v ON_ERROR_STOP=1 -v smoke_account="$E2E_USER" \
  -f - < web/e2e/fixtures/smoke-postgresql.sql

frontend_port="${E2E_SMOKE_PORT:-5517}"
export E2E_BASE_URL="http://127.0.0.1:$frontend_port"
if ! (cd web && node node_modules/vite/bin/vite.js build --outDir "$output_dir/web") \
    > "$output_dir/frontend-build.log" 2>&1; then
  tail -60 "$output_dir/frontend-build.log" >&2
  exit 1
fi
(
  cd web
  VITE_PROXY_TARGET="$api" exec node node_modules/vite/bin/vite.js preview \
    --outDir "$output_dir/web" --host 127.0.0.1 --port "$frontend_port" --strictPort
) > "$output_dir/frontend.log" 2>&1 &
frontend_pid=$!
frontend_ready=false
for ((attempt = 0; attempt < 45; attempt++)); do
  kill -0 "$frontend_pid" 2>/dev/null || break
  if curl --silent --fail --max-time 2 "$E2E_BASE_URL/" >/dev/null; then
    frontend_ready=true
    break
  fi
  sleep 1
done
if [ "$frontend_ready" != true ]; then
  echo "Built Web app did not return a successful HTTP response at $E2E_BASE_URL/" >&2
  tail -60 "$output_dir/frontend.log" >&2
  exit 1
fi

(
  cd web
  PLAYWRIGHT_JSON_OUTPUT_FILE="$output_dir/playwright.json" \
    npm run test:smoke -- --reporter=list,json --output="$output_dir/artifacts"
)
"$python_bin" - "$output_dir/playwright.json" <<'PY'
import json
import sys
from pathlib import Path

stats = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))["stats"]
if stats["expected"] != 9 or any(stats[name] for name in ("unexpected", "flaky", "skipped")):
    sys.exit(f"Expected 9 successful smoke tests with zero skips/retries: {stats}")
print("Smoke gate: 9 passed, 0 skipped")
PY

if [ "${IRIS_PREPARE_RELEASE:-0}" = 1 ]; then
  release_dir="$(pwd)/target/release-candidate"
  mkdir -p "$release_dir"
  cp "$backend_jar" "$release_dir/iris-backend.jar"
  tar -czf "$release_dir/iris-web.tar.gz" -C "$output_dir/web" .
  git rev-parse HEAD HEAD^{tree} > "$release_dir/source.txt"
  (
    cd "$release_dir"
    sha256sum iris-backend.jar iris-web.tar.gz source.txt > SHA256SUMS
    sha256sum --check SHA256SUMS
  )
fi
