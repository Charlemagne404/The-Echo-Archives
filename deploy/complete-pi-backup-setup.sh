#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077

# This script is deliberately install-only. Backup execution, retention, restore
# drills, and timer activation are separate operator decisions.

readonly SCRIPT_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
readonly REPO_ROOT="${REPO_ROOT:-$(cd -- "${SCRIPT_ROOT}/.." && pwd -P)}"
readonly SERVICE_NAME="echo-archives-offsite-backup.service"
readonly TIMER_NAME="echo-archives-offsite-backup.timer"
readonly SERVICE_SOURCE="${REPO_ROOT}/deploy/${SERVICE_NAME}"
readonly TIMER_SOURCE="${REPO_ROOT}/deploy/${TIMER_NAME}"
readonly BACKUP_SCRIPT_SOURCE="${REPO_ROOT}/deploy/echo-archives-offsite-backup.sh"
readonly WORKFLOW_SOURCE="${REPO_ROOT}/deploy/offsite-backup-workflow.js"
readonly RESTORE_SOURCE="${REPO_ROOT}/deploy/verify-echo-archives-offsite-restore.sh"
readonly TOOL_DIR="/usr/local/lib/echo-archives"
readonly RESTORE_DEST="/usr/local/sbin/echo-archives-offsite-restore"
readonly HOST_BACKUP_ROOT="/var/backups/echo-archives/host-units"
readonly ENV_FILE="/etc/echo-archives/pi-restic.env"
readonly PASSWORD_FILE="/etc/echo-archives/pi-restic-password"
readonly RETENTION_DROPIN="/etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf"

fail() {
  printf 'Echo off-site backup installation failed: %s\n' "$*" >&2
  exit 1
}

usage() {
  printf 'Usage: sudo %s --install-only\n' "${REPO_ROOT}/deploy/complete-pi-backup-setup.sh"
}

[[ "${EUID}" -eq 0 ]] || { usage >&2; exit 1; }
[[ "$#" -eq 1 && "$1" == "--install-only" ]] || { usage >&2; exit 1; }
[[ -d "${REPO_ROOT}" && ! -L "${REPO_ROOT}" ]] || fail "Repository root is missing or unsafe."
getent group echo-archives >/dev/null 2>&1 || fail "The echo-archives system group is unavailable."
exec 9>/run/lock/echo-archives-offsite-install.lock
flock -n 9 || fail "Another off-site backup install is active."
[[ -f "${ENV_FILE}" && ! -L "${ENV_FILE}" ]] || fail "Protected Restic environment is missing."
[[ "$(stat -c '%U:%G %a' "${ENV_FILE}")" == "root:root 600" ]] ||
  fail "Protected Restic environment must be root:root mode 0600."
[[ -f "${PASSWORD_FILE}" && ! -L "${PASSWORD_FILE}" ]] || fail "Protected Restic password file is missing."
[[ "$(stat -c '%U:%G %a' "${PASSWORD_FILE}")" == "root:root 600" ]] ||
  fail "Protected Restic password file must be root:root mode 0600."
(
  set -a
  # Root-owned, mode-0600 configuration is read only; values are never logged.
  source "${ENV_FILE}"
  set +a
  [[ "${RESTIC_REPOSITORY:-}" == "sftp:echo-backup-pi:/home/echo-backup/echo-archives-restic" ]]
  [[ "${RESTIC_PASSWORD_FILE:-}" == "${PASSWORD_FILE}" ]]
  [[ -z "${RESTIC_PASSWORD:-}" ]]
) || fail "Protected Restic configuration does not match the reviewed Pi repository."
[[ ! -e "${RETENTION_DROPIN}" && ! -L "${RETENTION_DROPIN}" ]] ||
  fail "A retention authorization drop-in already exists; review and remove it before the initial no-prune install."

for source in "${SERVICE_SOURCE}" "${TIMER_SOURCE}" "${BACKUP_SCRIPT_SOURCE}" "${WORKFLOW_SOURCE}" "${RESTORE_SOURCE}"; do
  [[ -f "${source}" && ! -L "${source}" ]] || fail "Required install source is missing or unsafe."
done
systemctl is-active --quiet "${SERVICE_NAME}" &&
  fail "Off-site backup service is active; wait for it to finish before installing."
systemctl is-active --quiet "${TIMER_NAME}" &&
  fail "Off-site backup timer is active; stop and review it before installing."
if systemctl is-enabled --quiet "${TIMER_NAME}"; then
  fail "Off-site backup timer is enabled; installation requires it to remain disabled."
fi

