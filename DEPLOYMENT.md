# Deployment boundary

The local Compose demo is the supported runtime. Terraform was initialized with
its backend disabled, formatted and validated locally. The AWS design is unproven.
GitHub branch verification is separate from deployment. No AWS plan, apply,
ECR push, live SQS request or deployment was run.

```mermaid
flowchart TB
 Client[Authorized IPv4 client] -->|HTTPS and existing ACM certificate| ALB
 subgraph Public subnets in two zones
 ALB --> API[ECS API desired 1 max 2]
 Worker[ECS worker desired 1]
 end
 API --> DB[(Private single AZ RDS PostgreSQL)]
 Worker --> DB
 Worker --> SQS --> DLQ
 API --> CW[CloudWatch]
 Worker --> CW
 CW --> SNS[Alert topic]
 Budget[Monthly account budget] --> SNS
 SM[Secrets Manager] --> ECS[Task execution role]
 ECR --> ECS
```

Fargate removes host patching and cluster management for a solo project. Public
task IPs provide outbound HTTPS without NAT gateway charges. Security groups
admit only the ALB to API port 8090, no incoming connections to the worker, and
only the tasks to database port 5432. The API bundles React under the same origin.
Two public and two private subnets do not make one RDS instance highly available.
The worker alone can send, receive and delete messages on the project queue.
Database and role-group credentials are injected at startup. Restart tasks when
secrets rotate. Existing demo hashes require a separate authorized reset.

## Cost and approval gate

No purchases or chargeable actions without explicit approval. Rough planning
allowances in USD for one hour in Mumbai, **not live price quotes**. Confirm in
the AWS Pricing Calculator using current regional rates, billing minimums and
taxes before approval. Assume two 0.5-vCPU/1-GiB tasks, one public ALB, four
public IPv4 addresses, a db.t4g.micro, 20 GiB gp3 and light traffic.

| Component | Illustrative hourly allowance |
|---|---:|
| Two Fargate tasks | $0.05–0.09 |
| ALB and light capacity usage | $0.03–0.06 |
| IPv4 addresses | $0.02–0.03 |
| RDS and storage | $0.03–0.06 |

Base estimate $0.13–0.24/hour before logs, alarms, secrets, ECR, transfers,
backups, SQS, tax, scale-out and existing DNS. Four hours gives $0.52–0.96
base. This is not a spending cap. Allow a conservative separate budget, configure
AWS Budgets notifications and a teardown timer before starting. No free tier assumed.

## Before any approved demo

1. Review infrastructure/terraform. Use Terraform 1.14.3. Run only the offline
   checks below for development. Configure encrypted private remote state with
   versioning, locking and restricted IAM before any apply. The independent
   state configuration is optional and must be reviewed separately. Never commit plans, credentials, tfvars or state.
2. The one-shot migration task alone receives the RDS bootstrap credential.
   Provide runtime_secret_arns for two existing distinct random passwords of at
   least 24 characters. Test role provisioning and rotation on isolated RDS. API
   and worker execution roles have separate Secrets Manager permissions.
3. Supply an existing ACM certificate, matching DNS, authorized client /32 and
   four distinct Secrets Manager ARNs for resident, staff, admin and operator synthetic
   passwords (16–64 printable ASCII characters excluding spaces). Use demo_password_secret_arn,
   staff_password_secret_arn, admin_password_secret_arn and operator_password_secret_arn.
   Provide session_secret_arn for a separate random signing secret of at least 32 characters. Keep secret values out of Terraform variables. Review service availability, quotas
   and the provider plan. Only with separate permission bootstrap the ECR
   repository before the first immutable image. The stack expects an existing
   image digest. A reviewed repository-only bootstrap can use a separate state
   and import, or a narrowly targeted initial ECR operation followed by full review.
4. Configure a protected GitHub demo environment with approval, restrict releases
   to main, and set DEMO_RELEASE_ROLE. Trust only the GitHub OIDC audience
   sts.amazonaws.com and the exact repository's environment:demo subject.
   The release role needs scoped ECR push and describe, ECS describe/register/
   update, target-health read and PassRole restricted to the project task roles.
   These account-level prerequisites are external to this demo Terraform.
5. Verify the hosted build can download the official RDS CA bundle. This computer
   received HTTP 403 from truststore.pki.rds.amazonaws.com. Do not disable TLS
   verification. The Node AWS target bundles the frontend and RDS CA. This path needs a live lab.
6. After explicit approval, use the publish-only workflow operation for the first
   approved image. Provide its digest to Terraform, review the complete plan and
   obtain separate permission before provisioning. Leave enable_services false
   until the migration task succeeds. With approval, run the migration_task output
   on Fargate using the listed public subnets, worker security group and public IP.
   Verify exit code 0 and logs before planning enable_services=true. An initial
   disabled-services apply still incurs ALB and RDS charges. For later schema
   changes, publish and run the backward-compatible migration before changing
   service revisions. The shell rollout updates only API and worker. Subsequent approved deploy
   operations publish a new commit and update both ECS services. Tags are immutable.
   Reconcile the digest in Terraform before the next infrastructure change.
   Do not rerun an already published SHA as a fresh push.

```bash
cd infrastructure/terraform
terraform fmt -check
terraform init -backend=false -lockfile=readonly
terraform validate
(cd state && terraform fmt -check && terraform init -backend=false -lockfile=readonly && terraform validate)
```

```mermaid
flowchart LR
 GitHub --> Tests[Build and test] --> Terraform[Validate] --> Image[Image and Trivy]
 Image --> Gate[Manual demo approval]
 Gate --> OIDC --> ECR
 ECR --> Deploy[ECS rollout]
 Deploy --> Checks[Stability and ALB target health]
 Checks -->|failure| Previous[Restore previous revisions]
```

