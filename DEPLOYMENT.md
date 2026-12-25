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
 SM[Secrets Manager] --> ECS[Task execution role]
 ECR --> ECS
```

Fargate removes host patching and cluster management for a solo project. Public
task IPs provide outbound HTTPS without NAT gateway charges. Security groups
admit only the ALB to API port 8090, no incoming connections to the worker, and
only the tasks to database port 5432. The API bundles React under the same origin.
Two public and two private subnets do not make one RDS instance highly available.
The worker alone can send, receive and delete messages on the project queue.
The database secret and demo password are injected at startup. Restart tasks when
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
   versioning, locking and restricted IAM before any apply. The repository does
   not provision a state bucket. Never commit plans, credentials, tfvars or state.
2. The one-shot migration task alone receives the RDS bootstrap credential.
   Provide runtime_secret_arns for two existing distinct random passwords of at
   least 24 characters. Test role provisioning and rotation on isolated RDS. API
   and worker execution roles have separate Secrets Manager permissions.
3. Supply an existing ACM certificate, matching DNS, authorized client /32 and
   three distinct Secrets Manager ARNs for resident, staff and operator synthetic
   passwords (16–64 printable ASCII characters excluding spaces). Use demo_password_secret_arn,
   staff_password_secret_arn and operator_password_secret_arn.
   Keep secrets out of Terraform variables. Review service availability, quotas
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
   verification. The local bundled image was tested without an RDS connection.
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
rollback window closes. Rolling back a JAR does not reverse Flyway.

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
