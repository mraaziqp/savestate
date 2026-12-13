#!/usr/bin/env bash
# Builds SaveState's own browser (WebAssembly) cores for the in-browser player,
# the web side of build-core.ps1 (Android) and build-core-windows.sh. Each core
# is compiled from the source EmulatorJS builds it from (their build repo's
# cores.json: repository, makefile, licence), with Emscripten, and linked to
# EmulatorJS's RetroArch frontend, giving the same <core>-wasm.data package the
# player's loader expects. The host serves these ahead of cdn.emulatorjs.org
# (the /emulatorjs-data/cores/ route in server.ts).
#
# Runs in MSYS2's MINGW64 shell, with emsdk installed at $W/emsdk:
#   C:\msys64\usr\bin\env.exe MSYSTEM=MINGW64 CHERE_INVOKING=1 /usr/bin/bash -l engine/cores/build-core-web.sh --staging fceumm snes9x
#
# Output (releases/cores/web, or releases/cores-staging/web with --staging):
#   <core>-wasm.data          WebGL 2 build
#   <core>-legacy-wasm.data   WebGL 1 build (older phones and browsers)
#   reports/<core>.json       build time; the loader caches a core per buildStart
#   cores.json                sha256, size, source repository and commit
set -u
W=/g/Projects/savestate-cores-web
E=$W/emsdk
export EMSDK=$E EM_CONFIG=$E/.emscripten
export EMSDK_NODE=$E/node/24.19.0_64bit/node.exe EMSDK_PYTHON=$E/python/3.13.3_64bit/python.exe
export EMSCRIPTEN=$E/upstream/emscripten
# emmake hands make Windows paths (G:\...\emcc.bat) that MSYS2's sh can't run:
# make is called directly with Emscripten's tools by name instead.
export PATH="$E/upstream/emscripten:$E/node/24.19.0_64bit:$E/python/3.13.3_64bit:$PATH:/c/Program Files/7-Zip:/c/Program Files/nodejs"
EMAR_RSP="$(cd "$(dirname "$0")" && pwd)/emar-rsp.sh"
export CC=emcc CXX=em++ LD=emcc AR=emar RANLIB=emranlib
# AR through a response file: FBNeo archives more objects than a Windows command line holds.
TOOLS="CC=emcc CXX=em++ LD=emcc AR=$EMAR_RSP RANLIB=emranlib"

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$REPO/releases/cores/web"
if [ "${1:-}" = "--staging" ]; then OUT="$REPO/releases/cores-staging/web"; shift; fi
SRC=$W/compile
RA=$SRC/RetroArch            # github.com/EmulatorJS/RetroArch
PKG=$SRC/EmulatorJS/data/cores   # where RetroArch/emulatorjs/build-emulatorjs.sh writes
LOGS=$W/logs
JOBS=$(( $(nproc) > 2 ? $(nproc) - 2 : 1 ))   # leave the PC room for the server and games
mkdir -p "$OUT/reports" "$LOGS" "$PKG"
[ -d "$RA" ] || git clone --depth 1 https://github.com/EmulatorJS/RetroArch.git "$RA" || exit 1
[ -f "$W/build/cores.json" ] || git clone --depth 1 https://github.com/EmulatorJS/build.git "$W/build" || exit 1

# The loader shipped with the player is EmulatorJS 4.2.3; it refuses a core
# whose build.json asks for a newer one. The exports it calls are all present.
BUILD_JSON='{"minimumEJSVersion":"4.2.2","version":"2.0.3"}'

