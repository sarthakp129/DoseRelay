#!/usr/bin/env bash
# Requires an approved demo release and already-provisioned ECS services.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${OPERATION:-} == deploy && $1 =~ @sha256:[0-9a-f]{64}$ ]]
cluster=doserelay-demo
declare -A before after
for name in api worker; do
  before[$name]=$(aws ecs describe-services --cluster "$cluster" --services "$name" --query 'services[0].taskDefinition' --output text)
  aws ecs describe-task-definition --task-definition "${before[$name]}" --query taskDefinition |
    jq --arg image "$1" --arg name "$name" '
      del(.taskDefinitionArn,.revision,.status,.requiresAttributes,.compatibilities,.registeredAt,.registeredBy,.deregisteredAt)
      | (.containerDefinitions[]|select(.name==$name).image)=$image' >"$name.json"
  after[$name]=$(aws ecs register-task-definition --cli-input-json "file://$name.json" --query taskDefinition.taskDefinitionArn --output text)
done
switch_service() {
  aws ecs update-service --cluster "$cluster" --service "$1" --task-definition "$2" --query service.taskDefinition
}
wait_for_services() {
  aws ecs wait services-stable --cluster "$cluster" --services api worker
}
rollback() {
  trap - ERR
  for name in api worker; do
    switch_service "$name" "${before[$name]}" || echo "Manual recovery needed for $name" >&2
  done
  wait_for_services
  exit 1
}
trap rollback ERR
for name in api worker; do switch_service "$name" "${after[$name]}"; done
wait_for_services
for name in api worker; do
  current=$(aws ecs describe-services --cluster "$cluster" --services "$name" --query 'services[0].taskDefinition' --output text)
  [[ "$current" == "${after[$name]}" ]]
done
# ALB health check exercises the real database-backed readiness endpoint.
group=$(aws ecs describe-services --cluster "$cluster" --services api --query 'services[0].loadBalancers[0].targetGroupArn' --output text)
healthy=$(aws elbv2 describe-target-health --target-group-arn "$group" --query 'length(TargetHealthDescriptions[?TargetHealth.State==`healthy`])' --output text)
(( healthy > 0 ))
