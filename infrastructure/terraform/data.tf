resource "aws_db_subnet_group" "private" {
  subnet_ids = aws_subnet.database[*].id
}
resource "aws_db_instance" "demo" {
  identifier                  = "doserelay-demo"
  engine                      = "postgres"
  engine_version              = "17"
  instance_class              = "db.t4g.micro"
  allocated_storage           = 20
  storage_type                = "gp3"
  storage_encrypted           = true
  username                    = "doserelay"
  db_name                     = "doserelay"
  manage_master_user_password = true
  db_subnet_group_name        = aws_db_subnet_group.private.name
  vpc_security_group_ids      = [aws_security_group.group["database"].id]
  publicly_accessible         = false
  multi_az                    = false
  backup_retention_period     = 1
  skip_final_snapshot         = true
}
resource "aws_sqs_queue" "dead" {
  name                      = "doserelay-demo-dead"
  sqs_managed_sse_enabled   = true
  message_retention_seconds = 1209600
}
resource "aws_sqs_queue" "notifications" {
  name                       = "doserelay-demo"
  sqs_managed_sse_enabled    = true
  visibility_timeout_seconds = 120
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dead.arn
    maxReceiveCount     = 5
  })
}
resource "aws_cloudwatch_metric_alarm" "dead" {
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
  alarm_name          = "doserelay-dead-letters"
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  evaluation_periods  = 1
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = aws_sqs_queue.dead.name }
  statistic           = "Maximum"
  period              = 60
  treat_missing_data  = "notBreaching"
}
resource "aws_ecr_repository" "app" {
  name                 = "doserelay-demo"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration { scan_on_push = true }
}
output "repository" { value = aws_ecr_repository.app.repository_url }
