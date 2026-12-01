#!/usr/bin/env bash
# Ownership contract of tests/e2e.sh with a fake `docker` first in PATH: a stack
# is changed only when its containers were listed and carry this checkout's owner
# label, and only while the checkout's lock is free. The fake docker records its
# calls; no stack is started.
#
# Usage: tests/e2e-ownership.sh

set -uo pipefail
ROOT="$(dirname "$(dirname "$(realpath "$0")")")"
OWNER="$(printf '%s' "${ROOT}" | sha256sum | cut -c1-8)"

PASS=0
FAIL=0
declare -a FAILED_NAMES

_pass() { PASS=$((PASS + 1)); echo "  PASS  $1"; }
_fail() { FAIL=$((FAIL + 1)); FAILED_NAMES+=("$1"); echo "  FAIL  $1: $2"; }

WORK=$(mktemp -d)
trap 'rm -rf "${WORK}"' EXIT
mkdir "${WORK}/bin"
cat > "${WORK}/bin/docker" << 'FAKE'
#!/usr/bin/env bash
echo "$* [project=${COMPOSE_PROJECT_NAME:-}]" >> "${FAKE_DOCKER_LOG}"
if [[ "$1" == ps ]]; then
    case "${FAKE_PS}" in
        fail) exit 1 ;;
        own) echo "${FAKE_OWNER}" ;;
        foreign) echo "ffffffff" ;;
    esac
fi
exit 0
FAKE
chmod +x "${WORK}/bin/docker"
export PATH="${WORK}/bin:${PATH}"
export FAKE_DOCKER_LOG="${WORK}/docker.log"
export FAKE_OWNER="${OWNER}"
export E2E_LOCK_FILE="${WORK}/e2e.lock"

# runs `tests/e2e.sh <command>` with the fake listing; sets STATUS and OUTPUT, and
# CHANGED=1 when the fake docker saw a command that changes a stack
_run() {
    : > "${FAKE_DOCKER_LOG}"
    OUTPUT=$(FAKE_PS="$1" bash "${ROOT}/tests/e2e.sh" "$2" 2>&1)
    STATUS=$?
    CHANGED=0
    grep -q -E '^(compose .* (down|up|run|build)|image rm)' "${FAKE_DOCKER_LOG}" && CHANGED=1
}

# runs a command and expects it to change nothing, with a status other than 0
# and the given text in its output
_kept() {
    local name="$1" listing="$2" command="$3" text="$4"
    _run "${listing}" "${command}"
    if [[ ${STATUS} -ne 0 && ${CHANGED} -eq 0 && "${OUTPUT}" == *"${text}"* ]]; then
        _pass "${name}"
    else
        _fail "${name}" "exit ${STATUS}, changed ${CHANGED}: ${OUTPUT}"
    fi
}

echo "==> Ownership contract: tests/e2e.sh"

_kept failed_listing_keeps_the_stack_on_stop fail stop "could not be listed"
_kept failed_listing_keeps_the_stack_on_start fail start "could not be listed"
_kept failed_listing_keeps_the_stack_on_run fail run "could not be listed"
_kept container_of_another_owner_keeps_the_stack_on_stop foreign stop "another owner"
_kept container_of_another_owner_keeps_the_stack_on_servers foreign servers "another owner"

_run own stop
if [[ ${STATUS} -eq 0 && ${CHANGED} -eq 1 ]]; then
    _pass "own_containers_are_removed"
else
    _fail "own_containers_are_removed" "exit ${STATUS}, changed ${CHANGED}: ${OUTPUT}"
fi
if grep -q "compose -f ${ROOT}/test/docker-compose.yml down .*\[project=mcp-gitea-e2e-${OWNER}\]" "${FAKE_DOCKER_LOG}" && grep -q "image rm mcp-gitea-e2e-server:mcp-gitea-e2e-${OWNER} " "${FAKE_DOCKER_LOG}"; then
    _pass "stack_and_image_carry_the_checkout"
else
    _fail "stack_and_image_carry_the_checkout" "$(cat "${FAKE_DOCKER_LOG}")"
fi

# the lock of the checkout is held: no command touches a stack
exec 8> "${E2E_LOCK_FILE}"
flock -n 8
for command in run start servers client stop; do
    _kept "${command}_changes_nothing_while_the_lock_is_held" own "${command}" "another command of the end-to-end suite"
done
exec 8>&-

echo ""
echo "==> Ownership contract results: ${PASS} passed, ${FAIL} failed"
if [[ ${FAIL} -gt 0 ]]; then
    echo "==> Failed contracts: ${FAILED_NAMES[*]}"
    exit 1
fi