tests/deployment/rollback.sh exercises the shell logic with a local CLI fixture.
scripts/rollout.sh checks both active revisions and the target group. The ECS
circuit breaker also requests rollback. Test this under supervision before
relying on it. A cancelled runner or failed rollback needs manual inspection.
Save previous task definitions and digests. Prefer additive database changes,
deploy compatible readers first, backfill, and remove old columns only after the
rollback window closes. Rolling back an image does not reverse SQL migrations.

## Teardown checklist

After approval for destruction, verify the AWS account, region and Terraform
workspace. Preserve desired evidence. Review a destroy plan carefully. The demo
skips a final snapshot. The immutable ECR repository must be emptied explicitly
after confirming the images are disposable. Verify there are no remaining ECS
tasks, scale targets, ALB, ENIs, public IPs, database instances, snapshots,
retained backups, queues, log groups, alarms, images or project secrets.
Review externally created DNS, state storage, budget subscriptions and role
bindings separately. Do not delete shared resources. Recheck billing after usage
records settle.

## What has been verified

- [x] Terraform 1.14.3 formatting, backend-disabled init with the provider lock and static validation of both configurations.
- [x] Local PostgreSQL roles and synthetic migration, API/worker operation, browser checks and application image scans on the revisions in PROGRESS.
- [x] Release script branches exercised with a shell fixture.

## What has not been verified

- [ ] Remote state creation, locking, recovery or access policy on AWS.
- [ ] AWS plan or apply, RDS TLS handshake, live SQS redelivery or DLQ routing.
- [ ] OIDC, ECR push, ECS rollout, alarm delivery, live rollback, actual costs and complete teardown.

## State and alerts for an approved lab

The independent bootstrap root is infrastructure/terraform/state. Give its
bucket_name a globally unique value and retain bootstrap state separately in
encrypted storage. It enables versioning, encryption, TLS and public access
blocking. Use least-privilege access to the state prefix and its lock object.
The optional legacy_lock_table supports a staged migration from DynamoDB
locking. New Terraform 1.14 environments use native S3 lockfiles. DynamoDB
locking is deprecated. Keep the legacy table disabled unless migrating.

Before a separately authorized cloud run, review backend.tf.example, copy it
to an ignored backend.local.tf with the actual bucket and region, and use
terraform init -migrate-state after securing a backup. Confirm the remote
state version and locking using an isolated lab before making changes.
Keep terraform.tfvars local. The example contains placeholders only.

The default monthly account budget is USD 5 and sends an alert above 80%
of actual spend. The entire account counts. Notifications can be delayed
and cannot halt spending. Confirm a working budget outside this stack before
creating resources. Subscribe an approved address to alerts_topic_arn in
SNS and confirm via email. The configuration sends no subscriptions itself.
Check the queue alarm, ALB target 5xx counts and p95 response time. The
worker logs a successful sweep marker no more than once per 30 seconds when
enabled on ECS. A CloudWatch Logs filter counts markers. Three consecutive
minutes without markers should alert. Check ECS task and log delivery
before diagnosing a worker stall. This only detects total loss of markers.

Services, ALB target alarms and the worker alarm are gated by enable_services.
Disabling them does not stop billing for networking, RDS, log storage, queues,
the custom metric, alarm resources or the optional state infrastructure.
Include SNS subscriptions, budgets, log metric filters and state lock objects
in the post-demo inventory. Retain encrypted state and its version history
until teardown is verified. The bootstrap resources have deletion protection
and their own lifecycle. Review residual storage and any legacy table costs
separately. Never delete state or its history automatically.

## Optional local Helm lab

The chart runs a bundled React and Express image plus a separate worker.
It assumes a pre-migrated, isolated PostgreSQL 17 service named postgres in
the same namespace. Use only a dedicated local Kind context. Keep migrations
outside rolling updates so live containers never receive the owner password.
Use the same generated credentials for provisioning and the runtime Secret.

~~~bash
# Check this targets your disposable local cluster before continuing
kubectl config current-context
helm lint infrastructure/helm/doserelay --strict
helm template dose infrastructure/helm/doserelay --namespace dose \
  --set ingress.enabled=true,autoscale=true
# Build frontend/dist as described in README first
docker build -f server/Dockerfile --target bundled -t doserelay:lab .
kind load docker-image doserelay:lab --name doserelay
kubectl create namespace dose
# Once the isolated database is ready, pass only runtime keys
grep -E '^(SESSION_SECRET|API_DB_PASSWORD|WORKER_DB_PASSWORD)=' .env |
  kubectl -n dose create secret generic doserelay-lab --from-env-file=/dev/stdin
helm upgrade --install dose infrastructure/helm/doserelay -n dose --wait
kubectl -n dose port-forward service/dose 3002:80
~~~

Use a second terminal for `kubectl -n dose scale deployment/dose-api --replicas=3`
and `kubectl -n dose rollout status deployment/dose-api`. Verify each replica
becomes ready before testing a single-pod restart. Enable autoscale only with
Metrics Server present. Ingress is optional and requires a configured nginx
controller. For subsequent releases load unique tags into Kind, set image
on upgrade and use `helm history dose -n dose` to choose a compatible revision
for `helm rollback dose REVISION -n dose --wait`. Uninstall only this release
after the experiment. Its database and Secret are managed separately.

Helm 3.19 strict lint and rendering passed locally. No Kubernetes cluster
was started. Scaling, ingress, HPA and rollback remain unverified.
