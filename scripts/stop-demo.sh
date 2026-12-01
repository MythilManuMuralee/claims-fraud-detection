#!/usr/bin/env bash
# Stops what start-demo.sh started: the two Dapr apps and the Vite dev server, then Mailpit and SQL Server.
# The Dapr containers (dapr_redis, dapr_placement, dapr_zipkin, dapr_scheduler) are left running.
# Pass --apps-only to keep Mailpit and SQL Server running (start-demo.sh uses this before restarting the apps).
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

if command -v dapr >/dev/null 2>&1; then
    for app_id in claims-api claims-notification-worker; do
        echo "Stopping Dapr app $app_id..."
        dapr stop --app-id "$app_id" >/dev/null 2>&1
    done
fi

pid_file="$root/logs/frontend.pid"
if [[ -f "$pid_file" ]]; then
    vite_pid="$(cat "$pid_file")"
    kill "$vite_pid" >/dev/null 2>&1
    # Vite closes slowly; wait for it so the port is free, then force it if it is still there.
    for _ in $(seq 1 10); do
        kill -0 "$vite_pid" >/dev/null 2>&1 || break
        sleep 1
    done
    kill -0 "$vite_pid" >/dev/null 2>&1 && kill -9 "$vite_pid" >/dev/null 2>&1
    rm -f "$pid_file"
fi

if [[ "${1:-}" != "--apps-only" ]]; then
    if command -v docker >/dev/null 2>&1; then
        echo "Stopping Mailpit and the SQL Server container..."
        docker compose --profile sql down >/dev/null 2>&1
    fi
    echo "Done. The Dapr containers were not touched."
fi