bash -n "${BACKUP_SCRIPT_SOURCE}"
bash -n "${RESTORE_SOURCE}"
node --check "${WORKFLOW_SOURCE}"
systemd-analyze verify "${SERVICE_SOURCE}" "${TIMER_SOURCE}"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
backup_dir="${HOST_BACKUP_ROOT}/offsite-install-${timestamp}-$$"
[[ ! -e "${backup_dir}" && ! -L "${backup_dir}" ]] || fail "Pre-install backup destination already exists."
install -d -o root -g root -m 0700 "${backup_dir}"
manifest="${backup_dir}/preinstall-manifest.tsv"
: > "${manifest}"
chmod 0600 "${manifest}"

backup_existing() {
  local source="$1"
  local name="$2"
  if [[ -e "${source}" || -L "${source}" ]]; then
    [[ -f "${source}" && ! -L "${source}" ]] ||
      fail "Refusing to replace an installed path that is not a regular file."
    cp -a -- "${source}" "${backup_dir}/${name}"
    printf 'present\t%s\n' "${source}" >> "${manifest}"
  else
    printf 'absent\t%s\n' "${source}" >> "${manifest}"
  fi
}

backup_existing "${TOOL_DIR}/echo-archives-offsite-backup.sh" "echo-archives-offsite-backup.sh.before"
backup_existing "${TOOL_DIR}/offsite-backup-workflow.js" "offsite-backup-workflow.js.before"
backup_existing "${RESTORE_DEST}" "echo-archives-offsite-restore.before"
backup_existing "/etc/systemd/system/${SERVICE_NAME}" "${SERVICE_NAME}.before"
backup_existing "/etc/systemd/system/${TIMER_NAME}" "${TIMER_NAME}.before"

new_files="${backup_dir}/new-files"
install -d -o root -g root -m 0700 "${new_files}"
install -m 0600 "${BACKUP_SCRIPT_SOURCE}" "${new_files}/echo-archives-offsite-backup.sh"
install -m 0600 "${WORKFLOW_SOURCE}" "${new_files}/offsite-backup-workflow.js"
install -m 0600 "${RESTORE_SOURCE}" "${new_files}/echo-archives-offsite-restore"
install -m 0600 "${SERVICE_SOURCE}" "${new_files}/${SERVICE_NAME}"
install -m 0600 "${TIMER_SOURCE}" "${new_files}/${TIMER_NAME}"
installed_hashes="${backup_dir}/installed.sha256"
: > "${installed_hashes}"
chmod 0600 "${installed_hashes}"
record_install_hash() {
  local staged="$1"
  local target="$2"
  local hash
  hash="$(sha256sum -- "${staged}" | awk '{print $1}')"
  printf '%s  %s\n' "${hash}" "${target}" >> "${installed_hashes}"
}
record_install_hash "${new_files}/echo-archives-offsite-backup.sh" "${TOOL_DIR}/echo-archives-offsite-backup.sh"
record_install_hash "${new_files}/offsite-backup-workflow.js" "${TOOL_DIR}/offsite-backup-workflow.js"
record_install_hash "${new_files}/echo-archives-offsite-restore" "${RESTORE_DEST}"
record_install_hash "${new_files}/${SERVICE_NAME}" "/etc/systemd/system/${SERVICE_NAME}"
record_install_hash "${new_files}/${TIMER_NAME}" "/etc/systemd/system/${TIMER_NAME}"

install -d -o root -g echo-archives -m 0750 "${TOOL_DIR}"
install -o root -g echo-archives -m 0750 "${new_files}/echo-archives-offsite-backup.sh" \
  "${TOOL_DIR}/echo-archives-offsite-backup.sh"
install -o root -g echo-archives -m 0640 "${new_files}/offsite-backup-workflow.js" \
  "${TOOL_DIR}/offsite-backup-workflow.js"
install -o root -g root -m 0750 "${new_files}/echo-archives-offsite-restore" "${RESTORE_DEST}"
install -o root -g root -m 0644 "${new_files}/${SERVICE_NAME}" "/etc/systemd/system/${SERVICE_NAME}"
install -o root -g root -m 0644 "${new_files}/${TIMER_NAME}" "/etc/systemd/system/${TIMER_NAME}"

systemd-analyze verify "/etc/systemd/system/${SERVICE_NAME}" "/etc/systemd/system/${TIMER_NAME}"
systemctl daemon-reload

systemctl is-enabled --quiet "${TIMER_NAME}" && fail "Timer unexpectedly became enabled."
systemctl is-active --quiet "${TIMER_NAME}" && fail "Timer unexpectedly became active."
systemctl is-active --quiet "${SERVICE_NAME}" && fail "Backup service unexpectedly started."

printf '%s\n' \
  "Installed backup tooling and unit files. Pre-install copies: ${backup_dir}" \
  "Rollback metadata: ${backup_dir}/preinstall-manifest.tsv and installed.sha256" \
  "No backup, restore, retention, service start, or timer activation was run." \
  "The off-site timer remains disabled; the default service run preserves all snapshots and local backups."
