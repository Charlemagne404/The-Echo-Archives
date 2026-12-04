#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077

DEPLOY_SCRIPT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE_REPO="${SOURCE_REPO:-$(cd "${DEPLOY_SCRIPT_ROOT}/.." && pwd)}"
DEPLOY_ROOT="${DEPLOY_ROOT:-/srv/echo-archives}"
RELEASES_DIR="${DEPLOY_ROOT}/releases"
RUNTIME_DIR="${DEPLOY_ROOT}/runtime"
STAGING_RUNTIME_DIR="${RUNTIME_DIR}/staging"
PRODUCTION_RUNTIME_DIR="${RUNTIME_DIR}/production"
SHARED_DIR="${DEPLOY_ROOT}/shared"
ENV_DIR="${SHARED_DIR}/env"
STATE_DIR="${SHARED_DIR}/state"
CURRENT_LINK="${DEPLOY_ROOT}/current"
STAGING_LINK="${DEPLOY_ROOT}/staging"
PRODUCTION_SITE_LINK="${PRODUCTION_RUNTIME_DIR}/current"
STAGING_SITE_LINK="${STAGING_RUNTIME_DIR}/current"
STAGING_ENV_FILE="${STAGING_ENV_FILE:-${ENV_DIR}/staging.env}"
PRODUCTION_ENV_FILE="${PRODUCTION_ENV_FILE:-${ENV_DIR}/production.env}"
STAGING_SERVICE="${STAGING_SERVICE:-echo-archives-staging.service}"
PRODUCTION_SERVICE="${PRODUCTION_SERVICE:-echo-archives.service}"
STAGING_RUNTIME_USER="${STAGING_RUNTIME_USER:-echo-archives-staging}"
PRODUCTION_BACKUP_SERVICE="${PRODUCTION_BACKUP_SERVICE:-echo-archives-backup.service}"
STAGING_PORT="${STAGING_PORT:-3011}"
PRODUCTION_PORT="${PRODUCTION_PORT:-3010}"
STAGING_URL="${STAGING_URL:-http://127.0.0.1:3011}"
PRODUCTION_URL="${PRODUCTION_URL:-https://echoarchives.net}"
PRODUCTION_DATABASE_PATH="${PRODUCTION_DATABASE_PATH:-/var/lib/echo-archives/community.sqlite}"
STAGING_DATABASE_PATH="${STAGING_DATABASE_PATH:-/var/lib/echo-archives-staging/community.sqlite}"
PRODUCTION_BACKUP_DIR="${PRODUCTION_BACKUP_DIR:-/var/backups/echo-archives}"
STAGING_INTERNAL_HEALTH_PORT="${STAGING_INTERNAL_HEALTH_PORT:-4011}"
PRODUCTION_INTERNAL_HEALTH_PORT="${PRODUCTION_INTERNAL_HEALTH_PORT:-4010}"
STAGING_HEALTH_URL="${STAGING_HEALTH_URL:-http://127.0.0.1:${STAGING_INTERNAL_HEALTH_PORT}/api/health}"
PRODUCTION_HEALTH_URL="${PRODUCTION_HEALTH_URL:-http://127.0.0.1:${PRODUCTION_INTERNAL_HEALTH_PORT}/api/health}"
PRODUCTION_PUBLIC_HEALTH_URL="${PRODUCTION_PUBLIC_HEALTH_URL:-${PRODUCTION_URL}/api/health}"
GIT_REMOTE="${GIT_REMOTE:-origin}"
KEEP_RELEASES="${KEEP_RELEASES:-8}"
MIN_KEEP_RELEASES=8
TEMPORARY_ARTIFACT_MAX_AGE_HOURS="${TEMPORARY_ARTIFACT_MAX_AGE_HOURS:-24}"
HEALTH_CHECK_TIMEOUT_SECONDS="${HEALTH_CHECK_TIMEOUT_SECONDS:-30}"
HEALTH_CHECK_INTERVAL_SECONDS="${HEALTH_CHECK_INTERVAL_SECONDS:-1}"
HEALTH_CHECK_REQUEST_TIMEOUT_SECONDS="${HEALTH_CHECK_REQUEST_TIMEOUT_SECONDS:-2}"
DEPLOYMENT_LOCK_HELD=false

# shellcheck source=runtime-mutable-paths.sh
source "${DEPLOY_SCRIPT_ROOT}/runtime-mutable-paths.sh"

log() {
  printf '[%s] %s\n' "$(date --iso-8601=seconds)" "$*"
}

die() {
  log "ERROR: $*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || die "required command is missing: $1"
}

# Keep the deployed Linux executable contract fixed while giving shell-level
# verification fixtures a narrow command boundary they can replace after
# sourcing this file. Production callers leave this function untouched.
run_release_node() {
  /usr/bin/node "$@"
}

require_deployment_user() {
  [[ "${EUID}" -ne 0 ]] || die "run as the deployment user; the release workflow invokes sudo only for guarded operations"
}

ensure_layout() {
  [[ -n "${DEPLOY_ROOT}" && "${DEPLOY_ROOT}" != "/" && "${DEPLOY_ROOT}" != "${SOURCE_REPO}" ]] ||
    die "DEPLOY_ROOT must be a dedicated directory distinct from SOURCE_REPO"
  mkdir -p -m 0750 "${RELEASES_DIR}" "${STAGING_RUNTIME_DIR}" "${PRODUCTION_RUNTIME_DIR}" "${ENV_DIR}" "${STATE_DIR}"
}

cleanup_stale_temporary_artifacts() {
  local apply="${1:-false}"
  [[ "${apply}" == "true" || "${apply}" == "false" ]] ||
    die "temporary artifact cleanup mode must be true or false"
  [[ "${TEMPORARY_ARTIFACT_MAX_AGE_HOURS}" =~ ^[1-9][0-9]*$ ]] ||
    die "TEMPORARY_ARTIFACT_MAX_AGE_HOURS must be a positive integer"

  local now
  now="$(date +%s)"
  local root candidate name modified_at age_seconds
  for root in "${RELEASES_DIR}" "${STAGING_RUNTIME_DIR}" "${PRODUCTION_RUNTIME_DIR}"; do
    [[ -d "${root}" && ! -L "${root}" ]] || continue
    while IFS= read -r -d '' candidate; do
      [[ -d "${candidate}" && ! -L "${candidate}" ]] || continue
      name="${candidate##*/}"
      if [[ "${root}" == "${RELEASES_DIR}" ]]; then
        [[ "${name}" =~ ^release-[0-9a-f]{40}\.[A-Za-z0-9]+$ ]] || continue
      else
        [[ "${name}" =~ ^runtime-[0-9a-f]{40}\.[A-Za-z0-9]+$ ]] || continue
      fi
      modified_at="$(stat -c '%Y' "${candidate}")"
      age_seconds=$((now - modified_at))
      (( age_seconds >= TEMPORARY_ARTIFACT_MAX_AGE_HOURS * 3600 )) || continue
      if [[ "${root}" != "${RELEASES_DIR}" ]]; then
        local environment prune_result
        if [[ "${root}" == "${STAGING_RUNTIME_DIR}" ]]; then
          environment=staging
        else
          environment=production
        fi
        if ! prune_result="$(runtime_mutable_prune_candidate "${environment}" "${candidate}" "${apply}")"; then
          log "Preserving stale temporary ${environment} runtime artifact because its mutable data could not be compared under the catalogue publication lock."
          continue
        fi
        if [[ "${prune_result}" != "redundant" ]]; then
          log "Preserving stale temporary ${environment} runtime artifact because it contains unique mutable data."
          continue
        fi
        if [[ "${apply}" == "true" ]]; then
          log "Removing stale temporary ${environment} runtime artifact ${candidate}."
        else
          log "Would remove stale temporary ${environment} runtime artifact ${candidate}."
        fi
      elif [[ "${apply}" == "true" ]]; then
        log "Removing stale temporary deployment artifact ${candidate}."
        if [[ "${root}" == "${RELEASES_DIR}" ]]; then
          rm -rf -- "${candidate}"
        fi
      else
        log "Would remove stale temporary deployment artifact ${candidate}."
      fi
    done < <(find "${root}" -mindepth 1 -maxdepth 1 -type d -print0)
  done
}

