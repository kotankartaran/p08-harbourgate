import type { Metadata } from "next";
import { PageHeader, Section } from "@/components/site/section";
import { TeamCards } from "@/components/site/team-cards";
import { PortGlobe } from "@/components/site/port-globe";

export const metadata: Metadata = { title: "Crew · HarbourGate" };

export default function TeamPage() {
  return (
    <>
      <PageHeader eyebrow="Crew" title="Who runs the harbour" intro="Hover a crew pass: the pointer shows each member's post at the port." />
      <Section>
        <TeamCards />
      </Section>
      <Section title="The ports we trade with" subtitle="Drag the globe. Every lane lands at our gatehouse in Sydney.">
        <PortGlobe />
      </Section>
    </>
  );
}
