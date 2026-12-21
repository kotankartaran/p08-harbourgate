"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */

import { useEffect, useMemo, useState } from "react";
import {
  IconNetwork,
  IconWorld,
  IconShieldLock,
  IconRoute,
  IconDatabase,
  IconShieldCheck,
  IconKey,
  IconPlugConnected,
  IconServer,
  IconInfoCircle,
} from "@tabler/icons-react";
import { ResourceCards, type ResourceItem } from "@/components/site/resource-cards";
import { Card } from "@/components/site/section";
import { api } from "@/lib/api";
import { DESIGN_RESOURCES } from "@/lib/project";

type J = Record<string, any>;
type Snapshot = {
  generated_at?: string;
  region?: string;
  vpcs?: J[];
  subnets?: J[];
  route_tables?: J[];
  internet_gateways?: J[];
  endpoints?: J[];
  security_groups?: J[];
  instances?: J[];
  roles?: { name: string; policies: { name: string; type: string; document: unknown }[] }[];
};

const DESIGN_ICONS = {
  network: IconNetwork,
  world: IconWorld,
  "shield-lock": IconShieldLock,
  route: IconRoute,
  database: IconDatabase,
  "shield-check": IconShieldCheck,
  key: IconKey,
  plug: IconPlugConnected,
} as const;

const nameOf = (o: J, fallback = "") => (o?.Tags as J[] | undefined)?.find((t) => t.Key === "Name")?.Value ?? fallback;

function ports(p: J) {
  if (p.IpProtocol === "-1") return "All";
  if (p.FromPort === undefined || p.FromPort === -1) return "All";
  return p.FromPort === p.ToPort ? String(p.FromPort) : `${p.FromPort}–${p.ToPort}`;
}

function sources(p: J, sgNames: Map<string, string>) {
  const out: string[] = [];
  for (const r of (p.IpRanges ?? []) as J[]) out.push(r.CidrIp);
  for (const r of (p.Ipv6Ranges ?? []) as J[]) out.push(r.CidrIpv6);
  for (const r of (p.UserIdGroupPairs ?? []) as J[]) out.push(sgNames.get(r.GroupId) ?? r.GroupId);
  for (const r of (p.PrefixListIds ?? []) as J[]) out.push(`${r.PrefixListId} (prefix list)`);
  return out.join(", ") || "–";
}

