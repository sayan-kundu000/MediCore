#!/usr/bin/env bash
set -euo pipefail
ARCHIVE="${1:?Usage: restore_and_verify.sh <backup.sql.gz>}"
sha256sum -c "${ARCHIVE}.sha256"
TMP_DB="${TEST_DATABASE_URL:?Set TEST_DATABASE_URL to an isolated restore verification database}"
gunzip -c "$ARCHIVE" | psql "$TMP_DB" -v ON_ERROR_STOP=1
psql "$TMP_DB" -c "SELECT COUNT(*) AS patients FROM patients; SELECT COUNT(*) AS audit_logs FROM audit_logs;"
echo "PostgreSQL backup checksum and restore verification succeeded."
