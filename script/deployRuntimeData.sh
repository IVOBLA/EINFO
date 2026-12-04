#!/usr/bin/env bash
# Runtime data is NOT part of a code checkout, even while some old template
# paths are still Git-tracked. Caller must stop all runtime writers first.
# Move on the same filesystem: do not overwrite a live file from a Git tree
# or a possibly stale backup. The caller installs an EXIT restore trap.
EINFO_DEPLOY_RUNTIME_HOLD=""
EINFO_DEPLOY_RUNTIME_ROOT=""

# Use the OS rename directly; unlike mv, it cannot fall back to copying and
# deleting if a mount or an unexpected filesystem condition prevents rename.
einfo_deploy_rename() {
    node -e 'require("node:fs").renameSync(process.argv[1],process.argv[2])' -- "$1" "$2"
}

einfo_deploy_assert_no_runtime_hold() {
    local project="$1" prior
    for prior in "$project"/server/.deploy-runtime.*; do
        if [[ -e "$prior" || -L "$prior" ]]; then
            echo "Unterbrochenes oder paralleles Deployment: $prior. Erst laufenden Vorgang abschließen." >&2
            return 1
        fi
    done
}

# Atomic fixed-name directory: prevents another deployment or a new runtime
# process from starting before services are stopped. Survives SIGKILL/reboot.
einfo_deploy_begin_runtime_guard() {
    local project="$1" data="$1/server/data" hold="$1/server/.deploy-runtime.guard"
    [[ -d "$project/server" && ! -L "$project/server" ]] || return 1
    [[ -z "$EINFO_DEPLOY_RUNTIME_HOLD" ]] || return 1
    einfo_deploy_assert_no_runtime_hold "$project" || return 1
    [[ -d "$data" && ! -L "$data" ]] || { echo "Fehlendes oder unsicheres Laufzeitdaten-Verzeichnis: $data" >&2; return 1; }
    [[ "$(stat -c %d -- "$data")" == "$(stat -c %d -- "$project/server")" ]] ||
        { echo "Laufzeitdaten liegen auf einem anderen Dateisystem; Deployment abgebrochen." >&2; return 1; }
    (umask 077; mkdir -- "$hold") || return 1
    EINFO_DEPLOY_RUNTIME_HOLD="$hold"
    EINFO_DEPLOY_RUNTIME_ROOT="$data"
}

einfo_deploy_hold_runtime_data() {
    local project="$1" data="$1/server/data"
    [[ -n "$EINFO_DEPLOY_RUNTIME_HOLD" ]] || einfo_deploy_begin_runtime_guard "$project" || return 1
    [[ "$EINFO_DEPLOY_RUNTIME_ROOT" == "$data" && ! -e "$EINFO_DEPLOY_RUNTIME_HOLD/data" ]] || return 1
    [[ -d "$data" && ! -L "$data" ]] || return 1
    if ! einfo_deploy_rename "$data" "$EINFO_DEPLOY_RUNTIME_HOLD/data"; then
        echo "Laufzeitdaten konnten nicht sicher ausgegliedert werden." >&2
        return 1
    fi
}

einfo_deploy_prepare_checkout() {
    local project="$1"
    # Restore only the disposable checkout portion while the original runtime
    # directory is safely separate. Do not stash runtime modifications.
    [[ -n "$EINFO_DEPLOY_RUNTIME_HOLD" && -d "$EINFO_DEPLOY_RUNTIME_HOLD/data" ]] || return 1
    if [[ -n "$(git -C "$project" ls-files -- server/data)" ]]; then
        (umask 077; git -C "$project" restore --source=HEAD --staged --worktree -- server/data)
    fi
}

einfo_deploy_restore_runtime_data() {
    local hold="$EINFO_DEPLOY_RUNTIME_HOLD" data="$EINFO_DEPLOY_RUNTIME_ROOT"
    [[ -n "$hold" ]] || return 0
    # A failed initial rename may have left the original untouched.
    if [[ ! -d "$hold/data" ]]; then
        [[ -d "$data" && ! -L "$data" ]] || { echo "Laufzeitdatenstatus unklar: $hold" >&2; return 1; }
        rmdir -- "$hold" || return 1
    else
        if [[ -e "$data" || -L "$data" ]]; then
            # Never merge Git defaults into a running installation. Retain the
            # disposable checkout until original data is safely back.
            einfo_deploy_rename "$data" "$hold/checkout-data" || return 1
        fi
        if ! einfo_deploy_rename "$hold/data" "$data"; then
            echo "Laufzeitdaten liegen unverändert in $hold/data; nicht neu starten!" >&2
            return 1
        fi
        # Only the disposable Git checkout is removed; the live data is back.
        rm -rf -- "$hold/checkout-data" || return 1
        rmdir -- "$hold" || return 1
    fi
    EINFO_DEPLOY_RUNTIME_HOLD=""
    EINFO_DEPLOY_RUNTIME_ROOT=""
}

# Keep the installed client tracked for --skip-build compatibility, but a
# regular build regenerates it. Never exclude real source changes.
einfo_deploy_code_status() {
    local project="$1" skip_build="$2" format="$3"
    local -a code_paths=(. ':(exclude)server/data')
    if [[ "$skip_build" != true ]]; then
        code_paths+=(':(exclude)server/dist')
    fi
    git -C "$project" status "$format" -- "${code_paths[@]}"
}