runtime_mutable_prune_candidate() {
  local environment="$1"
  local candidate="$2"
  local apply="$3"
  [[ "${environment}" == staging || "${environment}" == production ]] || return 2
  [[ "${apply}" == true || "${apply}" == false ]] || return 2
  local active_release active_runtime
  active_release="$(runtime_link_release_id "${environment}" 2>/dev/null || true)"
  [[ "${active_release}" =~ ^[0-9a-f]{40}$ ]] || return 1
  active_runtime="$(runtime_path "${environment}" "${active_release}")"
  [[ -d "${active_runtime}" && ! -L "${active_runtime}" ]] || return 1

  local mode="preview"
  [[ "${apply}" == true ]] && mode="apply"
  local result
  result="$(sudo -n /usr/bin/node "${DEPLOY_SCRIPT_ROOT}/runtime-mutable-prune.js" \
    "${environment}" "${active_runtime}" "${candidate}" "${mode}")" || return 1
  /usr/bin/node - "${result}" <<'NODE'
const result = JSON.parse(process.argv[2]);
if (typeof result.equivalent !== "boolean" || !Number.isInteger(result.uniquePaths)) process.exit(1);
process.stdout.write(result.equivalent ? "redundant" : "unique");
NODE
}

assert_environment_file() {
  local environment="$1"
  local file_path="$2"
  [[ -f "${file_path}" && ! -L "${file_path}" ]] || die "${environment} environment file is missing or unsafe: ${file_path}"
  local mode
  mode="$(stat -c '%a' "${file_path}")"
  [[ "${mode}" == "600" ]] || die "${environment} environment file must be mode 0600: ${file_path} (found ${mode})"
}

validate_environment_file() {
  local environment="$1"
  local file_path="$2"
  validate_environment_with_root "${environment}" "${file_path}" "${SOURCE_REPO}"
}

validate_environment_with_root() {
  local environment="$1"
  local file_path="$2"
  local application_root="$3"
  assert_environment_file "${environment}" "${file_path}"
  [[ -f "${application_root}/deploy/validate-env.js" ]] ||
    die "deployment environment validator is missing from ${application_root}"
  [[ -f "${application_root}/backend/scripts/check-config.js" ]] ||
    die "application configuration validator is missing from ${application_root}"

  # Node's --env-file intentionally does not override inherited variables. Use
  # a small clean environment so a developer's shell cannot silently change the
  # values being validated or leak unrelated credentials into a build. The
  # production env file is root-readable on the host by design; if the
  # deployment user cannot read it, validate it in a short-lived sudo process
  # without printing or copying its contents.
  local -a clean_environment=(
    "PATH=${PATH}"
    "HOME=${HOME:-/tmp}"
    "NODE_ENV=production"
    "ECHO_ENV_FILE=${file_path}"
  )
  if [[ -r "${file_path}" ]]; then
    env -i "${clean_environment[@]}" \
      /usr/bin/node --env-file="${file_path}" "${application_root}/deploy/validate-env.js" "${environment}"
    env -i "${clean_environment[@]}" \
      /usr/bin/node --env-file="${file_path}" "${application_root}/backend/scripts/check-config.js"
  else
    sudo env -i "${clean_environment[@]}" \
      /usr/bin/node --env-file="${file_path}" "${application_root}/deploy/validate-env.js" "${environment}"
    sudo env -i "${clean_environment[@]}" \
      /usr/bin/node --env-file="${file_path}" "${application_root}/backend/scripts/check-config.js"
  fi
}

run_with_environment() {
  local environment="$1"
  local site_url="$2"
  local file_path="$3"
  local root="$4"
  shift 4
  [[ -d "${root}" && ! -L "${root}" ]] || die "release root is missing or unsafe: ${root}"
  [[ -r "${file_path}" ]] || die "environment file is not readable by the deployment user: ${file_path}"
  (
    cd "${root}"
    env -i \
      "PATH=${PATH}" \
      "HOME=${HOME:-/tmp}" \
      "NODE_ENV=production" \
      "DEPLOYMENT_ENV=${environment}" \
      "SITE_URL=${site_url}" \
      "ECHO_ENV_FILE=${file_path}" \
      /usr/bin/node --env-file="${file_path}" "${root}/deploy/run-with-env.js" "$@"
  )
}

run_in_test_environment() {
  local root="$1"
  shift
  [[ -d "${root}" && ! -L "${root}" ]] || die "test root is missing or unsafe: ${root}"

  local test_state
  test_state="$(mktemp -d /tmp/echo-release-test-env.XXXXXX)" || return 1

  (
    trap 'rm -rf -- "${test_state}"' EXIT
    cd "${root}"
    mkdir -p "${test_state}/import-staging"
    env -i \
      "PATH=${PATH}" \
      "HOME=${HOME:-/tmp}" \
      NODE_ENV=test \
      HOST=127.0.0.1 \
      SITE_URL=http://127.0.0.1 \
      STATIC_ROOT="${root}" \
      DB_PATH="${test_state}/community.sqlite" \
      IMPORT_STAGING_ROOT="${test_state}/import-staging" \
      SERVE_STATIC=true \
      INTERNAL_HEALTH_PORT=0 \
      IMPORT_AUTO_WORKER=false \
      IMPORT_AUTO_DISCOVERY=false \
      "$@"
  )
}

prepare_release_permissions() {
  local release_root="$1"
  if [[ ! -d "${release_root}" || -L "${release_root}" ]]; then
    log "ERROR: release root is missing or unsafe: ${release_root}" >&2
    return 1
  fi
  if ! getent passwd echo-archives >/dev/null; then
    log "ERROR: dedicated runtime account echo-archives is missing" >&2
    return 1
  fi
  find "${release_root}" -xdev -type d -exec setfacl -m u:echo-archives:r-x {} + || return 1
  find "${release_root}" -xdev -type f -exec setfacl -m u:echo-archives:r-- {} + || return 1
  if getent passwd "${STAGING_RUNTIME_USER}" >/dev/null; then
    find "${release_root}" -xdev -type d -exec setfacl -m "u:${STAGING_RUNTIME_USER}:r-x" {} + || return 1
    find "${release_root}" -xdev -type f -exec setfacl -m "u:${STAGING_RUNTIME_USER}:r--" {} + || return 1
  fi
}

