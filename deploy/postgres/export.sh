#!/bin/sh
# A clean copy of the database, to put online: without sign-in sessions, phone notification
# subscriptions (tied to the old address), the QR code address written on this computer (the site's own is used
# instead) and the visitors' private demo copies. The database itself
# is only read. Runs inside the postgres container of compose.yml: scripts/db.sh export > copie.dump
set -eu
export PGUSER="$POSTGRES_USER" PGDATABASE=postgres
TMP=sika_export
psql -qc "DROP DATABASE IF EXISTS $TMP" >&2
psql -qc "CREATE DATABASE $TMP TEMPLATE template0" >&2
trap 'psql -qc "DROP DATABASE IF EXISTS $TMP" >&2; rm -f /tmp/full.dump' EXIT
pg_dump -Fc --no-owner --no-privileges -n public -f /tmp/full.dump "$POSTGRES_DB"
pg_restore --no-owner --exit-on-error -d "$TMP" --clean --if-exists /tmp/full.dump
psql -q -v ON_ERROR_STOP=1 -d "$TMP" >&2 <<'S'
DELETE FROM docs WHERE company_id IN (SELECT id FROM docs WHERE kind = 'company' AND data->>'demo' = 'true' AND data->>'sandbox' IS NOT NULL);
DELETE FROM docs WHERE kind = 'session' OR collection = 'push_subs';
UPDATE docs SET data = (data::jsonb - 'publicUrl')::json WHERE kind = 'company' AND data->>'publicUrl' <> '';
S
psql -At -d "$TMP" >&2 <<'S'
SELECT '  ' || (c.data->>'name') || ' : ' || (SELECT count(*) FROM docs d WHERE d.company_id = c.id) || ' éléments'
  FROM docs c WHERE c.kind = 'company' AND coalesce(c.data->>'demo', '') <> 'true' ORDER BY c.seq;
SELECT 'ATTENTION : ' || count(*) || ' comptes de test (adresses en .test) sont dans cette copie. Changez leurs mots de passe avant d''ouvrir le site au public.'
  FROM docs WHERE kind = 'user' AND data->>'email' LIKE '%.test' AND coalesce(data->>'active', '') <> 'false' HAVING count(*) > 0;
S
pg_dump -Fc --no-owner --no-privileges "$TMP"
