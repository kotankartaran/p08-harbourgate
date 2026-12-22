/**
 * Chart definitions for the live vessel maps: Sydney (where our AWS servers run)
 * and India (six major ports). Outlines are simplified, not for navigation.
 */

import { INDIA_LAND } from "@/lib/geo-india";
import { EUROPE_LAND } from "@/lib/geo-europe";

export type RegionId = "sydney" | "india" | "norway" | "baltic";

export type Place = { name: string; lat: number; lon: number; kind: "land" | "water" | "port" };

export type ChartDef = {
  id: string;
  label: string;
  region: RegionId;
  bbox: [number, number, number, number]; // latMin, lonMin, latMax, lonMax
  kx: number; // longitude shrink at this latitude
  grid: number; // graticule step in degrees
  decimals: number;
  land: [number, number][][]; // rings of [lat, lon]
  places: Place[];
  radar?: [number, number];
  port?: string; // focused port id
};

const cos = (d: number) => Math.cos((d * Math.PI) / 180);

/* Simplified Sydney coastline (lat, lon), north to south, closed via the west edge. */
const SYDNEY_COAST: [number, number][] = [
  [-33.68, 151.318], [-33.7, 151.307], [-33.725, 151.302], [-33.742, 151.312], [-33.755, 151.297], [-33.775, 151.293],
  [-33.797, 151.288], [-33.808, 151.298], [-33.821, 151.297],
  [-33.826, 151.278], [-33.833, 151.262], [-33.842, 151.245], [-33.846, 151.222], [-33.847, 151.205], [-33.843, 151.18],
  [-33.838, 151.14], [-33.835, 151.1], [-33.845, 151.1], [-33.852, 151.14], [-33.857, 151.175], [-33.857, 151.206],
  [-33.86, 151.228], [-33.868, 151.248], [-33.858, 151.265], [-33.85, 151.276], [-33.836, 151.283],
  [-33.84, 151.287], [-33.86, 151.284], [-33.878, 151.28], [-33.891, 151.277], [-33.905, 151.27], [-33.921, 151.259],
  [-33.95, 151.257], [-33.972, 151.25], [-33.99, 151.247], [-34.003, 151.248],
  [-33.993, 151.236], [-33.975, 151.226], [-33.968, 151.205], [-33.962, 151.185], [-33.965, 151.165], [-33.968, 151.152],
  [-33.985, 151.14], [-34.0, 151.115], [-34.018, 151.122], [-34.028, 151.148], [-34.022, 151.183], [-34.009, 151.208],
  [-34.006, 151.226],
  [-34.028, 151.236], [-34.045, 151.218], [-34.055, 151.178], [-34.058, 151.158], [-34.078, 151.152], [-34.086, 151.13],
  [-34.12, 151.1], [-34.16, 151.075], [-34.2, 151.05],
  [-34.2, 150.9], [-33.68, 150.9],
];

const ring = (s: string): [number, number][] =>
  s.split(" ").map((p) => {
    const [lo, la] = p.split(",").map(Number);
    return [la, lo];
  });

export const SYDNEY: ChartDef = {
  id: "sydney",
  label: "Sydney approaches",
  region: "sydney",
  bbox: [-34.2, 150.98, -33.68, 151.5],
  kx: cos(33.94),
  grid: 0.05,
  decimals: 2,
  land: [SYDNEY_COAST],
  radar: [-33.975, 151.226],
  places: [
    { name: "Manly", lat: -33.797, lon: 151.27, kind: "land" },
    { name: "Sydney CBD", lat: -33.87, lon: 151.207, kind: "land" },
    { name: "Bondi", lat: -33.891, lon: 151.262, kind: "land" },
    { name: "Sydney Airport", lat: -33.946, lon: 151.177, kind: "land" },
    { name: "Cronulla", lat: -34.055, lon: 151.14, kind: "land" },
    { name: "Botany Bay", lat: -34.0, lon: 151.17, kind: "water" },
    { name: "TASMAN SEA", lat: -33.95, lon: 151.42, kind: "water" },
  ],
};

export const INDIA_PORTS = [
  { id: "jnpt", name: "Mumbai / JNPT", short: "Mumbai", lat: 18.94, lon: 72.9, r_km: 9, box: [18.6, 72.5, 19.2, 73.1] as [number, number, number, number], coast: "West" },
  { id: "mundra", name: "Mundra", short: "Mundra", lat: 22.74, lon: 69.7, r_km: 7, box: [22.35, 69.3, 22.95, 70.15] as [number, number, number, number], coast: "West" },
  { id: "kochi", name: "Kochi", short: "Kochi", lat: 9.97, lon: 76.25, r_km: 6, box: [9.7, 75.9, 10.2, 76.35] as [number, number, number, number], coast: "West" },
  { id: "chennai", name: "Chennai / Ennore", short: "Chennai", lat: 13.17, lon: 80.31, r_km: 11, box: [12.8, 80.15, 13.5, 80.7] as [number, number, number, number], coast: "East" },
  { id: "vizag", name: "Visakhapatnam", short: "Vizag", lat: 17.69, lon: 83.28, r_km: 6, box: [17.45, 83.1, 17.9, 83.6] as [number, number, number, number], coast: "East" },
  { id: "haldia", name: "Kolkata / Haldia", short: "Haldia", lat: 22.03, lon: 88.09, r_km: 8, box: [21.2, 87.75, 22.2, 88.45] as [number, number, number, number], coast: "East" },
];

