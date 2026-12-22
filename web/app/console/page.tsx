import type { Metadata } from "next";
import { PageHeader, Section } from "@/components/site/section";
import { ChecksConsole } from "@/components/site/checks-console";
import { BrowserTest } from "@/components/site/browser-test";
import { LiveStatus } from "@/components/site/live-status";
import { Card } from "@/components/site/section";
import { ComplianceTimeline } from "@/components/site/compliance-timeline";

export const metadata: Metadata = { title: "Control tower · HarbourGate" };

export default function ConsolePage() {
  return (
    <>
      <PageHeader
        eyebrow="Control tower · live proof"
        title="Inspect the harbour, live"
        intro="Run inspection asks the clearance engine, deep in the bonded zone, to test its own isolation right now. Nothing here is typed in by hand: if a rule in AWS were broken, the inspection would show FAIL."
      />
      <Section wide>
        <div className="flex flex-col gap-6">
          <Card>
            <LiveStatus />
          </Card>
          <ChecksConsole />
          <ComplianceTimeline />
          <BrowserTest />
        </div>
      </Section>
    </>
  );
}