prepare_runtime_permissions() {
  local environment="$1"
  local runtime_root="$2"
  local runtime_user="echo-archives"
  [[ "${environment}" == "staging" ]] && runtime_user="${STAGING_RUNTIME_USER}"
  [[ "${environment}" == "staging" || "${environment}" == "production" ]] || {
    log "ERROR: unknown runtime environment: ${environment}" >&2
    return 1
  }
  if [[ ! -d "${runtime_root}" || -L "${runtime_root}" ]]; then
    log "ERROR: runtime root is missing or unsafe: ${runtime_root}" >&2
    return 1
  fi
  if ! getent passwd "${runtime_user}" >/dev/null; then
    log "ERROR: dedicated runtime account ${runtime_user} is missing" >&2
    return 1
  fi
  local deployment_user
  deployment_user="$(id -un)"
  local unexpected_owner
  unexpected_owner="$(find "${runtime_root}" -xdev \
    \( -type d -user "${runtime_user}" -prune \) -o \
    \( \( -type d -o -type f \) ! -user "${deployment_user}" ! -user "${runtime_user}" \
      ! -user echo-archives -print -quit \))" || return 1
  if [[ -n "${unexpected_owner}" ]]; then
    log "ERROR: runtime content has an unsupported owner: ${unexpected_owner}" >&2
    return 1
  fi
  find "${runtime_root}" -xdev \
    \( -type d -user "${runtime_user}" -prune \) -o \
    \( -type d -user "${deployment_user}" -exec setfacl -m "u:${runtime_user}:r-x" {} + \) -o \
    \( -type f -user "${deployment_user}" -exec setfacl -m "u:${runtime_user}:r--" {} + \) -o \
    \( -type d -user echo-archives -exec setfacl -m "u:${runtime_user}:r-x" {} + \) -o \
    \( -type f -user echo-archives -exec setfacl -m "u:${runtime_user}:r--" {} + \) || return 1
}

runtime_environment_dir() {
  case "$1" in
    staging) printf '%s\n' "${STAGING_RUNTIME_DIR}" ;;
    production) printf '%s\n' "${PRODUCTION_RUNTIME_DIR}" ;;
    *) die "unknown runtime environment: $1" ;;
  esac
}

runtime_path() {
  local environment="$1"
  local release_id="$2"
  assert_release_id "${release_id}"
  printf '%s/%s\n' "$(runtime_environment_dir "${environment}")" "${release_id}"
}

runtime_site_link() {
  case "$1" in
    staging) printf '%s\n' "${STAGING_SITE_LINK}" ;;
    production) printf '%s\n' "${PRODUCTION_SITE_LINK}" ;;
    *) die "unknown runtime environment: $1" ;;
  esac
}

link_runtime_children() {
  local source_dir="$1"
  local destination_dir="$2"
  local excluded_names="$3"
  [[ -d "${source_dir}" && ! -L "${source_dir}" ]] || return 1
  mkdir -p "${destination_dir}" || return 1
  local child name
  while IFS= read -r -d '' child; do
    name="${child##*/}"
    case ",${excluded_names}," in
      *,"${name}",*) continue ;;
    esac
    ln -s "${child}" "${destination_dir}/${name}" || return 1
  done < <(find "${source_dir}" -xdev -mindepth 1 -maxdepth 1 -print0)
}

copy_runtime_mutable_tree() {
  local release_root="$1"
  local runtime_root="$2"
  [[ -d "${release_root}" && ! -L "${release_root}" ]] || return 1
  mkdir -p "${runtime_root}" || return 1
  [[ ! -L "${runtime_root}/import-staging" ]] || return 1

  local child name
  while IFS= read -r -d '' child; do
    name="${child##*/}"
    case "${name}" in
      # Import staging is mutable runtime state, like the catalogue overlays
      # below. Never point it back into an immutable release tree.
      catalog-src|images|data|docs|import-staging) ;;
      *) ln -s "${child}" "${runtime_root}/${name}" || return 1 ;;
    esac
  done < <(find "${release_root}" -xdev -mindepth 1 -maxdepth 1 -print0)

  mkdir -p "${runtime_root}/import-staging" || return 1
  [[ -d "${runtime_root}/import-staging" && ! -L "${runtime_root}/import-staging" ]] || return 1

  cp -a -- "${release_root}/catalog-src" "${runtime_root}/catalog-src" || return 1

  mkdir -p "${runtime_root}/images" || return 1
  link_runtime_children "${release_root}/images" "${runtime_root}/images" "covers,generated" || return 1
  if [[ -d "${release_root}/images/covers" ]]; then
    cp -a -- "${release_root}/images/covers" "${runtime_root}/images/covers" || return 1
  else
    mkdir -p "${runtime_root}/images/covers" || return 1
  fi
  if [[ -d "${release_root}/images/generated" ]]; then
    mkdir -p "${runtime_root}/images/generated" || return 1
    link_runtime_children "${release_root}/images/generated" "${runtime_root}/images/generated" "covers" || return 1
    if [[ -d "${release_root}/images/generated/covers" ]]; then
      cp -a -- "${release_root}/images/generated/covers" "${runtime_root}/images/generated/covers" || return 1
    else
      mkdir -p "${runtime_root}/images/generated/covers" || return 1
    fi
  fi

  mkdir -p "${runtime_root}/data" || return 1
  link_runtime_children "${release_root}/data" "${runtime_root}/data" \
    "shows.json,collections.json,search-index.json,archive-stats.json,tag-taxonomy.json,reviews" || return 1
  if [[ -d "${release_root}/data/reviews" ]]; then
    cp -a -- "${release_root}/data/reviews" "${runtime_root}/data/reviews" || return 1
  else
    mkdir -p "${runtime_root}/data/reviews" || return 1
  fi
  for name in shows.json collections.json search-index.json archive-stats.json tag-taxonomy.json; do
    if [[ -f "${release_root}/data/${name}" ]]; then
      cp -a -- "${release_root}/data/${name}" "${runtime_root}/data/${name}" || return 1
    fi
  done

  mkdir -p "${runtime_root}/docs" || return 1
  link_runtime_children "${release_root}/docs" "${runtime_root}/docs" "generated" || return 1
  if [[ -d "${release_root}/docs/generated" ]]; then
    cp -a -- "${release_root}/docs/generated" "${runtime_root}/docs/generated" || return 1
  else
    mkdir -p "${runtime_root}/docs/generated" || return 1
  fi
}