export const SYDNEY_PORTS = [
  { id: "botany", name: "Port Botany", lat: -33.972, lon: 151.215, r_km: 3.5 },
  { id: "jackson", name: "Sydney Harbour", lat: -33.852, lon: 151.225, r_km: 4.5 },
];

export const INDIA: ChartDef = {
  id: "india",
  label: "Indian ports · overview",
  region: "india",
  bbox: [6.0, 66.0, 24.5, 92.5],
  kx: cos(15),
  grid: 2,
  decimals: 0,
  land: (INDIA_LAND.india ?? []).map(ring),
  places: [
    { name: "ARABIAN SEA", lat: 14.5, lon: 68.5, kind: "water" },
    { name: "BAY OF BENGAL", lat: 15.0, lon: 87.0, kind: "water" },
    { name: "INDIA", lat: 19.5, lon: 78.0, kind: "land" },
    { name: "Hyderabad", lat: 17.39, lon: 78.49, kind: "land" },
    { name: "Delhi", lat: 23.9, lon: 77.2, kind: "land" },
    { name: "Bengaluru", lat: 12.97, lon: 77.59, kind: "land" },
    { name: "SRI LANKA", lat: 7.8, lon: 80.7, kind: "land" },
  ],
};

const PORT_PLACES: Record<string, Place[]> = {
  jnpt: [
    { name: "Mumbai", lat: 18.97, lon: 72.83, kind: "land" },
    { name: "Navi Mumbai", lat: 19.03, lon: 73.03, kind: "land" },
    { name: "ARABIAN SEA", lat: 18.8, lon: 72.6, kind: "water" },
  ],
  mundra: [
    { name: "Mundra", lat: 22.84, lon: 69.72, kind: "land" },
    { name: "GULF OF KUTCH", lat: 22.55, lon: 69.6, kind: "water" },
  ],
  chennai: [
    { name: "Chennai", lat: 13.06, lon: 80.24, kind: "land" },
    { name: "Ennore", lat: 13.22, lon: 80.29, kind: "land" },
    { name: "BAY OF BENGAL", lat: 13.1, lon: 80.55, kind: "water" },
  ],
  kochi: [
    { name: "Kochi", lat: 9.98, lon: 76.29, kind: "land" },
    { name: "ARABIAN SEA", lat: 9.9, lon: 76.02, kind: "water" },
  ],
  vizag: [
    { name: "Visakhapatnam", lat: 17.73, lon: 83.24, kind: "land" },
    { name: "BAY OF BENGAL", lat: 17.6, lon: 83.48, kind: "water" },
  ],
  haldia: [
    { name: "Haldia", lat: 22.06, lon: 88.05, kind: "land" },
    { name: "Sagar Island", lat: 21.75, lon: 88.1, kind: "land" },
    { name: "BAY OF BENGAL", lat: 21.4, lon: 88.2, kind: "water" },
  ],
};

type PortDef = { id: string; name: string; short: string; lat: number; lon: number; r_km: number; box: [number, number, number, number]; coast: string };

export const NORWAY_PORTS: PortDef[] = [
  { id: "oslo", name: "Oslo", short: "Oslo", lat: 59.895, lon: 10.73, r_km: 4, box: [59.45, 10.2, 60.0, 11.0], coast: "Oslofjord" },
  { id: "bergen", name: "Bergen", short: "Bergen", lat: 60.4, lon: 5.31, r_km: 4, box: [60.15, 4.6, 60.6, 5.55], coast: "West" },
  { id: "stavanger", name: "Stavanger", short: "Stavanger", lat: 58.975, lon: 5.73, r_km: 4, box: [58.8, 5.3, 59.15, 6.0], coast: "South-west" },
  { id: "tromso", name: "Tromsø", short: "Tromsø", lat: 69.65, lon: 18.96, r_km: 4, box: [69.45, 18.4, 69.9, 19.5], coast: "Arctic" },
];

export const BALTIC_PORTS: PortDef[] = [
  { id: "helsinki", name: "Helsinki / Vuosaari", short: "Helsinki", lat: 60.17, lon: 25.05, r_km: 8, box: [59.95, 24.6, 60.3, 25.45], coast: "Gulf of Finland" },
  { id: "turku", name: "Turku / Naantali", short: "Turku", lat: 60.44, lon: 22.15, r_km: 6, box: [60.2, 21.7, 60.55, 22.5], coast: "Archipelago Sea" },
  { id: "kotka", name: "HaminaKotka", short: "Kotka", lat: 60.47, lon: 26.95, r_km: 7, box: [60.3, 26.6, 60.6, 27.35], coast: "Gulf of Finland" },
  { id: "tallinn", name: "Tallinn", short: "Tallinn", lat: 59.45, lon: 24.76, r_km: 5, box: [59.35, 24.4, 59.65, 25.1], coast: "Estonia" },
];

