/**
 * PROJECT CONTENT — the one file to edit.
 * Names, IDs, rules and text shown across the site live here.
 * Values marked "fill in" are placeholders until that AWS phase is done.
 */

export const PROJECT = {
  code: "Project 08",
  brand: "HarbourGate",
  title: "Zero-Egress Customs Network",
  subtitle: "Cloud Network Architecture & Security-Group Blueprint",
  industry: "Shipping port & customs",
  // Fictional port used for the story. The AWS network itself is real.
  port: "Port of Meridian",
  college: "Geethanjali College of Engineering and Technology · Cyber Security",
};

export const REGION = {
  code: "ap-southeast-2",
  name: "Sydney",
  zone: "ap-southeast-2a",
  lat: -33.8688,
  lng: 151.2093,
};

// Fill in your real names and roles.
export const TEAM = [
  { name: "Kakumanu Harshith Subrahmanayam", role: "Network lead", port: "Harbour engineer", owns: "VPC, subnets, route tables, Internet Gateway, both endpoints, architecture diagram" },
  { name: "Kotankar Taran", role: "Compute & SG lead", port: "Checkpoint commander", owns: "Security groups, both EC2 instances, Nginx and the app tier" },
  { name: "Ratan Sagar", role: "IAM lead", port: "Badge office chief", owns: "IAM roles, least-privilege policies, bucket policy, account safety" },
  { name: "Gutala Ashwitha", role: "Test lead", port: "Chief inspector", owns: "Validation tests, live checks, outside-in test results, cost analysis" },
  { name: "Ayyavaru Haripriya", role: "Docs & website lead", port: "Harbour records officer", owns: "Project report, slides, threat model write-up and this website" },
];

export const NAV = [
  { title: "Harbour", href: "/" },
  { title: "Control tower", href: "/console" },
  { title: "Watch floor", href: "/live" },
  { title: "India", href: "/india" },
  { title: "Manifest", href: "/config" },
  { title: "Inspection log", href: "/evidence" },
  { title: "Crew", href: "/team" },
] as const;

/* ------------------------------------------------------------------ */
/* Design values (shown when the live AWS snapshot is not available)    */
/* ------------------------------------------------------------------ */

export type DesignResource = {
  key: string;
  icon: "network" | "world" | "shield-lock" | "route" | "database" | "shield-check" | "key" | "plug";
  title: string;
  subtitle: string;
  details: { label: string; value: string }[];
  why: string;
};

