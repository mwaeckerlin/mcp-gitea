#!/usr/bin/env bash
# End-to-end run against a real Gitea (test/docker-compose.yml).
#
#   tests/e2e.sh          the whole run: start, servers and client, the logs of
#                         every container on a failure, and the stack removed
#                         at the end, whatever the result
#   tests/e2e.sh start    builds the images, starts Gitea and runs its setup
#   tests/e2e.sh servers  starts the three servers without building, from the
#                         image MCP_GITEA_IMAGE names, else the one start built
#   tests/e2e.sh client   runs the test client against them
#   tests/e2e.sh stop     removes the stack with its volumes
#
# Every stack belongs to the checkout: its project name and its server image
# carry the hash of the path of the checkout, and each of its containers carries
# that hash as owner label. Another checkout has other names, and a stack with a
# container of another owner, or one whose containers cannot be listed, is
# neither reused nor removed. One command of a checkout runs at a time.
set -uo pipefail

ROOT="$(dirname "$(dirname "$(realpath "$0")")")"
export E2E_OWNER="$(printf '%s' "${ROOT}" | sha256sum | cut -c1-8)"
export COMPOSE_PROJECT_NAME="mcp-gitea-e2e-${E2E_OWNER}"
OWN_IMAGE="mcp-gitea-e2e-server:${COMPOSE_PROJECT_NAME}"
export E2E_SERVER_IMAGE="${MCP_GITEA_IMAGE:-${OWN_IMAGE}}"
COMPOSE=(docker compose -f "${ROOT}/test/docker-compose.yml")
SERVERS=(mcp-gitea-token-file mcp-gitea-no-token mcp-gitea-auth)

case "${1:-run}" in
    run | start | servers | client | stop) ;;
    *)
        echo "usage: tests/e2e.sh [start|servers|client|stop]" >&2
        exit 2
        ;;
esac

# one command of this checkout at a time, before any stack changes
LOCK_FILE="${E2E_LOCK_FILE:-${ROOT}/build/e2e.lock}"
mkdir -p "$(dirname "${LOCK_FILE}")"
exec 9> "${LOCK_FILE}"
if ! flock -n 9; then
    echo "FAIL  another command of the end-to-end suite of this checkout runs"
    exit 1
fi

# every container of the stack carries this checkout as owner label; a
# container without the label is no proof, and a listing that fails keeps the stack
_owned() {
    local listing id owner
    if ! listing=$(docker ps -a --filter "label=com.docker.compose.project=${COMPOSE_PROJECT_NAME}" --format '{{.ID}} {{.Label "mcp-gitea.e2e-owner"}}'); then
        echo "the containers of the stack ${COMPOSE_PROJECT_NAME} could not be listed, so the stack stays" >&2
        return 1
    fi
    while read -r id owner; do
        [[ -z "${id}" ]] && continue
        if [[ "${owner}" != "${E2E_OWNER}" ]]; then
            echo "the stack ${COMPOSE_PROJECT_NAME} holds a container of another owner, or of none, and stays" >&2
            return 1
        fi
    done <<< "${listing}"
}
_stop() {
    _owned || return 1
    if ! "${COMPOSE[@]}" down -v --remove-orphans; then
        echo "the stack ${COMPOSE_PROJECT_NAME} could not be removed" >&2
        return 1
    fi
    docker image rm "${OWN_IMAGE}" "${COMPOSE_PROJECT_NAME}-test-client" > /dev/null 2>&1 || true
}
_start() {
    _stop || return 1
    "${COMPOSE[@]}" build \
        && "${COMPOSE[@]}" up -d --wait gitea \
        && "${COMPOSE[@]}" run --rm gitea-setup
}
_servers() { _owned && "${COMPOSE[@]}" up -d --wait --no-deps --no-build --force-recreate "${SERVERS[@]}"; }
_client() { _owned && "${COMPOSE[@]}" run --rm --no-deps test-client; }

case "${1:-run}" in
    start) _start; exit $? ;;
    servers) _servers; exit $? ;;
    client) _client; exit $? ;;
    stop) _stop; exit $? ;;
esac

RESULT=1
if ! _start; then
    echo "FAIL  Gitea of the test stack could not be started or set up"
elif ! _servers; then
    echo "FAIL  the servers of the test stack could not be started"
else
    _client
    RESULT=$?
fi
if [[ ${RESULT} -ne 0 ]]; then
    "${COMPOSE[@]}" logs --no-color --tail 200
fi
# a cleanup that fails turns a green run red; a red run keeps its own status
if ! _stop && [[ ${RESULT} -eq 0 ]]; then
    echo "FAIL  the stack ${COMPOSE_PROJECT_NAME} could not be removed after the run"
    RESULT=1
fi
exit "${RESULT}"
