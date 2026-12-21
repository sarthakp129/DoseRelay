terraform {
  required_version = ">= 1.10, < 2.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}
provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = "DoseRelay", Environment = "demo" }
  }
}
variable "region" {
  type    = string
  default = "ap-south-1"
}
