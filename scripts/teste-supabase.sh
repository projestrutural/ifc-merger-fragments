#!/usr/bin/env bash
# Testa as regras do banco (supabase/migrations) em um Postgres comum e descartável. Precisa do PostgreSQL 15+ instalado.
# Uso: PGHOST=… PGPORT=… PGUSER=postgres bash scripts/teste-supabase.sh
set -euo pipefail
cd "$(dirname "$0")/../supabase"; b="merger_teste_$$"; export PGOPTIONS='-c client_min_messages=notice'
psql -d postgres -qc "create database $b"; trap 'psql -d postgres -qc "drop database $b"' EXIT
PGOPTIONS='' psql -d "$b" -q -v ON_ERROR_STOP=1 -f testes/imitacao.sql $(printf -- '-f %s ' migrations/*.sql)
psql -d "$b" -qtA -v ON_ERROR_STOP=1 -f testes/base.sql 2>&1 | grep -E 'ok  |ERROR|FALHOU' | sed 's/.*NOTICE:  //'
