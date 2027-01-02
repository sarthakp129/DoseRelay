variable "certificate_arn" {
  description = "Existing ACM certificate matching an authorized demo hostname"
  type        = string
}
variable "session_secret_arn" { type = string }
variable "staff_password_secret_arn" { type = string }
variable "admin_password_secret_arn" { type = string }
variable "operator_password_secret_arn" { type = string }
variable "demo_password_secret_arn" {
  description = "Existing Secrets Manager ARN for the synthetic demo password"
  type        = string
}
variable "image_digest" {
  description = "Existing SHA256 digest in the immutable project repository"
  type        = string
  validation {
    condition     = can(regex("^sha256:[0-9a-f]{64}$", var.image_digest))
    error_message = "An immutable SHA256 image digest is required."
  }
}

resource "aws_lb" "edge" {
  name                       = "doserelay-demo"
  subnets                    = aws_subnet.public[*].id
  security_groups            = [aws_security_group.group["edge"].id]
  drop_invalid_header_fields = true
  depends_on                 = [aws_route_table_association.public]
}
resource "aws_lb_target_group" "api" {
  vpc_id               = aws_vpc.demo.id
  target_type          = "ip"
  protocol             = "HTTP"
  port                 = 8090
  deregistration_delay = 30
  health_check {
    path              = "/api/v1/ops/health/readiness"
    healthy_threshold = 2
    interval          = 15
  }
}
resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.edge.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.certificate_arn
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.api.arn
  }
}
variable "runtime_secret_arns" {
  type        = object({ api = string, worker = string })
  description = "Existing separate Secrets Manager ARNs for long random PostgreSQL passwords"
  validation {
    condition     = var.runtime_secret_arns.api != var.runtime_secret_arns.worker
    error_message = "Use different runtime secrets."
  }
}
variable "enable_services" {
  type        = bool
  default     = false
  description = "Only enable after the one-shot migration task exits successfully."
}
locals {
  tasks = toset(["api", "worker", "migrate"])
  secrets = {
    api    = [{ name = "DB_PASSWORD", valueFrom = var.runtime_secret_arns.api }, { name = "SESSION_SECRET", valueFrom = var.session_secret_arn }]
    worker = [{ name = "DB_PASSWORD", valueFrom = var.runtime_secret_arns.worker }]
    migrate = [
      { name = "DB_PASSWORD", valueFrom = "${local.db_secret}:password::" },
      { name = "API_DB_PASSWORD", valueFrom = var.runtime_secret_arns.api },
      { name = "WORKER_DB_PASSWORD", valueFrom = var.runtime_secret_arns.worker },
      { name = "STAFF_PASSWORD", valueFrom = var.staff_password_secret_arn },
      { name = "ADMIN_PASSWORD", valueFrom = var.admin_password_secret_arn },
      { name = "OPERATOR_PASSWORD", valueFrom = var.operator_password_secret_arn },
      { name = "DEMO_PASSWORD", valueFrom = var.demo_password_secret_arn }
    ]
  }
  profiles  = toset(["api", "worker"])
  db_secret = aws_db_instance.demo.master_user_secret[0].secret_arn
}
resource "aws_iam_role" "role" {
  for_each    = setunion(local.tasks, toset([for k in local.tasks : "exec-${k}"]))
  name_prefix = "doserelay-${each.key}-"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole" }]
  })
}
resource "aws_iam_role_policy_attachment" "execution" {
  for_each   = local.tasks
  role       = aws_iam_role.role["exec-${each.key}"].name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}
