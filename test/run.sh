#!/bin/sh
# Runs the end-to-end test: the built package in one version of n8n, against a real mcpd daemon and a
# stub model. Needs Docker on Linux, Node, Python 3 and a build.
# Usage: run.sh N8N_VERSION [keep]
set -eu
cd "$(dirname "$0")/.."
version=$1 name=n8n-mcpd-test-$$
folder=$(mktemp -d)
package=$folder/home/.n8n/nodes/node_modules/n8n-nodes-mcpd
mkdir -p "$package"
cp -r dist package.json "$package/"
echo '{"name":"installed-nodes","private":true,"dependencies":{"n8n-nodes-mcpd":"*"}}' >"$folder/home/.n8n/nodes/package.json"
# The shortest interval that mcpd takes, so that an alert comes in seconds.
echo '{"monitor_interval_seconds":5}' >"$folder/mcpd.json"
chmod 755 "$folder" && chmod 644 "$folder/mcpd.json"

ports=$(python3 -c '
import socket
found = [socket.socket() for _ in range(4)]
[s.bind(("127.0.0.1", 0)) for s in found]
print(*[s.getsockname()[1] for s in found])')
set -- $ports "${2:-}"
MCPD_URL=http://127.0.0.1:$1 MODEL_URL=http://127.0.0.1:$2 N8N_URL=http://127.0.0.1:$3
export MCPD_URL MODEL_URL N8N_URL
log=$folder/log.txt

node test/model.mjs "$2" >/dev/null &
model=$!
stop() {
  kill "$model" 2>/dev/null || true
  docker rm -f "$name-mcpd" "$name-n8n" >/dev/null 2>&1 || true
  rm -rf "$folder"
}
[ "$5" = keep ] || trap stop EXIT

docker run -d --label fleet=1 --network host --name "$name-mcpd" -v "$folder/mcpd.json:/mcpd.json:ro" \
  ghcr.io/loruorg/mcpd serve --listen "127.0.0.1:$1" --data /tmp/mcpd.db --config-file /mcpd.json \
  --ingest-key ingest-test --read-key read-test --write-key write-test --execute-key execute-test \
  --worker-key worker-test --admin-key admin-test \
  --secret-key "$(head -c 32 /dev/zero | base64)" >/dev/null
# The process runs as the owner of the folder.
docker run -d --label fleet=1 --network host --name "$name-n8n" -u "$(id -u):$(id -g)" \
  -e HOME=/home/node -e N8N_PORT="$3" -e N8N_LISTEN_ADDRESS=127.0.0.1 -e N8N_RUNNERS_BROKER_PORT="$4" \
  -e N8N_DIAGNOSTICS_ENABLED=false -e N8N_VERSION_NOTIFICATIONS_ENABLED=false -e N8N_SECURE_COOKIE=false \
  -e N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true \
  -v "$folder/home:/home/node" "docker.n8n.io/n8nio/n8n:$version" >/dev/null
for _ in $(seq 120); do
  curl -s -m 2 "$N8N_URL/rest/settings" | grep -q '"data"' && break
  [ "$(docker inspect -f '{{.State.Running}}' "$name-n8n")" = true ] || break
  sleep 0.5
done
[ "$5" = keep ] && echo "$MCPD_URL $MODEL_URL $N8N_URL $name"
node test/e2e.mjs || { docker logs "$name-n8n" >"$log" 2>&1; tail -30 "$log"; exit 1; }