export const DESIGN_RESOURCES: DesignResource[] = [
  {
    key: "vpc",
    icon: "network",
    title: "p08-vpc",
    subtitle: "Virtual Private Cloud",
    details: [
      { label: "VPC ID", value: "vpc-04286b68f7e1d5941" },
      { label: "CIDR", value: "10.0.0.0/16" },
      { label: "Region", value: `${REGION.name} (${REGION.code})` },
      { label: "DNS hostnames", value: "Enabled" },
    ],
    why: "Our own private network boundary. Nothing gets in or out unless a route and a rule allow it.",
  },
  {
    key: "public-subnet",
    icon: "world",
    title: "p08-public-1a",
    subtitle: "Public subnet · web tier",
    details: [
      { label: "Subnet ID", value: "subnet-09e8c732dbf3d99a9" },
      { label: "CIDR", value: "10.0.1.0/24" },
      { label: "Zone", value: REGION.zone },
      { label: "Auto public IP", value: "On" },
    ],
    why: "The only subnet with a route to the internet. It holds the Nginx web server and nothing else.",
  },
  {
    key: "private-subnet",
    icon: "shield-lock",
    title: "p08-private-1a",
    subtitle: "Private subnet · app tier",
    details: [
      { label: "Subnet ID", value: "subnet-06a20ce18aafd1dfc" },
      { label: "CIDR", value: "10.0.2.0/24" },
      { label: "Zone", value: REGION.zone },
      { label: "Auto public IP", value: "Off" },
    ],
    why: "No public IPs and no default route. The app server here is unreachable from the internet by design.",
  },
  {
    key: "routes",
    icon: "route",
    title: "Route tables",
    subtitle: "p08-rt-public · p08-rt-private",
    details: [
      { label: "Public", value: "local + 0.0.0.0/0 → p08-igw" },
      { label: "Public ID", value: "rtb-06048c176658af06c" },
      { label: "Private", value: "local + S3 prefix list → endpoint" },
      { label: "Default route", value: "None on private (zero-NAT)" },
    ],
    why: "Routes decide what can leave each subnet. The private table has no internet route at all.",
  },
  {
    key: "s3",
    icon: "database",
    title: "S3 gateway endpoint",
    subtitle: "Private path to S3 · no charge",
    details: [
      { label: "Service", value: `com.amazonaws.${REGION.code}.s3` },
      { label: "Type", value: "Gateway" },
      { label: "Attached to", value: "p08-rt-private" },
      { label: "Endpoint ID", value: "fill in (vpce-...)" },
    ],
    why: "Lets the private app server fetch its code from S3 without a NAT Gateway or internet access.",
  },
  {
    key: "sg",
    icon: "shield-check",
    title: "Security groups",
    subtitle: "p08-sg-web · p08-sg-app · p08-sg-eice",
    details: [
      { label: "Web inbound", value: "80 from anyone · 22 from EICE" },
      { label: "App inbound", value: "5000 from web SG · 22 from EICE" },
      { label: "App outbound", value: "443 to S3 prefix list only" },
      { label: "Default allow-all", value: "Removed" },
    ],
    why: "Stateful firewalls on each server. Rules reference other groups, not IP ranges, so they survive IP changes.",
  },
  {
    key: "iam",
    icon: "key",
    title: "IAM roles",
    subtitle: "p08-app-role · p08-web-role",
    details: [
      { label: "App role", value: "s3:GetObject on app/* only" },
      { label: "Web role", value: "No AWS permissions" },
      { label: "Access keys", value: "None on any server" },
      { label: "Metadata", value: "IMDSv2 required" },
    ],
    why: "Each server gets temporary credentials for exactly what it needs. A stolen role can't do damage.",
  },
  {
    key: "eice",
    icon: "plug",
    title: "Instance Connect Endpoint",
    subtitle: "Admin SSH without public port 22",
    details: [
      { label: "Subnet", value: "p08-private-1a" },
      { label: "Reaches", value: "Port 22 on both servers" },
      { label: "Auth", value: "IAM, logged in CloudTrail" },
      { label: "Cost", value: "No additional charge" },
    ],
    why: "Replaces a bastion host. Admins connect through AWS with IAM, so SSH is never open to the internet.",
  },
];

/* ------------------------------------------------------------------ */
/* Traffic rules (designed behaviour)                                   */
/* ------------------------------------------------------------------ */

export const RULES: { from: string; to: string; port: string; allowed: boolean; why: string }[] = [
  { from: "Internet", to: "Web server", port: "TCP 80", allowed: true, why: "p08-sg-web inbound 80 from 0.0.0.0/0" },
  { from: "Web server", to: "App server", port: "TCP 5000", allowed: true, why: "p08-sg-app inbound 5000 from p08-sg-web" },
  { from: "App server", to: "S3 (endpoint)", port: "TCP 443", allowed: true, why: "Outbound 443 to S3 prefix list + gateway endpoint" },
  { from: "Instance Connect Endpoint", to: "Both servers", port: "TCP 22", allowed: true, why: "Inbound 22 from p08-sg-eice only" },
  { from: "Internet", to: "Web server", port: "TCP 22", allowed: false, why: "No inbound rule for 22 from the internet" },
  { from: "Internet", to: "App server", port: "Any", allowed: false, why: "No public IP; private subnet" },
  { from: "App server", to: "Internet", port: "Any", allowed: false, why: "No 0.0.0.0/0 route, no NAT Gateway" },
  { from: "App role", to: "S3 write / EC2 / IAM", port: "IAM", allowed: false, why: "Role allows only s3:GetObject on app/*" },
];

/* ------------------------------------------------------------------ */
/* Threat model (STRIDE)                                                */
/* ------------------------------------------------------------------ */

