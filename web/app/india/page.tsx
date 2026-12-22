import type { Metadata } from "next";
import { PageHeader, Section, Card } from "@/components/site/section";
import { PortWatch, VesselFinderEmbed } from "@/components/site/port-watch";
import { LiveVessels } from "@/components/site/live-vessels";

export const metadata: Metadata = { title: "India Port Watch · HarbourGate" };

export default function IndiaPage() {
  return (
    <>
      <PageHeader
        eyebrow="India Port Watch · live"
        title="Six Indian ports, right now"
        intro="Live sea conditions and a berthing advisory for Mumbai/JNPT, Mundra, Kochi, Chennai, Visakhapatnam and Kolkata/Haldia, real ships from AIS wherever coastal receivers hear them, and VesselFinder's live map for the whole coastline. Everything is fetched by the public gatehouse; the private clearance engine still has no route to the internet."
      />
      <Section
        id="conditions"
        wide
        eyebrow="01 · Sea state"
        title="Can ships berth?"
        subtitle="Waves, swell, wind, gusts and visibility near each port, refreshed every 15 minutes. The colour bar is our berthing advisory; the antenna line shows how well free AIS covers that port at this moment."
      >
        <PortWatch region="india" />
      </Section>
      <Section
        id="ships"
        wide
        eyebrow="02 · Live ships"
        title="Real ships at Indian ports"
        subtitle="Pick a port to zoom in. Dashed circles are geofences: crossing one records an arrival or departure. Ships heading for a port get a live ETA, and unusual behaviour raises an indicator for a human to review."
      >
        <LiveVessels initialRegion="india" showTabs={false} />
      </Section>
      <Section
        id="coastline"
        wide
        eyebrow="03 · Full coastline"
        title="The complete picture"
        subtitle="Free AIS depends on volunteers running receivers on the coast, and India has few, so our feed is thin at some ports. VesselFinder's network is larger, so its map is embedded here as the full view."
      >
        <VesselFinderEmbed />
      </Section>
      <Section id="honest" wide eyebrow="04 · Read this first" title="What is real, and what is not">
        <div className="grid gap-4 md:grid-cols-3">
          <Card>
            <p className="font-semibold">Real</p>
            <p className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
              Ship positions (AIS via aisstream.io), sea and weather values (Open-Meteo), the VesselFinder map, and every arrival, departure and indicator our
              gatehouse computes from them.
            </p>
          </Card>
          <Card>
            <p className="font-semibold">Limited</p>
            <p className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
              Free terrestrial AIS misses ships out of receiver range. A production system would buy satellite AIS. Indicators are prompts for an officer, never
              proof of wrongdoing.
            </p>
          </Card>
          <Card>
            <p className="font-semibold">Not used</p>
            <p className="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
              No real customs documents, no ICEGATE or port-system access, no control of any ship or terminal. Advisory thresholds are demo values, not port
              authority rules.
            </p>
          </Card>
        </div>
      </Section>
    </>
  );
}
