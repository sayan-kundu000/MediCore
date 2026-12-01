#!/usr/bin/env bash
set -euo pipefail
BACKUP_DIR="${1:-./backups}"
mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%d_%H%M%S)"
OUT="$BACKUP_DIR/medicore_pg_${STAMP}.sql.gz"
pg_dump "${DATABASE_URL}" | gzip > "$OUT"
sha256sum "$OUT" > "${OUT}.sha256"
echo "PostgreSQL backup written to $OUT"
