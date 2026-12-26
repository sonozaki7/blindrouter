#!/bin/bash
# Runs inside the container: the show, and next to it the test juror when Kleros is the second look.
cd "$(dirname "$0")/.."
[ -z "$COURT" ] || node kleros-juror.mjs &
exec node server.js