/** Ports with zoomable charts, per region (Sydney has a single chart). */
export const REGION_PORTS: Record<RegionId, PortDef[]> = {
  sydney: [],
  india: INDIA_PORTS as PortDef[],
  norway: NORWAY_PORTS,
  baltic: BALTIC_PORTS,
};

export const REGION_TABS: { id: RegionId; label: string; live: string }[] = [
  { id: "sydney", label: "Sydney", live: "aisstream" },
  { id: "india", label: "India", live: "aisstream" },
  { id: "norway", label: "Norway", live: "Kystverket" },
  { id: "baltic", label: "Finland", live: "Digitraffic" },
];

export const NORWAY: ChartDef = {
  id: "norway",
  label: "Southern Norway · overview",
  region: "norway",
  bbox: [57.6, 3.5, 61.6, 12.6],
  kx: cos(59.6),
  grid: 1,
  decimals: 0,
  land: (EUROPE_LAND.norway ?? []).map(ring),
  places: [
    { name: "NORTH SEA", lat: 58.4, lon: 4.6, kind: "water" },
    { name: "SKAGERRAK", lat: 57.95, lon: 9.0, kind: "water" },
    { name: "NORWAY", lat: 60.9, lon: 8.6, kind: "land" },
    { name: "SWEDEN", lat: 59.9, lon: 12.2, kind: "land" },
  ],
};

export const BALTIC: ChartDef = {
  id: "baltic",
  label: "Gulf of Finland · overview",
  region: "baltic",
  bbox: [58.8, 18.5, 61.6, 31.0],
  kx: cos(60.2),
  grid: 0.5,
  decimals: 1,
  land: (EUROPE_LAND.baltic ?? []).map(ring),
  places: [
    { name: "GULF OF FINLAND", lat: 59.85, lon: 26.0, kind: "water" },
    { name: "ARCHIPELAGO SEA", lat: 60.05, lon: 21.2, kind: "water" },
    { name: "BALTIC SEA", lat: 59.2, lon: 20.4, kind: "water" },
    { name: "FINLAND", lat: 61.0, lon: 25.5, kind: "land" },
    { name: "ESTONIA", lat: 59.0, lon: 25.8, kind: "land" },
    { name: "SWEDEN", lat: 59.6, lon: 18.8, kind: "land" },
  ],
};

const EXTRA_PLACES: Record<string, Place[]> = {
  oslo: [{ name: "Oslo", lat: 59.92, lon: 10.78, kind: "land" }, { name: "OSLOFJORD", lat: 59.62, lon: 10.6, kind: "water" }],
  bergen: [{ name: "Bergen", lat: 60.39, lon: 5.34, kind: "land" }],
  stavanger: [{ name: "Stavanger", lat: 58.96, lon: 5.75, kind: "land" }],
  tromso: [{ name: "Tromsø", lat: 69.66, lon: 18.95, kind: "land" }],
  helsinki: [{ name: "Helsinki", lat: 60.19, lon: 24.94, kind: "land" }, { name: "GULF OF FINLAND", lat: 60.03, lon: 25.1, kind: "water" }],
  turku: [{ name: "Turku", lat: 60.46, lon: 22.27, kind: "land" }, { name: "Naantali", lat: 60.47, lon: 22.03, kind: "land" }],
  kotka: [{ name: "Kotka", lat: 60.47, lon: 26.94, kind: "land" }, { name: "Hamina", lat: 60.57, lon: 27.2, kind: "land" }],
  tallinn: [{ name: "Tallinn", lat: 59.43, lon: 24.75, kind: "land" }],
};

export function overviewChart(region: RegionId): ChartDef {
  return region === "india" ? INDIA : region === "norway" ? NORWAY : region === "baltic" ? BALTIC : SYDNEY;
}

export function portChart(id: string): ChartDef {
  const region = (Object.keys(REGION_PORTS) as RegionId[]).find((r) => REGION_PORTS[r].some((p) => p.id === id)) ?? "india";
  const p = REGION_PORTS[region].find((x) => x.id === id) ?? INDIA_PORTS[0];
  const [a, b, c, d] = p.box;
  const land = region === "india" ? INDIA_LAND[p.id] : EUROPE_LAND[p.id];
  return {
    id: p.id,
    label: p.name,
    region,
    bbox: [a, b, c, d],
    kx: cos((a + c) / 2),
    grid: 0.1,
    decimals: 1,
    land: (land ?? []).map(ring),
    places: PORT_PLACES[p.id] ?? EXTRA_PLACES[p.id] ?? [],
    radar: [p.lat, p.lon],
    port: p.id,
  };
}
