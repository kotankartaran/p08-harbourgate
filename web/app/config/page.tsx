import type { Metadata } from "next";
import { PageHeader, Section } from "@/components/site/section";
import { ConfigViewer } from "@/components/site/config-viewer";

export const metadata: Metadata = { title: "Manifest · HarbourGate" };

export default function ConfigPage() {
  return (
    <>
      <PageHeader
        eyebrow="Manifest · real configuration"
        title="Everything on the manifest"
        intro="Every AWS resource, read from a real export, with the job it does at the port. Click a line to open it."
      />
      <Section wide>
        <ConfigViewer />
      </Section>
    </>
  );
}
