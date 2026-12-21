variable "demo_cidr" {
  description = "Single authorized IPv4 address with /32 suffix"
  type        = string
  validation {
    condition     = can(cidrnetmask(var.demo_cidr)) && endswith(var.demo_cidr, "/32")
    error_message = "Restrict the demo to a single IPv4 address."
  }
}
data "aws_availability_zones" "available" {
  state = "available"
}
resource "aws_vpc" "demo" {
  cidr_block           = "10.42.0.0/16"
  enable_dns_hostnames = true
}
resource "aws_internet_gateway" "demo" {
  vpc_id = aws_vpc.demo.id
}
resource "aws_subnet" "public" {
  count             = 2
  vpc_id            = aws_vpc.demo.id
  availability_zone = data.aws_availability_zones.available.names[count.index]
  cidr_block        = cidrsubnet(aws_vpc.demo.cidr_block, 8, count.index)
}
resource "aws_subnet" "database" {
  count             = 2
  vpc_id            = aws_vpc.demo.id
  availability_zone = data.aws_availability_zones.available.names[count.index]
  cidr_block        = cidrsubnet(aws_vpc.demo.cidr_block, 8, count.index + 10)
}
resource "aws_route_table" "internet" {
  vpc_id = aws_vpc.demo.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.demo.id
  }
}
resource "aws_route_table_association" "public" {
  count          = 2
  route_table_id = aws_route_table.internet.id
  subnet_id      = aws_subnet.public[count.index].id
}
resource "aws_security_group" "group" {
  for_each    = toset(["edge", "api", "worker", "database"])
  name_prefix = "doserelay-${each.key}-"
  vpc_id      = aws_vpc.demo.id
}
resource "aws_vpc_security_group_ingress_rule" "https" {
  security_group_id = aws_security_group.group["edge"].id
  cidr_ipv4         = var.demo_cidr
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}
locals {
  paths = {
    api       = { src = "edge", dst = "api", port = 8090 }
    db_api    = { src = "api", dst = "database", port = 5432 }
    db_worker = { src = "worker", dst = "database", port = 5432 }
  }
}
resource "aws_vpc_security_group_ingress_rule" "internal" {
  for_each                     = local.paths
  security_group_id            = aws_security_group.group[each.value.dst].id
  referenced_security_group_id = aws_security_group.group[each.value.src].id
  ip_protocol                  = "tcp"
  from_port                    = each.value.port
  to_port                      = each.value.port
}
resource "aws_vpc_security_group_egress_rule" "internal" {
  for_each                     = local.paths
  security_group_id            = aws_security_group.group[each.value.src].id
  referenced_security_group_id = aws_security_group.group[each.value.dst].id
  ip_protocol                  = "tcp"
  from_port                    = each.value.port
  to_port                      = each.value.port
}
resource "aws_vpc_security_group_egress_rule" "services" {
  for_each          = toset(["api", "worker"])
  security_group_id = aws_security_group.group[each.key].id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_ipv4         = "0.0.0.0/0"
}
