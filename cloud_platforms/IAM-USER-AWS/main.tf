provider "aws" {
  region = "us-west-2"
}

# 1. Create IAM User
resource "aws_iam_user" "admin_user" {
  name = "jivrajbalgude"
}

# 2. Attach full AdministratorAccess policy
resource "aws_iam_user_policy_attachment" "admin_access" {
  user       = aws_iam_user.admin_user.name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}

# 3. Programmatic access (CLI)
resource "aws_iam_access_key" "admin_key" {
  user = aws_iam_user.admin_user.name
}

# 4. Console login profile (temporary password)
resource "aws_iam_user_login_profile" "console" {
  user                    = aws_iam_user.admin_user.name
  password_length         = 12        # auto-generated password
  password_reset_required = true      # forces user to reset on first login
}

# 5. Outputs
output "iam_user" {
  value = aws_iam_user.admin_user.name
}

output "access_key" {
  value     = aws_iam_access_key.admin_key.id
  sensitive = true
}

output "secret_key" {
  value     = aws_iam_access_key.admin_key.secret
  sensitive = true
}

output "console_password" {
  value     = aws_iam_user_login_profile.console.password
  sensitive = true
}
