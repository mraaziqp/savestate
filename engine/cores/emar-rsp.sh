#!/usr/bin/env bash
# emar through a response file: big cores (FBNeo) archive thousands of objects,
# more than a Windows command line holds once emar hands them to python.exe.
op=$1; out=$2; shift 2
rsp="$(mktemp -p . emar-XXXXXX.rsp)"
printf '%s\n' "$@" > "$rsp"
emar "$op" "$out" "@$rsp"; rc=$?
rm -f "$rsp"
exit $rc