export const THREATS: { stride: string; threat: string; control: string; proof: string }[] = [
  {
    stride: "Spoofing",
    threat: "Attacker brute-forces SSH to log in as an admin",
    control: "No public SSH; admins connect through the Instance Connect Endpoint with IAM",
    proof: "Laptop test: SSH to the web server times out",
  },
  {
    stride: "Tampering",
    threat: "Compromised app overwrites its own code or plants files in S3",
    control: "App role is read-only on app/*",
    proof: "Live check 8: S3 write denied",
  },
  {
    stride: "Repudiation",
    threat: "Admin actions on servers cannot be traced",
    control: "Every Instance Connect session is authenticated by IAM and logged in CloudTrail",
    proof: "CloudTrail event screenshot in the report",
  },
  {
    stride: "Information disclosure",
    threat: "Stolen instance credentials through a metadata (SSRF) attack",
    control: "IMDSv2 required on both instances",
    proof: "Live check 5: metadata without a token returns 401",
  },
  {
    stride: "Information disclosure",
    threat: "App server or its data exposed directly to the internet",
    control: "Private subnet, no public IP, SG allows only the web tier",
    proof: "Live checks 1–2 and the browser reachability test",
  },
  {
    stride: "Denial of service",
    threat: "One visitor floods the API or the check runner",
    control: "Nginx rate limits: 10 req/s on /api, 2/min on Run checks",
    proof: "Laptop test: rapid Run checks calls get HTTP 429",
  },
  {
    stride: "Elevation of privilege",
    threat: "Compromised app calls home to an attacker or uses AWS beyond S3 read",
    control: "No internet route from the private subnet; role has no other permissions",
    proof: "Live checks 3, 4, 6",
  },
];

/* ------------------------------------------------------------------ */
/* Cost (AWS published rates, US example region; Sydney differs a little) */
/* ------------------------------------------------------------------ */

export const COST = {
  natHourly: 0.045,
  natPerGb: 0.045,
  publicIpv4Hourly: 0.005,
  sourceUrl: "https://aws.amazon.com/vpc/pricing/",
};

/* ------------------------------------------------------------------ */
/* Live checks -> simulation scenarios                                  */
/* ------------------------------------------------------------------ */

export const CHECK_TO_SCENARIO = {
  reached_via_web: "web-app",
  no_public_ip: "attacker-app",
  no_internet_ip: "app-internet",
  s3_read: "app-s3-read",
  s3_write_denied: "app-s3-write",
} as const;

/* ------------------------------------------------------------------ */
/* Industry layer: shipping port & customs                              */
/* Every AWS piece gets the job it would do at a real container port.   */
/* ------------------------------------------------------------------ */

export const PORT_ROLE: Record<string, { name: string; job: string }> = {
  vpc: { name: "The port perimeter", job: "The fenced harbour. Nothing enters or leaves except through gates we built." },
  "public-subnet": { name: "Gate zone", job: "Where trucks, shipping agents and the public tracking portal live. The only area facing the open sea." },
  "private-subnet": { name: "Bonded customs zone", job: "Where cargo is held until cleared. No public address, no road out." },
  routes: { name: "Harbour roads", job: "The road map. The bonded zone has no road to the outside world at all." },
  s3: { name: "Private service road", job: "A sealed road from the bonded zone straight to the manifest vault, never via the open sea." },
  sg: { name: "Customs checkpoints", job: "Guards at every door, checking the badge of whoever knocks, not their street address." },
  iam: { name: "Clearance badges", job: "Each machine carries a badge for exactly one job. The clearance engine can read manifests, never rewrite them." },
  eice: { name: "Officer access door", job: "Inspectors enter only with their own signed-in identity, and every entry is logged." },
};

/** The two servers and the other boxes in the simulation, in port language. */
export const PORT_TERMS = {
  internet: "Open sea",
  igw: "Harbour mouth",
  web: "Gatehouse",
  webSub: "cargo tracking portal · p08-web",
  app: "Clearance engine",
  appSub: "customs & manifests · p08-app",
  bucket: "Manifest vault",
  s3ep: "Private service road",
  eice: "Officer door",
  visitor: "Shipping agent",
  attacker: "Smuggler",
  admin: "Customs officer",
} as const;

