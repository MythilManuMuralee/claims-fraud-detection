#!/usr/bin/env bash
# Starts the whole ClaimAssist demo on Linux (used by GitHub Codespaces and the dev container):
# Mailpit, SQL Server in Docker, API and notification worker under Dapr, and the Vite client.
# Linux equivalent of start-demo.ps1 -SqlMode Docker. Safe to run again: it restarts the app processes
# and leaves the containers running. Logs are written to the logs folder in the repository root.
#
# The SA password below is a public, demo-only value (also stored in docker-compose.yml).
set -u

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
logs="$root/logs"
mkdir -p "$logs"

demo_sa_password='Claims_Demo_Passw0rd!'
health_timeout="${HEALTH_TIMEOUT_SECONDS:-240}"

fail() { echo; echo "ERROR: $*" >&2; exit 1; }

wait_until() { # wait_until <timeout seconds> <what> <command...>
    local timeout="$1" what="$2"; shift 2
    local deadline=$((SECONDS + timeout))
    while (( SECONDS < deadline )); do
        if "$@" >/dev/null 2>&1; then return 0; fi
        sleep 2
    done
    echo "Timed out waiting for $what." >&2
    return 1
}

for tool in dotnet dapr npm docker; do
    command -v "$tool" >/dev/null 2>&1 || fail "$tool was not found on PATH."
done

# 1. Docker (in a codespace the docker-in-docker daemon can take a moment to come up) -------------
echo "Waiting for the Docker daemon..."
wait_until 180 "the Docker daemon" docker info || fail "Docker is not running."

# 2. Stop earlier app processes so this script can be run again -----------------------------------
bash "$root/scripts/stop-demo.sh" --apps-only

# 3. Dapr -----------------------------------------------------------------------------------------
if ! docker ps --filter name=dapr_redis --filter status=running --format '{{.Names}}' | grep -q dapr_redis; then
    if docker ps -a --filter name=dapr_redis --format '{{.Names}}' | grep -q dapr_redis; then
        echo "Starting the existing Dapr containers..."
        docker ps -a --filter 'name=dapr_' --format '{{.Names}}' | xargs -r docker start >/dev/null
    else
        if ss -ltn 2>/dev/null | grep -q ':6379 '; then
            fail "Port 6379 is already in use, so 'dapr init' cannot start dapr_redis. Free the port and run this script again."
        fi
        echo "Running 'dapr init' (first start only; pulls the Dapr runtime images)..."
        dapr init || fail "'dapr init' failed."
    fi
fi
wait_until 60 "dapr_redis" docker exec dapr_redis redis-cli ping || fail "dapr_redis is not answering."

# 4. Mailpit and SQL Server -----------------------------------------------------------------------
echo "Starting Mailpit and SQL Server (first start downloads the images)..."
docker compose --profile sql up -d sqlserver mailpit || fail "docker compose up failed. Is port 1025, 8025 or 1433 in use?"
container_id="$(docker compose --profile sql ps -q sqlserver | head -n 1)"
sql_ready() {
    docker exec "$container_id" /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P "$demo_sa_password" -Q 'SELECT 1' -b
}
wait_until 300 "SQL Server to accept connections" sql_ready || fail "SQL Server did not become ready. Check: docker compose --profile sql logs sqlserver"
echo "SQL Server is ready on localhost,1433."

export ConnectionStrings__Claims="Server=localhost,1433;Database=ClaimsFraudDemo;User Id=sa;Password=${demo_sa_password};TrustServerCertificate=True;MultipleActiveResultSets=true"
export ASPNETCORE_ENVIRONMENT=Development

# In GitHub Codespaces the browser reaches the app through a forwarded https URL. Email links and CORS use it.
if [[ "${CODESPACES:-}" == "true" && -n "${CODESPACE_NAME:-}" && -n "${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-}" ]]; then
    app_url="https://${CODESPACE_NAME}-5173.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
    export Frontend__BaseUrl="$app_url"
    export Frontend__Origins__0="$app_url"
    echo "Codespaces detected. Frontend URL: $app_url"
else
    app_url="http://localhost:5173"
fi

# 5. Build once -----------------------------------------------------------------------------------
echo "Restoring tools and building the solution..."
(cd "$root/backend" && dotnet tool restore) || fail "dotnet tool restore failed."
dotnet build "$root/ClaimsFraud.sln" --nologo -v quiet || fail "dotnet build failed."

# 6. API and worker under Dapr --------------------------------------------------------------------
start_dapr_app() { # start_dapr_app <app id> <port> <project> <log name>
    nohup dapr run --app-id "$1" --app-port "$2" --resources-path "$root/dapr/components" -- \
        dotnet run --no-build --project "$root/$3" --urls "http://localhost:$2" \
        > "$logs/$4.log" 2> "$logs/$4.err.log" < /dev/null &
}
echo "Starting the API (5071) and the notification worker (5072) under Dapr..."
start_dapr_app claims-api 5071 backend/ClaimsFraud.Api api
start_dapr_app claims-notification-worker 5072 backend/ClaimsFraud.NotificationWorker worker

# 7. Frontend -------------------------------------------------------------------------------------
if [[ ! -d "$root/frontend/node_modules" ]]; then
    echo "Installing frontend packages (npm ci)..."
    (cd "$root/frontend" && npm ci --no-audit --no-fund) || fail "npm ci failed."
fi
echo "Starting the React client (5173)..."
(
    cd "$root/frontend" || exit 1
    nohup node_modules/.bin/vite --host 0.0.0.0 --port 5173 --strictPort \
        > "$logs/frontend.log" 2> "$logs/frontend.err.log" < /dev/null &
    echo $! > "$logs/frontend.pid"
)

# 8. Wait for health ------------------------------------------------------------------------------
echo "Waiting for http://localhost:5071/api/health (the API applies migrations and seeds data on first start)..."
wait_until "$health_timeout" "the API health endpoint" curl -fsS http://localhost:5071/api/health \
    || fail "The API did not become healthy. See logs/api.log and logs/api.err.log."
wait_until 60 "the worker health endpoint" curl -fsS http://localhost:5072/health || true
wait_until 60 "the React client" curl -fsS http://localhost:5173 || true

echo
echo "ClaimAssist is running."
echo "  App (claimant form + investigator queue): $app_url"
echo "  API health                              : http://localhost:5071/api/health"
echo "  Mailpit (OTP and alert emails)          : http://localhost:8025"
echo "  Logs                                    : $logs"
echo "Stop everything with: bash scripts/stop-demo.sh"
