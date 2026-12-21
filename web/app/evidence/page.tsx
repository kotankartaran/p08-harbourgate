import type { Metadata } from "next";
import { IncidentFiles } from "@/components/site/incident-files";
import { PageHeader, Section } from "@/components/site/section";
import {
  RulesTable,
  ThreatModel,
  CostCalculator,
  OutsideInResults,
  HeadersPanel,
  ReachabilityMap,
  Downloads,
} from "@/components/site/evidence";

export const metadata: Metadata = { title: "Inspection log · HarbourGate" };

export default function EvidencePage() {
  return (
    <>
      <PageHeader
        eyebrow="Inspection log"
        title="Everything the report cites"
        intro="Designed traffic rules, the threat model, cost comparison, results from outside the network, and this website's own security headers."
      />
      <Section wide title="Traffic rules" subtitle="What may talk to what, and the rule responsible.">
        <RulesTable />
      </Section>
      <Section wide title="Case files (STRIDE threat model)" subtitle="Each incident, the control that stops it, and the test that proves it. Click a file.">
        <IncidentFiles />
      </Section>
      <Section wide title="Threat model table" subtitle="The same seven threats in report format.">
        <ThreatModel />
      </Section>
      <Section wide title="Tests from outside the network" subtitle="Results of tests/run-tests.sh, run from a laptop on the internet.">
        <OutsideInResults />
      </Section>
      <Section wide title="Cost: NAT Gateway vs zero-NAT">
        <CostCalculator />
      </Section>
      <Section wide title="This website's own hardening" subtitle="Response headers set by Nginx on the web tier.">
        <HeadersPanel />
      </Section>
      <Section wide title="Open to every trade lane, on one berth">
        <ReachabilityMap />
      </Section>
      <Section wide title="Downloads">
        <Downloads />
      </Section>
    </>
  );
}