function buildItems(s: Snapshot): ResourceItem[] {
  const items: ResourceItem[] = [];
  for (const v of s.vpcs ?? [])
    items.push({
      key: v.VpcId,
      icon: IconNetwork,
      tone: "emerald",
      title: nameOf(v, v.VpcId),
      subtitle: "VPC",
      details: [
        { label: "VPC ID", value: v.VpcId },
        { label: "CIDR", value: v.CidrBlock },
        { label: "State", value: v.State },
        { label: "Default VPC", value: String(v.IsDefault) },
      ],
    });
  for (const sn of s.subnets ?? [])
    items.push({
      key: sn.SubnetId,
      icon: sn.MapPublicIpOnLaunch ? IconWorld : IconShieldLock,
      tone: sn.MapPublicIpOnLaunch ? "sky" : "violet",
      title: nameOf(sn, sn.SubnetId),
      subtitle: `Subnet · ${sn.MapPublicIpOnLaunch ? "public" : "private"}`,
      details: [
        { label: "Subnet ID", value: sn.SubnetId },
        { label: "CIDR", value: sn.CidrBlock },
        { label: "Zone", value: sn.AvailabilityZone },
        { label: "Auto public IP", value: sn.MapPublicIpOnLaunch ? "On" : "Off" },
      ],
    });
  for (const rt of s.route_tables ?? [])
    items.push({
      key: rt.RouteTableId,
      icon: IconRoute,
      tone: "amber",
      title: nameOf(rt, rt.RouteTableId),
      subtitle: "Route table",
      details: [
        { label: "Route table ID", value: rt.RouteTableId },
        {
          label: "Subnets",
          value: ((rt.Associations ?? []) as J[]).map((a) => a.SubnetId ?? (a.Main ? "main" : "")).filter(Boolean).join(", ") || "–",
        },
        ...((rt.Routes ?? []) as J[]).map((r, i) => ({
          label: `Route ${i + 1}`,
          value: `${r.DestinationCidrBlock ?? r.DestinationPrefixListId ?? "?"} → ${r.GatewayId ?? r.NatGatewayId ?? r.VpcEndpointId ?? r.InstanceId ?? "?"}`,
        })),
      ],
    });
  for (const g of s.internet_gateways ?? [])
    items.push({
      key: g.InternetGatewayId,
      icon: IconWorld,
      tone: "sky",
      title: nameOf(g, g.InternetGatewayId),
      subtitle: "Internet Gateway",
      details: [
        { label: "ID", value: g.InternetGatewayId },
        { label: "Attached to", value: ((g.Attachments ?? []) as J[]).map((a) => `${a.VpcId} (${a.State})`).join(", ") || "–" },
      ],
    });
  for (const e of s.endpoints ?? [])
    items.push({
      key: e.VpcEndpointId,
      icon: e.VpcEndpointType === "Gateway" ? IconDatabase : IconPlugConnected,
      tone: e.VpcEndpointType === "Gateway" ? "teal" : "indigo",
      title: nameOf(e, e.VpcEndpointId),
      subtitle: `${e.VpcEndpointType ?? "Endpoint"} endpoint`,
      details: [
        { label: "Endpoint ID", value: e.VpcEndpointId },
        { label: "Service", value: e.ServiceName ?? "–" },
        { label: "State", value: e.State ?? "–" },
        { label: "Route tables", value: ((e.RouteTableIds ?? []) as string[]).join(", ") || "–" },
      ],
    });
  for (const ins of s.instances ?? [])
    items.push({
      key: ins.InstanceId,
      icon: IconServer,
      tone: "fuchsia",
      title: nameOf(ins, ins.InstanceId),
      subtitle: `EC2 · ${ins.InstanceType}`,
      details: [
        { label: "Instance ID", value: ins.InstanceId },
        { label: "Private IP", value: ins.PrivateIpAddress ?? "–" },
        { label: "Public IP", value: ins.PublicIpAddress ?? "none" },
        { label: "Subnet", value: ins.SubnetId ?? "–" },
        { label: "IMDSv2", value: ins.MetadataOptions?.HttpTokens === "required" ? "Required" : String(ins.MetadataOptions?.HttpTokens ?? "–") },
        { label: "Instance profile", value: ins.IamInstanceProfile?.Arn?.split("/").pop() ?? "none" },
      ],
    });
  for (const sg of s.security_groups ?? [])
    items.push({
      key: sg.GroupId,
      icon: IconShieldCheck,
      tone: "rose",
      title: sg.GroupName,
      subtitle: `Security group · ${(sg.IpPermissions ?? []).length} in / ${(sg.IpPermissionsEgress ?? []).length} out`,
      details: [
        { label: "Group ID", value: sg.GroupId },
        { label: "Description", value: sg.Description ?? "–" },
      ],
    });
  return items;
}

