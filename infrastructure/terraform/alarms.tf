variable "budget_usd" {
  type    = number
  default = 5
  validation {
    condition     = var.budget_usd > 0
    error_message = "Choose a positive monthly alert threshold."
  }
}

data "aws_caller_identity" "current" {}
resource "aws_sns_topic" "alerts" {
  name = "doserelay-demo-alerts"
}
resource "aws_sns_topic_policy" "publish" {
  arn = aws_sns_topic.alerts.arn
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "AllowAccountAdministration"
        Effect    = "Allow"
        Principal = { AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:root" }
        Action    = "sns:*"
        Resource  = aws_sns_topic.alerts.arn
      },
      {
        Sid       = "AllowAlarmsAndBudgets"
        Effect    = "Allow"
        Principal = { Service = ["cloudwatch.amazonaws.com", "budgets.amazonaws.com"] }
        Action    = "sns:Publish"
        Resource  = aws_sns_topic.alerts.arn
        Condition = { StringEquals = { "aws:SourceAccount" = data.aws_caller_identity.current.account_id } }
      }
    ]
  })
}
resource "aws_budgets_budget" "account" {
  name         = "doserelay-account-safety"
  budget_type  = "COST"
  limit_amount = tostring(var.budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"
  depends_on   = [aws_sns_topic_policy.publish]
  notification {
    comparison_operator       = "GREATER_THAN"
    threshold                 = 80
    threshold_type            = "PERCENTAGE"
    notification_type         = "ACTUAL"
    subscriber_sns_topic_arns = [aws_sns_topic.alerts.arn]
  }
}
resource "aws_cloudwatch_metric_alarm" "target" {
  for_each    = var.enable_services ? toset(["HTTPCode_Target_5XX_Count", "TargetResponseTime"]) : toset([])
  alarm_name  = "doserelay-${each.key}"
  namespace   = "AWS/ApplicationELB"
  metric_name = each.key
  dimensions = {
    LoadBalancer = aws_lb.edge.arn_suffix
    TargetGroup  = aws_lb_target_group.api.arn_suffix
  }
  statistic           = each.key == "TargetResponseTime" ? null : "Sum"
  extended_statistic  = each.key == "TargetResponseTime" ? "p95" : null
  period              = 60
  evaluation_periods  = 2
  comparison_operator = "GreaterThanThreshold"
  threshold           = each.key == "TargetResponseTime" ? 1 : 0
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}

resource "aws_cloudwatch_log_metric_filter" "heartbeat" {
  name           = "successful-expiration-sweep"
  log_group_name = aws_cloudwatch_log_group.app.name
  pattern        = "{ $.message = \"DoseRelay sweep healthy\" }"
  metric_transformation {
    name      = "SuccessfulSweep"
    namespace = "DoseRelay/Demo"
    value     = "1"
  }
}
resource "aws_cloudwatch_metric_alarm" "worker" {
  count               = var.enable_services ? 1 : 0
  alarm_name          = "doserelay-worker-stalled"
  namespace           = "DoseRelay/Demo"
  metric_name         = "SuccessfulSweep"
  statistic           = "Sum"
  period              = 60
  evaluation_periods  = 3
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}
output "alerts_topic_arn" { value = aws_sns_topic.alerts.arn }