/** Trade lanes into the port (our AWS region is Sydney). */
export const TRADE_LANES = [
  { from: { lat: 1.29, lng: 103.85, label: "Singapore" } },
  { from: { lat: 31.23, lng: 121.47, label: "Shanghai" } },
  { from: { lat: 18.95, lng: 72.95, label: "Nhava Sheva (Mumbai)" } },
  { from: { lat: 25.01, lng: 55.06, label: "Jebel Ali (Dubai)" } },
  { from: { lat: 51.95, lng: 4.14, label: "Rotterdam" } },
  { from: { lat: 33.74, lng: -118.27, label: "Los Angeles" } },
  { from: { lat: -36.84, lng: 174.77, label: "Auckland" } },
].map((l) => ({ start: l.from, end: { lat: REGION.lat, lng: REGION.lng, label: "HarbourGate · Sydney" } }));

/** Scrolling ticker under the hero. */
export const TICKER = [
  "VESSEL MSC-AURORA · BERTH 4 · MANIFEST SEALED",
  "GATEHOUSE · PORT 80 OPEN · ALL OTHER PORTS SHUT",
  "BONDED ZONE · NO ROUTE TO OPEN SEA",
  "MANIFEST VAULT · READ-ONLY FOR CLEARANCE ENGINE",
  "OFFICER DOOR · IAM SIGN-IN · CLOUDTRAIL LOGGED",
  "NAT GATEWAYS · 0 · ~US$33 / MONTH SAVED",
  "SMUGGLER ATTEMPTS TODAY · ALL STOPPED AT CHECKPOINT",
];

/** Departure board messages (rows of text; {G}{R}{Y} are colour tiles). */
export const BOARD_DESIGN = [
  "{G} BERTH 01  GATEHOUSE\nPORT 80 OPEN TO SEA\nALL OTHER BERTHS SHUT",
  "{R} SMUGGLER ROUTE\nSEA TO VAULT DIRECT\nSTATUS: NO ROAD",
  "{Y} CARGO OUTBOUND\nBONDED ZONE TO SEA\nSTATUS: DENIED",
  "{G} MANIFESTS\nVAULT READ ONLY\nTAMPER: IMPOSSIBLE",
];

/** Each live check, retold as a port inspection. */
export const CHECK_PORT: Record<string, string> = {
  reached_via_web: "Cargo arrives only through the gatehouse",
  no_public_ip: "Bonded zone has no public address",
  no_internet_ip: "No ship can sail out of the bonded zone",
  no_internet_dns: "The bonded zone can't even look up the outside world",
  imdsv2_required: "Badge office demands a fresh token",
  iam_role: "Clearance engine wears the right badge",
  s3_read: "Manifests reach the engine by the private road",
  s3_write_denied: "Engine cannot rewrite a manifest",
  listening_ports: "Only the expected doors are open",
};

/** Threat model retold as port incidents (same order as THREATS). */
export const INCIDENT_STORY = [
  { code: "INC-01", title: "The fake inspector", story: "Someone at the fence keeps trying keys on the officers' door, hoping one fits." },
  { code: "INC-02", title: "The forged manifest", story: "A hijacked clearance engine tries to quietly rewrite what a container holds." },
  { code: "INC-03", title: "The officer who wasn't there", story: "After an incident nobody can say who opened which door, or when." },
  { code: "INC-04", title: "The stolen badge", story: "A trick request makes the gatehouse hand over the badge it uses with AWS." },
  { code: "INC-05", title: "The open back gate", story: "A smuggler sails straight past the gatehouse toward the bonded zone." },
  { code: "INC-06", title: "The traffic jam", story: "One truck driver blocks the gate by honking a thousand times a second." },
  { code: "INC-07", title: "The cargo that phones home", story: "Malware inside the bonded zone tries to signal a ship waiting offshore." },
];