field() { node -e '
  const [file, name, key] = process.argv.slice(1);
  const e = JSON.parse(require("fs").readFileSync(file, "utf8")).find((c) => c.name === name);
  if (!e) process.exit(3);
  const m = e.makeoptions || {};
  const v = { repo: e.repo, branch: e.branch || "", buildpath: m.buildpath || "./", makescript: m.makescript || "Makefile",
    args: (m.arguments || []).join(" "), license: e.license || "", json: JSON.stringify(e) }[key];
  process.stdout.write(String(v ?? ""));' "$W/build/cores.json" "$1" "$2"; }

fail=0
for core in "$@"; do
  log="$LOGS/$core.log"; : > "$log"
  repo=$(field "$core" repo) || { echo "$core: not in EmulatorJS's cores.json"; fail=1; continue; }
  dir="$SRC/$core"
  if [ ! -d "$dir/.git" ]; then
    # A broken optional submodule (mupen64plus: paraLLEl RSP's gnulib) does not stop the build.
    { git clone --depth 1 "$repo" "$dir" >>"$log" 2>&1 && { git -C "$dir" submodule update --init --recursive >>"$log" 2>&1 || true; }; } \
      || { echo "$core: clone failed ($log)"; fail=1; continue; }
  fi
  commit=$(git -C "$dir" rev-parse HEAD)
  bp=$(field "$core" buildpath); mk=$(field "$core" makescript); args=$(field "$core" args)
  start=$(date -u +%Y-%m-%dT%H:%M:%S+00:00)
  ok=1
  for variant in normal legacy; do
    extra=""; flag=""; suffix=""
    if [ $variant = legacy ]; then extra="EMULATORJS_LEGACY=1"; flag="--legacy"; suffix="-legacy"; fi
    echo "== $core ($variant)"
    ( cd "$dir/$bp" && rm -f *.bc && make -f "$mk" platform=emscripten $TOOLS clean >/dev/null 2>&1
      make -j$JOBS -f "$mk" $TOOLS platform=emscripten INITIAL_HEAP=268435456 AUTO_MEMORY_GROWTH=1 $extra $args ) >>"$log" 2>&1
    bc=$(ls "$dir/$bp"/*.bc 2>/dev/null | head -1)
    [ -n "$bc" ] || { echo "$core: $variant core did not build ($log)"; ok=0; break; }
    rm -f "$RA/emulatorjs/"*.bc "$PKG/"*-wasm.data
    mv "$bc" "$RA/emulatorjs/"
    ( cd "$RA/emulatorjs" && bash ./build-emulatorjs.sh --clean $flag ) >>"$log" 2>&1
    rm -f "$RA/emulatorjs/"*.bc
    data=$(ls "$PKG/"*-wasm.data 2>/dev/null | head -1)
    [ -n "$data" ] || { echo "$core: $variant frontend link failed ($log)"; ok=0; break; }
    # The package also carries the core's description, licence and build info, as EmulatorJS's do.
    tmp=$(mktemp -d)
    field "$core" json > "$tmp/core.json"
    lic=$(field "$core" license)
    if [ -n "$lic" ] && [ -f "$dir/$lic" ]; then cp "$dir/$lic" "$tmp/license.txt"; else echo "See $repo" > "$tmp/license.txt"; fi
    echo "$BUILD_JSON" > "$tmp/build.json"
    ( cd "$tmp" && 7z a -t7z "$(cygpath -w "$data")" core.json license.txt build.json ) >>"$log" 2>&1
    rm -rf "$tmp"
    mv -f "$data" "$OUT/$core$suffix-wasm.data"
  done
  [ $ok = 1 ] || { fail=1; continue; }
  end=$(date -u +%Y-%m-%dT%H:%M:%S+00:00)
  printf '{ "core": "%s", "buildStart": "%s", "buildEnd": "%s", "options": {} }\n' "$core" "$start" "$end" > "$OUT/reports/$core.json"
  node -e '
    const fs = require("fs"), crypto = require("crypto"), path = require("path");
    const [out, core, repo, commit] = process.argv.slice(1);
    const idx = path.join(out, "cores.json");
    const all = fs.existsSync(idx) ? JSON.parse(fs.readFileSync(idx, "utf8")) : {};
    const files = {};
    for (const f of [core + "-wasm.data", core + "-legacy-wasm.data"]) {
      const b = fs.readFileSync(path.join(out, f));
      files[f] = { sha256: crypto.createHash("sha256").update(b).digest("hex"), size: b.length };
    }
    all[core] = { files, repo, commit, built: new Date().toISOString() };
    fs.writeFileSync(idx, JSON.stringify(all, null, 2) + "\n");' "$OUT" "$core" "$repo" "$commit"
  echo "$core: ok ($(du -h "$OUT/$core-wasm.data" | cut -f1), commit ${commit:0:7})"
done
exit $fail
