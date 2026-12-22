import type { Metadata } from "next";
import { PageHeader, Section } from "@/components/site/section";
import { ThreatFeed } from "@/components/site/threat-feed";
import { ComplianceTimeline } from "@/components/site/compliance-timeline";
import { EventFeed } from "@/components/site/event-feed";

export const metadata: Metadata = { title: "Watch floor · HarbourGate" };

export default function LivePage() {
  return (
    <>
      <PageHeader
        eyebrow="Watch floor · real time"
        title="Everything that is happening, as it happens"
        intro="Real attacks on our web server, the private server re-checking its own security every five minutes, and every port call and indicator from the live ship feed, pushed to this page the moment they happen."
      />
      <Section
        id="threats"
        wide
        eyebrow="01 · Under attack"
        title="Real attacks, blocked live"
        subtitle="Every public server is scanned by bots within minutes of going online. These are the real requests that reached our gatehouse today and were refused, rate-limited or found nothing. Try it: open /.env on this site and watch it appear."
      >
        <ThreatFeed />
      </Section>
      <Section
        id="compliance"
        wide
        eyebrow="02 · Drift detection"
        title="Still secure? Checked every five minutes"
        subtitle="The private server runs the same nine inspections as the Run inspection button, on its own schedule. If anyone opens a port, attaches the wrong role or adds a route to the internet, the next run fails and an ALERT goes out to every open page."
      >
        <ComplianceTimeline />
      </Section>
      <Section
        id="log"
        wide
        eyebrow="03 · Operations log"
        title="The live log"
        subtitle="Arrivals, departures, ship indicators, sea advisories, threats and compliance runs, streamed from the private server over one long-lived connection (Server-Sent Events)."
      >
        <EventFeed />
      </Section>
    </>
  );
}
