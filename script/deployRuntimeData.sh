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

einfo_deploy_hold_runtime_data() {
    local project="$1" data="$1/server/data" hold prior
    [[ -d "$project/server" && ! -L "$project/server" ]] || return 1
    [[ -z "$EINFO_DEPLOY_RUNTIME_HOLD" ]] || return 1
    for prior in "$project"/server/.deploy-runtime.*; do
        if [[ -e "$prior" || -L "$prior" ]]; then
            echo "Unterbrochenes Deployment: $prior. Erst Laufzeitdaten wiederherstellen." >&2
            return 1
        fi
    done
    if [[ ! -e "$data" && ! -L "$data" ]]; then
        echo "Laufzeitdaten fehlen; kein Git-Deployment." >&2
        return 1
    fi
    [[ -d "$data" && ! -L "$data" ]] || { echo "Unsicheres Laufzeitdaten-Verzeichnis: $data" >&2; return 1; }
    # A separate mount cannot be renamed atomically. Do not turn a failed
    # rename into a recursive copy-and-delete.
    [[ "$(stat -c %d -- "$data")" == "$(stat -c %d -- "$project/server")" ]] ||
        { echo "Laufzeitdaten liegen auf einem anderen Dateisystem; Deployment abgebrochen." >&2; return 1; }
    hold=$(mktemp -d "$project/server/.deploy-runtime.XXXXXXXX") || return 1
    EINFO_DEPLOY_RUNTIME_HOLD="$hold"
    EINFO_DEPLOY_RUNTIME_ROOT="$data"
    if ! einfo_deploy_rename "$data" "$hold/data"; then
        echo "Laufzeitdaten konnten nicht sicher ausgegliedert werden." >&2
        return 1
    fi
}

einfo_deploy_prepare_checkout() {
    local project="$1"
    # Restore only the disposable checkout portion while the original runtime
    # directory is safely separate. Do not stash runtime modifications.
    [[ -n "$EINFO_DEPLOY_RUNTIME_HOLD" && -d "$EINFO_DEPLOY_RUNTIME_HOLD/data" ]] || return 0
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
