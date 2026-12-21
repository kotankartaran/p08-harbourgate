#!/usr/bin/env bash
# Project 08 - export the live AWS configuration for the website's Configuration page.
#
# Run in AWS CloudShell (it already has the AWS CLI and jq):
#   bash export-snapshot.sh <bucket-name> [region]
#
# It reads the p08-* network, security groups, instances and IAM role policies,
# replaces the AWS account ID with "ACCOUNT_ID", and uploads the result to
#   s3://<bucket>/app/network-snapshot.json
# where the private app tier reads it through the S3 gateway endpoint.
# Re-run it after any change so the website stays accurate.
set -euo pipefail

BUCKET="${1:?usage: export-snapshot.sh <bucket-name> [region]}"
REGION="${2:-ap-southeast-2}"
export AWS_DEFAULT_REGION="$REGION"
export AWS_PAGER=""
OUT="$(mktemp -d)/network-snapshot.json"

command -v jq >/dev/null || { echo "jq is required (it is pre-installed in CloudShell)"; exit 1; }

VPC_ID="$(aws ec2 describe-vpcs --filters Name=tag:Name,Values=p08-vpc --query 'Vpcs[0].VpcId' --output text)"
if [ -z "$VPC_ID" ] || [ "$VPC_ID" = "None" ]; then
  echo "No VPC tagged Name=p08-vpc found in $REGION"; exit 1
fi
echo "VPC: $VPC_ID"
VF="Name=vpc-id,Values=$VPC_ID"

vpcs="$(aws ec2 describe-vpcs --vpc-ids "$VPC_ID" --query Vpcs --output json)"
subnets="$(aws ec2 describe-subnets --filters "$VF" --query Subnets --output json)"
route_tables="$(aws ec2 describe-route-tables --filters "$VF" --query RouteTables --output json)"
igws="$(aws ec2 describe-internet-gateways --filters "Name=attachment.vpc-id,Values=$VPC_ID" --query InternetGateways --output json)"
endpoints="$(aws ec2 describe-vpc-endpoints --filters "$VF" --query VpcEndpoints --output json)"
eice="$(aws ec2 describe-instance-connect-endpoints --filters "$VF" --query InstanceConnectEndpoints --output json 2>/dev/null || echo '[]')"
sgs="$(aws ec2 describe-security-groups --filters "$VF" "Name=group-name,Values=p08-*" --query SecurityGroups --output json)"
instances="$(aws ec2 describe-instances --filters "$VF" "Name=instance-state-name,Values=pending,running,stopping,stopped" \
  --query 'Reservations[].Instances[].{InstanceId:InstanceId,InstanceType:InstanceType,PrivateIpAddress:PrivateIpAddress,PublicIpAddress:PublicIpAddress,SubnetId:SubnetId,MetadataOptions:MetadataOptions,IamInstanceProfile:IamInstanceProfile,Tags:Tags}' \
  --output json)"

# Instance Connect Endpoints use their own ID field; reshape them to look like other endpoints.
eice_as_endpoints="$(echo "$eice" | jq '[.[] | {VpcEndpointId: .InstanceConnectEndpointId, VpcEndpointType: "InstanceConnect", ServiceName: "ec2-instance-connect", State: .State, RouteTableIds: [], Tags: .Tags}]')"
all_endpoints="$(jq -n --argjson a "$endpoints" --argjson b "$eice_as_endpoints" '$a + $b')"

# IAM role policies (inline and managed)
roles="[]"
for ROLE in p08-app-role p08-web-role; do
  if ! aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
    echo "Role $ROLE not found or not readable, skipping"
    continue
  fi
  policies="[]"
  for P in $(aws iam list-role-policies --role-name "$ROLE" --query 'PolicyNames' --output text); do
    doc="$(aws iam get-role-policy --role-name "$ROLE" --policy-name "$P" --query PolicyDocument --output json)"
    policies="$(echo "$policies" | jq --arg n "$P" --argjson d "$doc" '. + [{name: $n, type: "inline", document: $d}]')"
  done
  for ARN in $(aws iam list-attached-role-policies --role-name "$ROLE" --query 'AttachedPolicies[].PolicyArn' --output text); do
    ver="$(aws iam get-policy --policy-arn "$ARN" --query Policy.DefaultVersionId --output text)"
    doc="$(aws iam get-policy-version --policy-arn "$ARN" --version-id "$ver" --query PolicyVersion.Document --output json)"
    policies="$(echo "$policies" | jq --arg n "${ARN##*/}" --argjson d "$doc" '. + [{name: $n, type: "managed", document: $d}]')"
  done
  roles="$(echo "$roles" | jq --arg r "$ROLE" --argjson p "$policies" '. + [{name: $r, policies: $p}]')"
done

jq -n \
  --arg generated_at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --arg region "$REGION" \
  --argjson vpcs "$vpcs" \
  --argjson subnets "$subnets" \
  --argjson route_tables "$route_tables" \
  --argjson internet_gateways "$igws" \
  --argjson endpoints "$all_endpoints" \
  --argjson security_groups "$sgs" \
  --argjson instances "$instances" \
  --argjson roles "$roles" \
  '{generated_at: $generated_at, region: $region, vpcs: $vpcs, subnets: $subnets, route_tables: $route_tables,
    internet_gateways: $internet_gateways, endpoints: $endpoints, security_groups: $security_groups,
    instances: $instances, roles: $roles}' > "$OUT"

# Do not publish the account ID on a public website.
ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
sed -i "s/${ACCOUNT}/ACCOUNT_ID/g" "$OUT"

aws s3 cp "$OUT" "s3://${BUCKET}/app/network-snapshot.json" --content-type application/json
echo "Uploaded snapshot ($(wc -c < "$OUT") bytes) to s3://${BUCKET}/app/network-snapshot.json"
echo "The website picks it up within 5 minutes (the app tier caches it)."
