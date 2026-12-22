import { Hero, Ticker, DepartureBoard, Pillars, TradeLanes, LiveSimulation } from "@/components/site/overview";
import { IncidentFiles } from "@/components/site/incident-files";
import { LiveVessels } from "@/components/site/live-vessels";
import { Section } from "@/components/site/section";

export default function HarbourPage() {
  return (
    <>
      <Hero />
      <Ticker />
      <Section
        id="board"
        wide
        eyebrow="01 · Gate status"
        title="The harbour board"
        subtitle="Like the departure boards at a real terminal, it cycles through the port's security status. When an inspection has run, the first message is the live result."
      >
        <DepartureBoard />
      </Section>
      <Section
        id="simulation"
        wide
        eyebrow="02 · Digital twin"
        title="Watch a smuggler try"
        subtitle="Eight scenes play on a loop across the real network layout. Legitimate cargo clears; every smuggling attempt stops at the exact checkpoint that blocks it. Scenes confirmed by the latest live inspection are marked LIVE · VERIFIED."
      >
        <LiveSimulation />
      </Section>
      <Section
        id="layers"
        wide
        eyebrow="03 · Controls"
        title="Four sealed containers of control"
        subtitle="Each layer limits what can reach the next. Move your pointer over a container to tilt it."
      >
        <Pillars />
      </Section>
      <Section
        id="lanes"
        wide
        eyebrow="04 · Exposure"
        title="Every lane ends at one gate"
        subtitle="Ships arrive from every major port. All of them meet the same checkpoint: one server, one open port."
      >
        <TradeLanes />
      </Section>
      <Section
        id="traffic"
        wide
        eyebrow="05 · Live data"
        title="Real ships, right now"
        subtitle="Real ships streaming live from Norway's and Finland's open AIS networks, plus Sydney, where our servers run, and six Indian ports. Port calls, ETAs and indicators are worked out live by the public gatehouse; the private clearance engine still has no route to the internet."
      >
        <LiveVessels />
      </Section>
      <Section
        id="incidents"
        wide
        eyebrow="06 · Threat model"
        title="Case files"
        subtitle="Real attack types, told as port incidents. Open a file to see what stops it and the test that proves it."
      >
        <IncidentFiles limit={4} />
      </Section>
    </>
  );
}