resource "aws_iam_role_policy" "secrets" {
  for_each = local.tasks
  role     = aws_iam_role.role["exec-${each.key}"].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["secretsmanager:GetSecretValue"], Resource = [for entry in local.secrets[each.key] : trimsuffix(entry.valueFrom, ":password::")] }]
  })
}
resource "aws_iam_role_policy" "queue" {
  role = aws_iam_role.role["worker"].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = ["sqs:SendMessage", "sqs:ReceiveMessage", "sqs:DeleteMessage"], Resource = aws_sqs_queue.notifications.arn }]
  })
}
resource "aws_cloudwatch_log_group" "app" {
  name              = "/ecs/doserelay-demo"
  retention_in_days = 7
}
resource "aws_ecs_cluster" "demo" {
  name = "doserelay-demo"
}
resource "aws_ecs_task_definition" "app" {
  for_each                 = local.tasks
  family                   = "doserelay-${each.key}"
  cpu                      = 512
  memory                   = 1024
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  execution_role_arn       = aws_iam_role.role["exec-${each.key}"].arn
  task_role_arn            = aws_iam_role.role[each.key].arn
  container_definitions = jsonencode([{
    name         = each.key
    image        = "${aws_ecr_repository.app.repository_url}@${var.image_digest}"
    essential    = true
    user         = "1000:1000"
    command      = ["node", "dist/${each.key == "api" ? "server" : each.key}.js"]
    portMappings = each.key == "api" ? [{ containerPort = 8090 }] : []
    environment = [
      { name = "APP_ROLE", value = each.key },
      { name = "SERVER_ADDRESS", value = "0.0.0.0" },
      { name = "SECURE_COOKIES", value = "true" },
      { name = "PGHOST", value = aws_db_instance.demo.address },
      { name = "PGPORT", value = tostring(aws_db_instance.demo.port) },
      { name = "RDS_CA", value = "/app/rds.pem" },
      { name = "QUEUE_URL", value = aws_sqs_queue.notifications.url }
    ]
    secrets = local.secrets[each.key]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.app.name
        awslogs-region        = var.region
        awslogs-stream-prefix = each.key
      }
    }
  }])
}
resource "aws_ecs_service" "app" {
  for_each                          = var.enable_services ? local.profiles : toset([])
  cluster                           = aws_ecs_cluster.demo.id
  name                              = each.key
  desired_count                     = 1
  launch_type                       = "FARGATE"
  task_definition                   = aws_ecs_task_definition.app[each.key].arn
  health_check_grace_period_seconds = each.key == "api" ? 120 : null
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  network_configuration {
    assign_public_ip = true
    subnets          = aws_subnet.public[*].id
    security_groups  = [aws_security_group.group[each.key].id]
  }
  dynamic "load_balancer" {
    for_each = each.key == "api" ? [1] : []
    content {
      target_group_arn = aws_lb_target_group.api.arn
      container_name   = "api"
      container_port   = 8090
    }
  }
  lifecycle { ignore_changes = [desired_count] }
  depends_on = [aws_lb_listener.https, aws_iam_role_policy.secrets, aws_iam_role_policy.queue, aws_iam_role_policy_attachment.execution]
}
resource "aws_appautoscaling_target" "api" {
  count              = var.enable_services ? 1 : 0
  max_capacity       = 2
  min_capacity       = 1
  resource_id        = "service/${aws_ecs_cluster.demo.name}/${aws_ecs_service.app["api"].name}"
  scalable_dimension = "ecs:service:DesiredCount"
  service_namespace  = "ecs"
}
resource "aws_appautoscaling_policy" "cpu" {
  count              = var.enable_services ? 1 : 0
  name               = "doserelay-api"
  policy_type        = "TargetTrackingScaling"
  resource_id        = aws_appautoscaling_target.api[0].resource_id
  scalable_dimension = aws_appautoscaling_target.api[0].scalable_dimension
  service_namespace  = "ecs"
  target_tracking_scaling_policy_configuration {
    target_value = 65
    predefined_metric_specification { predefined_metric_type = "ECSServiceAverageCPUUtilization" }
  }
}
output "load_balancer" { value = aws_lb.edge.dns_name }

output "migration_task" {
  value = {
    task_definition = aws_ecs_task_definition.app["migrate"].arn
    cluster         = aws_ecs_cluster.demo.name
    subnets         = aws_subnet.public[*].id
    security_group  = aws_security_group.group["worker"].id
  }
}