export function ConfigViewer() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Snapshot>("/config", { timeoutMs: 15000 })
      .then(setSnap)
      .catch((e: Error) => setError(e.message));
  }, []);

  const sgNames = useMemo(() => new Map((snap?.security_groups ?? []).map((g) => [g.GroupId as string, g.GroupName as string])), [snap]);

  const items: ResourceItem[] = snap
    ? buildItems(snap)
    : DESIGN_RESOURCES.map((d) => ({ ...d, icon: DESIGN_ICONS[d.icon], tone: "amber" as const }));

  return (
    <div className="flex flex-col gap-8">
      <Card className={snap ? "border-accent" : "border-amber-300 dark:border-amber-500/30"}>
        <div className="flex items-start gap-3 text-sm">
          <IconInfoCircle size={20} className={snap ? "text-accent" : "text-amber-600 dark:text-amber-400"} />
          {snap ? (
            <p>
              <span className="font-semibold">Live AWS export.</span> Generated{" "}
              {snap.generated_at ? new Date(snap.generated_at).toLocaleString() : "(time unknown)"} in {snap.region ?? "–"}, read
              from S3 by the private app tier through the gateway endpoint.
            </p>
          ) : (
            <p>
              <span className="font-semibold">Showing design values.</span> The live AWS export is not available
              {error ? ` (${error})` : ""}. Run <code className="font-mono">infra/scripts/export-snapshot.sh</code> in CloudShell to
              publish it.
            </p>
          )}
        </div>
      </Card>

      <div>
        <h3 className="mb-3 text-lg font-semibold">Resources</h3>
        <ResourceCards items={items} />
      </div>

      {snap?.security_groups && snap.security_groups.length > 0 && (
        <div>
          <h3 className="mb-3 text-lg font-semibold">Security group rules (from AWS)</h3>
          <div className="overflow-x-auto rounded-2xl border border-neutral-200 dark:border-white/10">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-neutral-50 text-neutral-600 dark:bg-white/5 dark:text-neutral-400">
                <tr>
                  <th className="px-4 py-3 font-medium">Group</th>
                  <th className="px-4 py-3 font-medium">Direction</th>
                  <th className="px-4 py-3 font-medium">Protocol</th>
                  <th className="px-4 py-3 font-medium">Port</th>
                  <th className="px-4 py-3 font-medium">Source / destination</th>
                </tr>
              </thead>
              <tbody>
                {snap.security_groups.flatMap((sg) =>
                  [
                    ...((sg.IpPermissions ?? []) as J[]).map((p) => ({ dir: "Inbound", p })),
                    ...((sg.IpPermissionsEgress ?? []) as J[]).map((p) => ({ dir: "Outbound", p })),
                  ].map(({ dir, p }, i) => (
                    <tr key={`${sg.GroupId}-${dir}-${i}`} className="border-t border-neutral-200 dark:border-white/10">
                      <td className="px-4 py-2.5 font-mono">{sg.GroupName}</td>
                      <td className="px-4 py-2.5">{dir}</td>
                      <td className="px-4 py-2.5 font-mono">{p.IpProtocol === "-1" ? "All" : String(p.IpProtocol).toUpperCase()}</td>
                      <td className="px-4 py-2.5 font-mono">{ports(p)}</td>
                      <td className="px-4 py-2.5 font-mono text-xs">{sources(p, sgNames)}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {snap?.roles && snap.roles.length > 0 && (
        <div>
          <h3 className="mb-3 text-lg font-semibold">IAM policies (from AWS)</h3>
          <div className="flex flex-col gap-4">
            {snap.roles.flatMap((role) =>
              role.policies.length === 0
                ? [
                    <Card key={role.name}>
                      <p className="font-mono text-sm font-semibold">{role.name}</p>
                      <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">No permission policies attached.</p>
                    </Card>,
                  ]
                : role.policies.map((p) => (
                    <Card key={`${role.name}-${p.name}`}>
                      <div className="mb-2 flex flex-wrap items-center gap-2">
                        <p className="font-mono text-sm font-semibold">{role.name}</p>
                        <span className="text-neutral-400">/</span>
                        <p className="font-mono text-sm">{p.name}</p>
                        <span className="text-xs text-neutral-500">{p.type}</span>
                      </div>
                      <pre className="overflow-x-auto rounded-lg bg-neutral-900 p-3 text-xs text-emerald-200 dark:bg-black">
                        {JSON.stringify(p.document, null, 2)}
                      </pre>
                    </Card>
                  )),
            )}
          </div>
        </div>
      )}
    </div>
  );
}
