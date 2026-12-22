#!/bin/bash
# Fresh database, Supabase stand-in, schema twice (must be re-runnable), then the tests.
set -e
P="psql -h /tmp -p 5544 -U postgres -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "drop database if exists lx_test" -c "create database lx_test"
$P -d lx_test -f "$(dirname "$0")/supabase_shim.sql"
$P -d lx_test -f "$(dirname "$0")/../schema.sql"
$P -d lx_test -f "$(dirname "$0")/../schema.sql"
echo "schema applied twice ✓"
$P -d lx_test -f "$(dirname "$0")/test.sql"
