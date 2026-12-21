#!/usr/bin/env bash
# Exercise the shell controller without an account, credentials, or a network request.
set -euo pipefail
cd "$(dirname "$0")/../.."
export FIXTURE
FIXTURE=$(mktemp -d)
cat > "$FIXTURE/aws" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
case "$1 $2" in
  "ecs describe-services")
    if [[ "$*" == *loadBalancers* ]]; then echo group; else cat "$FIXTURE/$6"; fi ;;
  "ecs describe-task-definition")
    printf '{"taskDefinitionArn":"old","containerDefinitions":[{"name":"%s","image":"old"}]}' "${4%-old}" ;;
  "ecs register-task-definition")
    file=${4#file://}
    jq -e '.containerDefinitions[0].image | contains("@sha256:")' "$file" >/dev/null
    echo "${file%.json}-new" ;;
  "ecs update-service")
    echo "$8" >"$FIXTURE/$6" ;;
  "ecs wait") exit 0 ;;
  "elbv2 describe-target-health") echo "$HEALTHY" ;;
  *) exit 2 ;;
esac
MOCK
chmod +x "$FIXTURE/aws"
export PATH="$FIXTURE:$PATH" OPERATION=deploy GITHUB_ACTIONS=true
[[ $(command -v aws) == "$FIXTURE/aws" ]]
script=$PWD/scripts/rollout.sh
cd "$FIXTURE"
for HEALTHY in 1 0; do
  export HEALTHY
  for service in api worker; do echo "$service-old" >"$service"; done
  code=0
  "$script" "fixture@sha256:$(printf '%064d' 1)" || code=$?
  if (( HEALTHY )); then
    [[ $code == 0 && $(cat api) == api-new && $(cat worker) == worker-new ]]
  else
    [[ $code == 1 && $(cat api) == api-old && $(cat worker) == worker-old ]]
  fi
done
echo 'Local rollout and unhealthy-target rollback fixture passed'