active_runtime_path() {
  local environment="$1"
  local link_path
  link_path="$(runtime_site_link "${environment}")"
  [[ -L "${link_path}" ]] || return 1
  local resolved
  resolved="$(readlink -f -- "${link_path}")"
  local expected_root="${RUNTIME_DIR}/${environment}"
  [[ "${resolved}" == "${expected_root}"/* && -d "${resolved}" && ! -L "${resolved}" ]] || return 1
  printf '%s\n' "${resolved}"
}

preserve_runtime_mutable_state() {
  local environment="$1"
  local source_root="$2"
  local target_root="$3"
  [[ -d "${source_root}" && ! -L "${source_root}" ]] || return 0
  [[ -d "${target_root}" && ! -L "${target_root}" ]] || return 1
  [[ "${source_root}" != "${target_root}" ]] || return 0

  local active_source
  active_source="$(active_runtime_path "${environment}" 2>/dev/null || true)"
  [[ -n "${active_source}" && "${source_root}" == "${active_source}" ]] || {
    log "ERROR: mutable runtime source is not the active ${environment} runtime." >&2
    return 1
  }
  local environment_dir
  environment_dir="$(runtime_environment_dir "${environment}")"
  [[ "$(dirname -- "${target_root}")" == "${environment_dir}" && "$(readlink -f -- "${target_root}")" == "${target_root}" ]] || {
    log "ERROR: mutable runtime target is outside the ${environment} runtime directory." >&2
    return 1
  }

  local relative_path source_path target_path
  for relative_path in "${runtime_mutable_paths[@]}"; do
    source_path="${source_root}/${relative_path}"
    target_path="${target_root}/${relative_path}"
    [[ -e "${source_path}" || -L "${source_path}" ]] || continue
    local parent_relative="${relative_path%/*}"
    [[ "${parent_relative}" != "${relative_path}" ]] || continue
    local parent_path="${target_root}"
    local parent_part
    local -a parent_parts
    IFS='/' read -r -a parent_parts <<< "${parent_relative}"
    for parent_part in "${parent_parts[@]}"; do
      parent_path="${parent_path}/${parent_part}"
      [[ ! -L "${parent_path}" ]] || {
        log "ERROR: mutable runtime target has a symlink parent: ${parent_path}" >&2
        return 1
      }
      if [[ -e "${parent_path}" ]]; then
        [[ -d "${parent_path}" ]] || {
          log "ERROR: mutable runtime target parent is not a directory: ${parent_path}" >&2
          return 1
        }
      else
        mkdir -- "${parent_path}" || return 1
      fi
    done
  done
  sudo /usr/bin/bash "${DEPLOY_SCRIPT_ROOT}/preserve-runtime-mutable-state.sh" \
    "${RUNTIME_DIR}" "${environment}" "${source_root}" "${target_root}"
}

prepare_runtime_tree() {
  local environment="$1"
  local release_id="$2"
  local release_root
  release_root="$(release_path "${release_id}")"
  local environment_dir
  environment_dir="$(runtime_environment_dir "${environment}")"
  local final_path
  final_path="$(runtime_path "${environment}" "${release_id}")"
  local previous_runtime_path
  previous_runtime_path="$(active_runtime_path "${environment}" 2>/dev/null || true)"

  if [[ -d "${final_path}" ]]; then
    preserve_runtime_mutable_state "${environment}" "${previous_runtime_path}" "${final_path}" ||
      die "could not preserve ${environment} mutable runtime state"
    verify_runtime_tree "${environment}" "${release_id}"
    prepare_runtime_permissions "${environment}" "${final_path}" ||
      die "could not prepare ${environment} runtime permissions"
    log "Runtime content for ${environment} ${release_id} already exists; reusing it."
    return 0
  fi
  [[ ! -e "${final_path}" ]] || die "runtime path exists but is not a directory: ${final_path}"

  local temporary_path
  # Keep the temporary parent visible and safe for Express static path
  # resolution. It is never selected by a runtime pointer until it is renamed
  # to the complete release-specific directory.
  temporary_path="$(mktemp -d "${environment_dir}/runtime-${release_id}.XXXXXX")"
  if ! copy_runtime_mutable_tree "${release_root}" "${temporary_path}" ||
    ! preserve_runtime_mutable_state "${environment}" "${previous_runtime_path}" "${temporary_path}" ||
    ! prepare_runtime_permissions "${environment}" "${temporary_path}"; then
    sudo /usr/bin/rm -rf -- "${temporary_path}" ||
      log "ERROR: could not clean incomplete runtime content at ${temporary_path}" >&2
    return 1
  fi
  if ! chmod 0750 "${temporary_path}"; then
    sudo /usr/bin/rm -rf -- "${temporary_path}" ||
      log "ERROR: could not clean incomplete runtime content at ${temporary_path}" >&2
    return 1
  fi
  if ! mv -Tf -- "${temporary_path}" "${final_path}"; then
    sudo /usr/bin/rm -rf -- "${temporary_path}" ||
      log "ERROR: could not clean incomplete runtime content at ${temporary_path}" >&2
    return 1
  fi
  log "Runtime content ready for ${environment} ${release_id}."
}

verify_runtime_tree() {
  local environment="$1"
  local release_id="$2"
  local path
  path="$(runtime_path "${environment}" "${release_id}")"
  [[ -d "${path}" && ! -L "${path}" ]] || die "runtime content is missing: ${environment} ${release_id}"
  [[ "$(readlink -f -- "${path}/release.json")" == "$(release_path "${release_id}")/release.json" ]] ||
    die "runtime metadata does not point to its release: ${environment} ${release_id}"
  [[ -d "${path}/catalog-src" && -d "${path}/data" && -d "${path}/images" ]] ||
    die "runtime content is incomplete: ${environment} ${release_id}"
}

atomic_runtime_switch() {
  local environment="$1"
  local link_path
  link_path="$(runtime_site_link "${environment}")"
  local release_id="$2"
  verify_runtime_tree "${environment}" "${release_id}"
  local temporary_link="${link_path}.next.$$"
  [[ ! -e "${link_path}" || -L "${link_path}" ]] || die "runtime link is a regular directory/file: ${link_path}"
  [[ ! -e "${temporary_link}" || -L "${temporary_link}" ]] || die "temporary runtime link already exists: ${temporary_link}"
  rm -f -- "${temporary_link}"
  ln -s "${release_id}" "${temporary_link}"
  mv -Tf -- "${temporary_link}" "${link_path}"
}

remove_runtime_link() {
  local environment="$1"
  local link_path
  link_path="$(runtime_site_link "${environment}")"
  if [[ ! -e "${link_path}" && ! -L "${link_path}" ]]; then
    return 0
  fi
  [[ -L "${link_path}" ]] || die "runtime link is not a symlink: ${link_path}"
  rm -f -- "${link_path}"
}

runtime_link_release_id() {
  local environment="$1"
  local link_path
  link_path="$(runtime_site_link "${environment}")"
  [[ -L "${link_path}" ]] || return 1
  local target
  target="$(readlink "${link_path}")"
  assert_release_id "${target}"
  [[ "$(readlink -f -- "${link_path}")" == "$(runtime_path "${environment}" "${target}")" ]] || return 1
  printf '%s\n' "${target}"
}

grant_active_runtime_write_paths() {
  local environment="$1"
  local service_user="echo-archives"
  [[ "${environment}" == "staging" ]] && service_user="${STAGING_RUNTIME_USER}"
  [[ "${environment}" == "staging" || "${environment}" == "production" ]] || {
    log "ERROR: unknown runtime environment: ${environment}" >&2
    return 1
  }
  local link_path
  link_path="$(runtime_site_link "${environment}")"
  local release_root
  release_root="$(readlink -f -- "${link_path}")"
  local expected_root="${RUNTIME_DIR}/${environment}"
  if [[ "${release_root}" != "${expected_root}"/* || ! -d "${release_root}" || -L "${release_root}" ]]; then
    log "ERROR: active runtime link resolves outside the ${environment} runtime directory: ${link_path}" >&2
    return 1
  fi

  local relative_path
  local deployment_user
  deployment_user="$(id -un)"
  for relative_path in \
    import-staging \
    catalog-src/shows \
    images/covers \
    images/generated/covers \
    data \
    data/reviews \
    docs/generated; do
    local directory_path="${release_root}/${relative_path}"
    if [[ -d "${directory_path}" ]]; then
      local owner
      owner="$(stat -c '%U' -- "${directory_path}")" || return 1
      if [[ "${owner}" == "${deployment_user}" ]]; then
        setfacl -m "u:${service_user}:rwx" "${directory_path}" || return 1
      elif [[ "${owner}" == "${service_user}" ]]; then
        local mode owner_mode
        mode="$(stat -c '%a' -- "${directory_path}")" || return 1
        owner_mode=$(( (8#${mode} >> 6) & 7 ))
        (( (owner_mode & 7) == 7 )) || {
          log "ERROR: service-owned runtime directory is not owner-writable: ${directory_path}" >&2
          return 1
        }
      elif [[ "${environment}" == "staging" && "${owner}" == "echo-archives" ]]; then
        sudo setfacl -m "u:${service_user}:rwx" "${directory_path}" || return 1
      else
        log "ERROR: runtime write directory has an unsupported owner: ${directory_path}" >&2
        return 1
      fi
    fi
  done

  for relative_path in \
    data/shows.json \
    data/collections.json \
    data/search-index.json \
    data/archive-stats.json \
    data/tag-taxonomy.json \
    docs/generated/catalog-status.json \
    docs/generated/catalog-status.md; do
    local file_path="${release_root}/${relative_path}"
    if [[ -f "${file_path}" ]]; then
      local owner
      owner="$(stat -c '%U' -- "${file_path}")" || return 1
      if [[ "${owner}" == "${deployment_user}" ]]; then
        setfacl -m "u:${service_user}:rw" "${file_path}" || return 1
      elif [[ "${owner}" == "${service_user}" ]]; then
        local mode owner_mode
        mode="$(stat -c '%a' -- "${file_path}")" || return 1
        owner_mode=$(( (8#${mode} >> 6) & 7 ))
        (( (owner_mode & 6) == 6 )) || {
          log "ERROR: service-owned runtime file is not owner-writable: ${file_path}" >&2
          return 1
        }
      elif [[ "${environment}" == "staging" && "${owner}" == "echo-archives" ]]; then
        sudo setfacl -m "u:${service_user}:rw" "${file_path}" || return 1
      else
        log "ERROR: runtime write file has an unsupported owner: ${file_path}" >&2
        return 1
      fi
    fi
  done
}

resolve_commit() {
  local requested="$1"
  local commit
  commit="$(git -C "${SOURCE_REPO}" rev-parse --verify "${requested}^{commit}" 2>/dev/null)" ||
    die "cannot resolve Git commit or ref: ${requested}"
  [[ "${commit}" =~ ^[0-9a-f]{40}$ ]] || die "resolved commit is not a full SHA: ${commit}"
  printf '%s\n' "${commit}"
}

fetch_source() {
  log "Fetching ${GIT_REMOTE} refs without changing the checked-out files."
  git -C "${SOURCE_REPO}" fetch --prune --tags "${GIT_REMOTE}" >/dev/null
}

assert_release_id() {
  [[ "$1" =~ ^[0-9a-f]{40}$ ]] || die "unsafe release id: $1"
}

release_path() {
  local release_id="$1"
  assert_release_id "${release_id}"
  printf '%s/%s\n' "${RELEASES_DIR}" "${release_id}"
}

release_commit() {
  local release_id="$1"
  local path
  path="$(release_path "${release_id}")"
  [[ -d "${path}" && ! -L "${path}" ]] || die "release directory is missing or unsafe: ${path}"
  run_release_node - "${path}/release.json" <<'NODE'
const fs = require("node:fs");
const filePath = process.argv[2];
const metadata = JSON.parse(fs.readFileSync(filePath, "utf8"));
if (typeof metadata.commit !== "string" || !/^[0-9a-f]{40}$/.test(metadata.commit)) process.exit(1);
process.stdout.write(metadata.commit);
NODE
}

verify_release() {
  local release_id="$1"
  local expected_commit="${2:-${release_id}}"
  assert_release_id "${release_id}"
  local path
  path="$(release_path "${release_id}")"
  [[ -d "${path}" && ! -L "${path}" ]] || die "release is missing: ${release_id}"
  [[ -f "${path}/release.json" && ! -L "${path}/release.json" ]] || die "release metadata is missing: ${release_id}"
  run_release_node - "${path}/release.json" "${release_id}" "${expected_commit}" <<'NODE' ||
const fs = require("node:fs");
const [filePath, expectedReleaseId, expectedCommit] = process.argv.slice(2);
const metadata = JSON.parse(fs.readFileSync(filePath, "utf8"));
if (metadata.commit !== expectedCommit) process.exit(1);
if (metadata.releaseId && metadata.releaseId !== expectedReleaseId) process.exit(1);
NODE
    die "release metadata does not match expected commit or release id: ${release_id}"
  [[ -f "${path}/backend/server.js" && -d "${path}/backend/node_modules" ]] ||
    die "release is incomplete: ${release_id}"
}

atomic_switch() {
  local link_path="$1"
  local release_id="$2"
  verify_release "${release_id}"
  [[ "${link_path}" == "${DEPLOY_ROOT}/current" || "${link_path}" == "${DEPLOY_ROOT}/staging" ]] ||
    die "refusing to switch an unapproved symlink: ${link_path}"
  [[ ! -e "${link_path}" || -L "${link_path}" ]] || die "release link is a regular directory/file: ${link_path}"
  local temporary_link="${link_path}.next.$$"
  [[ ! -e "${temporary_link}" || -L "${temporary_link}" ]] || die "temporary release link already exists: ${temporary_link}"
  rm -f -- "${temporary_link}"
  ln -s "releases/${release_id}" "${temporary_link}"
  mv -Tf -- "${temporary_link}" "${link_path}"
}

remove_release_link() {
  local link_path="$1"
  [[ "${link_path}" == "${DEPLOY_ROOT}/current" || "${link_path}" == "${DEPLOY_ROOT}/staging" ]] ||
    die "refusing to remove an unapproved release link: ${link_path}"
  if [[ ! -e "${link_path}" && ! -L "${link_path}" ]]; then
    return 0
  fi
  [[ -L "${link_path}" ]] || die "release link is not a symlink: ${link_path}"
  rm -f -- "${link_path}"
}

link_release_id() {
  local link_path="$1"
  [[ -L "${link_path}" ]] || return 1
  local target
  target="$(readlink "${link_path}")"
  [[ "${target}" == releases/* ]] || return 1
  local release_id="${target#releases/}"
  assert_release_id "${release_id}"
  printf '%s\n' "${release_id}"
}

restart_service() {
  local service="$1"
  log "Clearing any prior systemd failure/start-limit state for ${service}."
  if ! sudo systemctl reset-failed "${service}"; then
    log "ERROR: could not clear systemd failure/start-limit state for ${service}." >&2
    return 1
  fi
  log "Restarting ${service}."
  if ! sudo systemctl restart "${service}"; then
    log "ERROR: systemd restart failed for ${service}." >&2
    readiness_diagnostics "restart failure" "${service}"
    return 1
  fi
}

assert_staging_isolation() {
  local properties user group private_network protect_proc address_families inaccessible required_path
  properties="$(systemctl show "${STAGING_SERVICE}" \
    -p User -p Group -p PrivateNetwork -p ProtectProc -p RestrictAddressFamilies -p InaccessiblePaths)" || return 1
  user="$(sed -n 's/^User=//p' <<<"${properties}")"
  group="$(sed -n 's/^Group=//p' <<<"${properties}")"
  private_network="$(sed -n 's/^PrivateNetwork=//p' <<<"${properties}")"
  protect_proc="$(sed -n 's/^ProtectProc=//p' <<<"${properties}")"
  address_families="$(sed -n 's/^RestrictAddressFamilies=//p' <<<"${properties}")"
  inaccessible="$(sed -n 's/^InaccessiblePaths=//p' <<<"${properties}")"

  [[ "${user}" == "${STAGING_RUNTIME_USER}" && "${group}" == "${STAGING_RUNTIME_USER}" ]] || {
    log "ERROR: staging must run as ${STAGING_RUNTIME_USER}:${STAGING_RUNTIME_USER}" >&2
    return 1
  }
  [[ "${private_network}" == "yes" && "${protect_proc}" == "invisible" ]] || {
    log "ERROR: staging must use a private network namespace and invisible process view" >&2
    return 1
  }
  [[ "${address_families}" == "AF_INET AF_INET6" ]] || {
    log "ERROR: staging must allow only IPv4/IPv6 socket(2) address families" >&2
    return 1
  }
  getent passwd "${STAGING_RUNTIME_USER}" >/dev/null || {
    log "ERROR: dedicated staging account ${STAGING_RUNTIME_USER} is missing" >&2
    return 1
  }
  [[ " $(id -nG "${STAGING_RUNTIME_USER}") " != *" echo-archives "* ]] || {
    log "ERROR: the staging account must not belong to the production service group" >&2
    return 1
  }
  for required_path in \
    /srv/echo-archives/current \
    /srv/echo-archives/runtime/production \
    /srv/echo-archives/shared/env/production.env \
    /srv/echo-archives/shared/state \
    /var/lib/echo-archives \
    /var/backups/echo-archives; do
    [[ "${inaccessible}" == *"${required_path}"* ]] || {
      log "ERROR: staging filesystem fence is missing: ${required_path}" >&2
      return 1
    }
  done
}

run_staging_probe() {
  systemctl is-active --quiet "${STAGING_SERVICE}" || {
    log "ERROR: staging must be active before a namespace probe can join it" >&2
    return 1
  }
  local unit_name="echo-archives-staging-probe-${BASHPID}-$(date +%s%N)"
  sudo systemd-run --quiet --wait --pipe --collect \
    --unit="${unit_name}" \
    --property=Type=exec \
    --property="JoinsNamespaceOf=${STAGING_SERVICE}" \
    --property="User=${STAGING_RUNTIME_USER}" \
    --property="Group=${STAGING_RUNTIME_USER}" \
    --property=PrivateNetwork=yes \
    --property=PrivateTmp=yes \
    --property=PrivateDevices=yes \
    --property=ProtectSystem=strict \
    --property=ReadWritePaths=/var/lib/echo-archives-staging \
    --property=ProtectHome=read-only \
    --property=ProtectProc=invisible \
    --property=ProcSubset=pid \
    --property=ProtectClock=yes \
    --property=ProtectControlGroups=yes \
    --property=ProtectHostname=yes \
    --property=ProtectKernelLogs=yes \
    --property=ProtectKernelModules=yes \
    --property=ProtectKernelTunables=yes \
    --property=NoNewPrivileges=yes \
    --property=CapabilityBoundingSet= \
    --property=RestrictNamespaces=yes \
    --property=RestrictAddressFamilies=AF_INET\ AF_INET6 \
    --property='InaccessiblePaths=-/srv/echo-archives/current -/srv/echo-archives/runtime/production -/srv/echo-archives/shared/env/production.env -/srv/echo-archives/shared/state -/var/lib/echo-archives -/var/backups/echo-archives' \
    --property=ReadOnlyPaths=/srv/echo-archives/releases \
    -- "$@"
}

acquire_deployment_lock() {
  require_command flock
  if [[ "${DEPLOYMENT_LOCK_HELD:-false}" == "true" ]]; then
    return 0
  fi
  local lock_path="${STATE_DIR}/deployment.lock"
  exec 9>"${lock_path}"
  flock -n 9 || die "another Echo release operation is already running: ${lock_path}"
  DEPLOYMENT_LOCK_HELD=true
}

health_duration_milliseconds() {
  local value="$1"
  [[ "${value}" =~ ^[0-9]+([.][0-9]+)?$ ]] || return 1
  awk -v value="${value}" 'BEGIN {
    milliseconds = value * 1000;
    if (milliseconds < 1) exit 1;
    printf "%.0f\n", milliseconds;
  }'
}

health_now_milliseconds() {
  date +%s%3N
}

health_response_is_ready() {
  local output="$1"
  local expected_environment="$2"
  local expected_commit="$3"
  run_release_node - "${output}" "${expected_environment}" "${expected_commit}" <<'NODE'
const fs = require("node:fs");
const [filePath, expectedEnvironment, expectedCommit] = process.argv.slice(2);
let health = null;
try {
  health = JSON.parse(fs.readFileSync(filePath, "utf8"));
} catch (_error) {
  process.exit(1);
}

const release = health && typeof health.release === "object" && health.release !== null ? health.release : {};
const summary = {
  ok: health?.ok,
  status: health?.status,
  environment: health?.environment,
  release: {
    id: release.id,
    commit: release.commit,
  },
};

if (
  health?.ok !== true ||
  health?.status !== "ok" ||
  health?.environment !== expectedEnvironment ||
  release.id !== expectedCommit ||
  release.commit !== expectedCommit
) {
  console.error(JSON.stringify(summary));
  process.exit(1);
}
NODE
}

sanitize_readiness_diagnostics() {
  sed -E \
    -e 's/(password|secret|token|cookie|authorization|api[-_]?key|hmac)[[:space:]]*[=:][[:space:]]*[^[:space:]]+/\1=[REDACTED]/Ig' \
    -e 's/(bearer[[:space:]]+)[^[:space:]]+/\1[REDACTED]/Ig'
}

readiness_diagnostics() {
  local label="$1"
  local service="$2"
  local journal_namespace=""
  case "${service}" in
    "${PRODUCTION_SERVICE}") journal_namespace="echo-archives" ;;
  esac
  log "Sanitized ${label} readiness diagnostics for ${service}:" >&2
  {
    systemctl show "${service}" -p ActiveState -p SubState -p MainPID -p ExecMainStatus -p Result -p WorkingDirectory || true
    systemctl status "${service}" --no-pager --lines=20 || true
    if [[ -n "${journal_namespace}" ]]; then
      journalctl --namespace="${journal_namespace}" -u "${service}" -n 40 --no-pager -o short-iso || true
    else
      journalctl -u "${service}" -n 40 --no-pager -o short-iso || true
    fi
  } 2>&1 | sanitize_readiness_diagnostics >&2
}

health_check() {
  local label="$1"
  local url="$2"
  local expected_environment="$3"
  local expected_commit="$4"
  local timeout_seconds="${HEALTH_CHECK_TIMEOUT_SECONDS}"
  local interval_seconds="${HEALTH_CHECK_INTERVAL_SECONDS}"
  local request_timeout_seconds="${HEALTH_CHECK_REQUEST_TIMEOUT_SECONDS}"
  local timeout_ms interval_ms request_timeout_ms
  timeout_ms="$(health_duration_milliseconds "${timeout_seconds}")" ||
    die "HEALTH_CHECK_TIMEOUT_SECONDS must be a positive duration"
  interval_ms="$(health_duration_milliseconds "${interval_seconds}")" ||
    die "HEALTH_CHECK_INTERVAL_SECONDS must be a positive duration"
  request_timeout_ms="$(health_duration_milliseconds "${request_timeout_seconds}")" ||
    die "HEALTH_CHECK_REQUEST_TIMEOUT_SECONDS must be a positive duration"

  local service
  case "${expected_environment}" in
    staging) service="${STAGING_SERVICE}" ;;
    production) service="${PRODUCTION_SERVICE}" ;;
    *)
      log "ERROR: unknown health environment: ${expected_environment}" >&2
      return 1
      ;;
  esac

  local output
  output="$(mktemp /tmp/echo-release-health.XXXXXX)"
  local start_ms deadline_ms now_ms remaining_ms request_max_time sleep_seconds
  start_ms="$(health_now_milliseconds)"
  deadline_ms=$((start_ms + timeout_ms))
  local attempt=0
  local last_failure="the health endpoint was not ready"

  while :; do
    now_ms="$(health_now_milliseconds)"
    (( now_ms < deadline_ms )) || break
    remaining_ms=$((deadline_ms - now_ms))
    request_max_time="${request_timeout_seconds}"
    if (( request_timeout_ms > remaining_ms )); then
      request_max_time="$(awk -v milliseconds="${remaining_ms}" 'BEGIN { printf "%.3f", milliseconds / 1000 }')"
    fi
    attempt=$((attempt + 1))

    local request_succeeded=false
    if [[ "${expected_environment}" == "staging" ]]; then
      if run_staging_probe /usr/bin/curl --fail --silent --show-error \
        --max-time "${request_max_time}" "${url}" >"${output}" 2>/dev/null; then
        request_succeeded=true
      fi
    elif curl --fail --silent --show-error --max-time "${request_max_time}" --output "${output}" "${url}" 2>/dev/null; then
      request_succeeded=true
    fi

    if [[ "${request_succeeded}" == "true" ]]; then
      if ! health_response_is_ready "${output}" "${expected_environment}" "${expected_commit}" 2>/dev/null; then
        last_failure="the health response was unhealthy or did not identify ${expected_environment}/${expected_commit}"
      elif ! verify_running_release "${expected_environment}" "${expected_commit}" >/dev/null 2>&1; then
        last_failure="the service or running release did not yet match ${expected_environment}/${expected_commit}"
      else
        rm -f -- "${output}"
        log "${label} health passed for ${expected_commit} after ${attempt} attempt(s)."
        return 0
      fi
    else
      last_failure="the health endpoint was unavailable"
    fi
    rm -f -- "${output}"

    now_ms="$(health_now_milliseconds)"
    (( now_ms < deadline_ms )) || break
    remaining_ms=$((deadline_ms - now_ms))
    sleep_seconds="${interval_seconds}"
    if (( interval_ms > remaining_ms )); then
      sleep_seconds="$(awk -v milliseconds="${remaining_ms}" 'BEGIN { printf "%.3f", milliseconds / 1000 }')"
    fi
    sleep "${sleep_seconds}"
  done

  rm -f -- "${output}"
  log "ERROR: ${label} health did not become ready within ${timeout_seconds}s after ${attempt} attempt(s): ${last_failure}." >&2
  readiness_diagnostics "${label}" "${service}"
  return 1
}

verify_running_release() {
  local environment="$1"
  local expected_commit="$2"
  local service
  local link_path
  case "${environment}" in
    staging)
      service="${STAGING_SERVICE}"
      link_path="${STAGING_LINK}"
      ;;
    production)
      service="${PRODUCTION_SERVICE}"
      link_path="${CURRENT_LINK}"
      ;;
    *)
      log "ERROR: unknown release environment: ${environment}" >&2
      return 1
      ;;
  esac

  local expected_root
  expected_root="$(release_path "${expected_commit}")"
  [[ "$(readlink -f -- "${link_path}")" == "${expected_root}" ]] || {
    log "ERROR: ${environment} release link does not select ${expected_commit}." >&2
    return 1
  }
  [[ "$(systemctl is-active "${service}")" == "active" ]] || {
    log "ERROR: ${service} is not active." >&2
    return 1
  }
  [[ "$(systemctl show "${service}" -p MainPID --value)" =~ ^[1-9][0-9]*$ ]] || {
    log "ERROR: ${service} has no running main process." >&2
    return 1
  }

  local working_directory
  working_directory="$(systemctl show "${service}" -p WorkingDirectory --value)"
  [[ "${working_directory}" == "${link_path}/backend" ]] || {
    log "ERROR: ${service} does not use the expected release working directory." >&2
    return 1
  }
  log "${environment} service is active on the expected release ${expected_commit}."
}

assert_release_service() {
  local service="$1"
  local link_path="$2"
  local environment_file="$3"
  local expected_port="$4"
  local expected_static_root="$5"
  local expected_import_staging_root="$6"
  local unit_contents
  unit_contents="$(sudo systemctl cat "${service}")" || die "cannot read installed unit ${service}"
  [[ "${unit_contents}" == *"WorkingDirectory=${link_path}/backend"* ]] ||
    die "${service} is not configured to use ${link_path}/backend"
  [[ "${unit_contents}" == *"ExecStart=/usr/bin/node ${link_path}/backend/server.js"* ]] ||
    die "${service} is not configured to run ${link_path}/backend/server.js"
  [[ "${unit_contents}" == *"Environment=PORT=${expected_port}"* ]] ||
    die "${service} does not declare the expected port ${expected_port}"
  [[ "${unit_contents}" == *"Environment=STATIC_ROOT=${expected_static_root}"* ]] ||
    die "${service} does not use ${expected_static_root} as its static root"
  [[ "${unit_contents}" == *"Environment=IMPORT_STAGING_ROOT=${expected_import_staging_root}"* ]] ||
    die "${service} does not use ${expected_import_staging_root} as its importer staging root"
  [[ "${unit_contents}" == *"EnvironmentFile=${environment_file}"* ]] ||
    die "${service} does not use ${environment_file}"

  local expected_database_path expected_user expected_group
  case "${link_path}" in
    "${CURRENT_LINK}")
      expected_database_path="${PRODUCTION_DATABASE_PATH}"
      expected_user=echo-archives
      expected_group=echo-archives
      ;;
    "${STAGING_LINK}")
      expected_database_path="${STAGING_DATABASE_PATH}"
      expected_user="${STAGING_RUNTIME_USER}"
      expected_group="${STAGING_RUNTIME_USER}"
      ;;
    *)
      die "${service} uses an unapproved release pointer: ${link_path}"
      ;;
  esac
  [[ "${unit_contents}" == *"User=${expected_user}"* ]] ||
    die "${service} must run as ${expected_user}"
  [[ "${unit_contents}" == *"Group=${expected_group}"* ]] ||
    die "${service} must use the ${expected_group} group"
  [[ "${unit_contents}" == *"Environment=DB_PATH=${expected_database_path}"* ]] ||
    die "${service} must use the isolated database ${expected_database_path}"

  local actual_working_directory actual_exec_start actual_user actual_group
  actual_working_directory="$(sudo systemctl show "${service}" -p WorkingDirectory --value)" ||
    die "cannot inspect the effective working directory for ${service}"
  actual_exec_start="$(sudo systemctl show "${service}" -p ExecStart --value)" ||
    die "cannot inspect the effective command for ${service}"
  actual_user="$(sudo systemctl show "${service}" -p User --value)" ||
    die "cannot inspect the effective user for ${service}"
  actual_group="$(sudo systemctl show "${service}" -p Group --value)" ||
    die "cannot inspect the effective group for ${service}"
  [[ "${actual_working_directory}" == "${link_path}/backend" ]] ||
    die "${service} effective WorkingDirectory is not ${link_path}/backend"
  [[ "${actual_exec_start}" == *"/usr/bin/node ${link_path}/backend/server.js"* ]] ||
    die "${service} effective ExecStart is not ${link_path}/backend/server.js"
  [[ "${actual_user}" == "${expected_user}" ]] ||
    die "${service} effective user is not ${expected_user}"
  [[ "${actual_group}" == "${expected_group}" ]] ||
    die "${service} effective group is not ${expected_group}"
}

assert_production_backup_service() {
  local unit_contents
  unit_contents="$(sudo systemctl cat "${PRODUCTION_BACKUP_SERVICE}")" ||
    die "cannot read installed production backup unit ${PRODUCTION_BACKUP_SERVICE}"
  [[ "${unit_contents}" == *"User=echo-archives"* ]] ||
    die "${PRODUCTION_BACKUP_SERVICE} must run as echo-archives"
  [[ "${unit_contents}" == *"--source ${PRODUCTION_DATABASE_PATH}"* ]] ||
    die "${PRODUCTION_BACKUP_SERVICE} must back up ${PRODUCTION_DATABASE_PATH} explicitly"
  [[ "${unit_contents}" == *"Environment=BACKUP_DIR=${PRODUCTION_BACKUP_DIR}"* ]] ||
    die "${PRODUCTION_BACKUP_SERVICE} must write to ${PRODUCTION_BACKUP_DIR}"
  [[ "${unit_contents}" == *"${CURRENT_LINK}/tools/backup-database.js"* ]] ||
    die "${PRODUCTION_BACKUP_SERVICE} must resolve backup tooling from current"
}

backup_production_database() {
  assert_production_backup_service
  log "Creating a verified production database backup before promotion."
  sudo systemctl start --wait "${PRODUCTION_BACKUP_SERVICE}" ||
    die "production database backup failed; promotion was not attempted"
}

record_staging_test() {
  local release_id="$1"
  local commit="$2"
  local temporary_file="${STATE_DIR}/staging-tested.json.tmp.$$"
  run_release_node - "${temporary_file}" "${release_id}" "${commit}" "${STAGING_URL}" <<'NODE'
const fs = require("node:fs");
const [filePath, releaseId, commit, url] = process.argv.slice(2);
fs.writeFileSync(
  filePath,
  `${JSON.stringify({ releaseId, commit, testedAt: new Date().toISOString(), url })}\n`,
  { mode: 0o600 },
);
NODE
  chmod 0600 "${temporary_file}"
  mv -f -- "${temporary_file}" "${STATE_DIR}/staging-tested.json"
}

tested_staging_commit() {
  [[ -f "${STATE_DIR}/staging-tested.json" && ! -L "${STATE_DIR}/staging-tested.json" ]] || return 1
  run_release_node - "${STATE_DIR}/staging-tested.json" <<'NODE'
const fs = require("node:fs");
const metadata = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
if (typeof metadata.commit !== "string" || !/^[0-9a-f]{40}$/.test(metadata.commit)) process.exit(1);
process.stdout.write(metadata.commit);
NODE
}

preflight_legacy_commit() {
  local marker="${STATE_DIR}/preflight-latest.json"
  [[ -f "${marker}" && ! -L "${marker}" ]] || return 1
  run_release_node - "${marker}" <<'NODE'
const fs = require("node:fs");
const metadata = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
if (typeof metadata.legacyCommit !== "string" || !/^[0-9a-f]{40}$/.test(metadata.legacyCommit)) process.exit(1);
  process.stdout.write(metadata.legacyCommit);
NODE
}

preflight_legacy_worktree_status() {
  local marker="${STATE_DIR}/preflight-latest.json"
  [[ -f "${marker}" && ! -L "${marker}" ]] || return 1
  run_release_node - "${marker}" <<'NODE'
const fs = require("node:fs");
const metadata = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
if (!Number.isInteger(metadata.legacyWorktreeStatus) || metadata.legacyWorktreeStatus < 0) process.exit(1);
process.stdout.write(String(metadata.legacyWorktreeStatus));
NODE
}

record_production_history() {
  local event="$1"
  local from_release="$2"
  local to_release="$3"
  printf '%s\t%s\t%s\t%s\n' "$(date --iso-8601=seconds)" "${event}" "${from_release}" "${to_release}" >>"${STATE_DIR}/production-history.log"
  chmod 0600 "${STATE_DIR}/production-history.log"
}

require_recent_preflight() {
  local maximum_age_hours="${MAX_PREFLIGHT_AGE_HOURS:-24}"
  [[ "${maximum_age_hours}" =~ ^[1-9][0-9]*$ ]] || die "MAX_PREFLIGHT_AGE_HOURS must be a positive integer"
  local marker="${STATE_DIR}/preflight-latest.json"
  [[ -f "${marker}" && ! -L "${marker}" ]] || die "run ./deploy/echo preflight before production promotion"
  local modified_at now age_seconds
  modified_at="$(stat -c '%Y' "${marker}")"
  now="$(date +%s)"
  age_seconds=$((now - modified_at))
  (( age_seconds >= 0 && age_seconds <= maximum_age_hours * 3600 )) ||
    die "the latest production preflight is older than ${maximum_age_hours} hours; run ./deploy/echo preflight again"
}

previous_production_release() {
  local current_release="$1"
  [[ -f "${STATE_DIR}/production-history.log" ]] || return 1
  tac "${STATE_DIR}/production-history.log" | while IFS=$'\t' read -r _timestamp event from_release to_release; do
    # A successful rollback records the bad release in from_release. Once the
    # target is current, do not immediately offer that known-bad release as
    # the next default rollback target.
    if [[ "${event}" == "rollback" && "${to_release}" == "${current_release}" ]]; then
      continue
    fi
    if [[ "${event}" == "promote" || "${event}" == "rollback" ]] &&
      [[ "${from_release}" =~ ^[0-9a-f]{40}$ && "${from_release}" != "${current_release}" ]] &&
      [[ -d "$(release_path "${from_release}")" ]]; then
      printf '%s\n' "${from_release}"
      break
    fi
  done
}

remove_release_dir() {
  local release_id="$1"
  local path
  path="$(release_path "${release_id}")"
  [[ -d "${path}" && ! -L "${path}" ]] || die "refusing to remove a missing or symlinked release: ${release_id}"
  rm -rf -- "${path}"
}
