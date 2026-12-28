#!/usr/bin/env bash
# Linux x86-64, glibc taskset. Pin the measured services even on rootless Docker.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -z $(git status --porcelain) ]] || { echo "Use a clean checkout"; exit 1; }
out=$(mktemp -d)
echo "Results: $out"
git rev-parse HEAD >"$out/revision"
cat /sys/fs/cgroup/cpu.max >"$out/quota"
export PIN_DIR=$out/bin
mkdir "$PIN_DIR"
chmod 755 "$PIN_DIR"
cp -L /lib64/ld-linux-x86-64.so.2 /lib/x86_64-linux-gnu/libc.so.6 /usr/bin/taskset "$PIN_DIR/"
chmod 755 "$PIN_DIR"/*
for cores in 0-2 4; do
 docker run --rm -v "$PIN_DIR:/pin:ro" --entrypoint /pin/ld-linux-x86-64.so.2 grafana/k6:1.5.0 \
   --library-path /pin /pin/taskset -c "$cores" grep Cpus_allowed_list /proc/self/status | grep -F "$cores"
done
cat > "$out/affinity.yml" <<YAML
services:
  db:
    volumes: ["$PIN_DIR:/pin:ro"]
    entrypoint: [/pin/ld-linux-x86-64.so.2, --library-path, /pin, /pin/taskset, -c, "0-2", docker-entrypoint.sh, postgres]
  api: &node
    volumes: ["$PIN_DIR:/pin:ro"]
    entrypoint: [/pin/ld-linux-x86-64.so.2, --library-path, /pin, /pin/taskset, -c, "0-2", /usr/local/bin/node]
    command: ["dist/server.js"]
  worker:
    <<: *node
    command: ["dist/worker.js"]
YAML
export COMPOSE_FILE="$PWD/docker-compose.yml:$out/affinity.yml"
rc=0
for i in 1 2 3 4 5; do
 for mode in 0 1; do
   file="$out/$i-$mode.log"
   echo "Run $i steps=$mode"
   if WRITE_STEPS=$mode scripts/race.sh 500 >"$file" 2>&1; then
      echo PASS >>"$file"
   else
      rc=1
      echo FAIL >>"$file"
      grep -q 'allocation_ms' "$file" || exit 1
   fi
 done
done
exit "$rc"
