#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077

readonly HOST_BACKUP_ROOT="/var/backups/echo-archives/host-units"

fail() {
  printf 'Echo off-site backup rollback failed: %s\n' "$*" >&2
  exit 1
}

[[ "${EUID}" -eq 0 ]] || fail "Run as root."
[[ "$#" -eq 1 ]] || fail "Usage: rollback-pi-backup-install.sh /var/backups/echo-archives/host-units/offsite-install-TIMESTAMP-PID"
backup_dir="$1"
[[ "${backup_dir}" == "${HOST_BACKUP_ROOT}"/offsite-install-* ]] || fail "Backup path is outside the reviewed install-backup root."
[[ -d "${backup_dir}" && ! -L "${backup_dir}" ]] || fail "Install backup directory is unavailable or unsafe."
[[ "$(stat -c '%U:%G %a' "${backup_dir}")" == "root:root 700" ]] ||
  fail "Install backup directory must be root:root mode 0700."
manifest="${backup_dir}/preinstall-manifest.tsv"
installed_hashes="${backup_dir}/installed.sha256"
for file in "${manifest}" "${installed_hashes}"; do
  [[ -f "${file}" && ! -L "${file}" ]] || fail "Rollback metadata is missing or unsafe."
  [[ "$(stat -c '%U:%G %a' "${file}")" == "root:root 600" ]] ||
    fail "Rollback metadata must be root:root mode 0600."
done

systemctl is-active --quiet echo-archives-offsite-backup.service &&
  fail "Off-site backup service is active; wait for it to finish before rollback."
systemctl is-active --quiet echo-archives-offsite-backup.timer &&
  fail "Off-site backup timer is active; disable it separately before rollback."
if systemctl is-enabled --quiet echo-archives-offsite-backup.timer; then
  fail "Off-site timer is enabled; disable it separately before rollback."
fi

targets=(
  /usr/local/lib/echo-archives/echo-archives-offsite-backup.sh
  /usr/local/lib/echo-archives/offsite-backup-workflow.js
  /usr/local/sbin/echo-archives-offsite-restore
  /etc/systemd/system/echo-archives-offsite-backup.service
  /etc/systemd/system/echo-archives-offsite-backup.timer
)
[[ "$(wc -l < "${manifest}")" -eq "${#targets[@]}" ]] ||
  fail "Install manifest does not contain exactly the reviewed five targets."

manifest_status() {
  local target="$1"
  awk -F '\t' -v target="${target}" '$2 == target { print $1; count++ }
    END { if (count != 1) exit 1 }' "${manifest}"
}

installed_hash() {
  local target="$1"
  awk -v target="${target}" '$2 == target { print $1; count++ }
    END { if (count != 1) exit 1 }' "${installed_hashes}"
}

for target in "${targets[@]}"; do
  status="$(manifest_status "${target}")" || fail "Manifest target is missing or duplicated."
  [[ "${status}" == present || "${status}" == absent ]] || fail "Manifest status is invalid."
  expected="$(installed_hash "${target}")" || fail "Installed checksum entry is missing or duplicated."
  [[ "${expected}" =~ ^[a-f0-9]{64}$ ]] || fail "Installed checksum entry is malformed."
  prior="${backup_dir}/$(basename -- "${target}").before"
  prior_expected=""
  if [[ "${status}" == present ]]; then
    [[ -f "${prior}" && ! -L "${prior}" ]] || fail "Prior installed copy is missing: ${prior}"
    prior_expected="$(sha256sum -- "${prior}" | awk '{print $1}')"
  fi
  if [[ -e "${target}" || -L "${target}" ]]; then
    [[ -f "${target}" && ! -L "${target}" ]] || fail "Installed target changed type after setup: ${target}"
    actual="$(sha256sum -- "${target}" | awk '{print $1}')"
    if [[ "${actual}" != "${expected}" && "${actual}" != "${prior_expected}" ]]; then
      fail "Installed target changed after setup; inspect before rollback: ${target}"
    fi
  elif [[ "${status}" == absent ]]; then
    : # Partial installation did not reach this originally absent path.
  else
    : # Restore the saved copy if a partial installer failure left it missing.
  fi
done

for target in "${targets[@]}"; do
  status="$(manifest_status "${target}")"
  if [[ "${status}" == present ]]; then
    cp -a -- "${backup_dir}/$(basename -- "${target}").before" "${target}"
  elif [[ -e "${target}" || -L "${target}" ]]; then
    rm -f -- "${target}"
  fi
done

systemctl daemon-reload
printf '%s\n' \
  'Restored only the files recorded in the install manifest.' \
  'No backup, restore, service start, timer activation, or repository operation was run.'
