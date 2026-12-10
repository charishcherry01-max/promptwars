/**
 * Domain models & Metro River Basin Digital Twin seed data.
 */

export const ITEM_CATALOG = {
  water: { label: "Clean Water (L)", unit: "L", weightKg: 1, coldChain: false, substitutes: ["water_tablets"] },
  water_tablets: { label: "Purification Tablets", unit: "packs", weightKg: 0.1, coldChain: false, substitutes: [] },
  insulin: { label: "Insulin Vials", unit: "vials", weightKg: 0.2, coldChain: true, defaultExpiryMin: 45, substitutes: [] },
  medkits: { label: "Trauma Medkits", unit: "kits", weightKg: 2.5, coldChain: false, substitutes: [] },
  food: { label: "MRE Food Packs", unit: "packs", weightKg: 0.8, coldChain: false, substitutes: [] },
  generators: { label: "Portable Generators", unit: "units", weightKg: 28, coldChain: false, heavyLift: true, substitutes: [] },
  blankets: { label: "Thermal Blankets", unit: "units", weightKg: 0.6, coldChain: false, substitutes: [] },
};

export function createInitialTwinState(region = { name: "Bharath Nagar, Hyderabad", lat: 17.466, lng: 78.427 }) {
  const { name: regionName, lat: cLat, lng: cLng } = region;
  const p = (dLat, dLng) => ({
    lat: Number((cLat + dLat).toFixed(5)),
    lng: Number((cLng + dLng).toFixed(5)),
  });

  const bounds = {
    minLat: Number((cLat - 0.032).toFixed(5)),
    maxLat: Number((cLat + 0.034).toFixed(5)),
    minLng: Number((cLng - 0.041).toFixed(5)),
    maxLng: Number((cLng + 0.041).toFixed(5)),
  };

  const nodes = [
    // North Bank
    { id: "hub-north", name: "North Logistics Depot", type: "hub", ...p(0.025, -0.021), hasDock: false },
    { id: "hub-pharma", name: "MedCold Pharma Vault", type: "hub", ...p(0.022, 0.019), hasDock: false },
    { id: "shelter-north", name: "Highland Relief Camp", type: "shelter", ...p(0.026, 0.0), hasDock: false },
    { id: "n-west", name: "Westgate Junction", type: "junction", ...p(0.012, -0.03), hasDock: false },
    { id: "n-mid", name: "Central North Plaza", type: "junction", ...p(0.012, 0.0), hasDock: false },
    { id: "n-east", name: "East Ridge Crossing", type: "junction", ...p(0.012, 0.029), hasDock: false },

    // North River Docks
    { id: "dock-west-n", name: "West North Dock", type: "dock", ...p(0.004, -0.03), hasDock: true },
    { id: "dock-mid-n", name: "Central North Dock", type: "dock", ...p(0.004, 0.0), hasDock: true },
    { id: "dock-east-n", name: "East North Dock", type: "dock", ...p(0.004, 0.029), hasDock: true },

    // South River Docks
    { id: "dock-west-s", name: "West South Dock", type: "dock", ...p(-0.005, -0.03), hasDock: true },
    { id: "dock-mid-s", name: "Central South Dock", type: "dock", ...p(-0.005, 0.0), hasDock: true },
    { id: "dock-east-s", name: "East South Dock", type: "dock", ...p(-0.005, 0.029), hasDock: true },

    // South Bank
    { id: "s-west", name: "Southbank Avenue", type: "junction", ...p(-0.013, -0.03), hasDock: false },
    { id: "s-mid", name: "Old Town Square", type: "junction", ...p(-0.013, 0.0), hasDock: false },
    { id: "s-east", name: "Industrial Ring", type: "junction", ...p(-0.013, 0.029), hasDock: false },
    { id: "hub-south", name: "South Co-op Warehouse", type: "hub", ...p(-0.026, -0.03), hasDock: false },
    { id: "shelter-clinic", name: "St. Mary Field Clinic", type: "shelter", ...p(-0.023, 0.0), hasDock: true },
    { id: "shelter-delta", name: "East Delta Shelter", type: "shelter", ...p(-0.025, 0.029), hasDock: true },
  ];

  const edges = [
    // North Bank Roads
    { id: "e-n1", from: "hub-north", to: "n-west", mode: "road", name: "North Depot Hwy" },
    { id: "e-n2", from: "hub-north", to: "shelter-north", mode: "road", name: "Highland Rd" },
    { id: "e-n3", from: "shelter-north", to: "n-mid", mode: "road", name: "Central North Ave" },
    { id: "e-n4", from: "shelter-north", to: "hub-pharma", mode: "road", name: "Pharma Link Rd" },
    { id: "e-n5", from: "hub-pharma", to: "n-east", mode: "road", name: "East Ridge Hwy" },
    { id: "e-n6", from: "n-west", to: "n-mid", mode: "road", name: "North Riverfront Blvd" },
    { id: "e-n7", from: "n-mid", to: "n-east", mode: "road", name: "North Crosstown Pkwy" },

    // Road access to North Docks
    { id: "e-nd1", from: "n-west", to: "dock-west-n", mode: "road", name: "West Dock Spur" },
    { id: "e-nd2", from: "n-mid", to: "dock-mid-n", mode: "road", name: "Central Dock Spur" },
    { id: "e-nd3", from: "n-east", to: "dock-east-n", mode: "road", name: "East Dock Spur" },

    // Three River Bridges (critical choke points)
    { id: "e-br-west", from: "n-west", to: "s-west", mode: "road", isBridge: true, name: "Westgate Bridge" },
    { id: "e-br-central", from: "n-mid", to: "s-mid", mode: "road", isBridge: true, name: "Central Metro Bridge" },
    { id: "e-br-east", from: "n-east", to: "s-east", mode: "road", isBridge: true, name: "East Industrial Bridge" },

    // Road access to South Docks
    { id: "e-sd1", from: "dock-west-s", to: "s-west", mode: "road", name: "South West Dock Rd" },
    { id: "e-sd2", from: "dock-mid-s", to: "s-mid", mode: "road", name: "South Central Dock Rd" },
    { id: "e-sd3", from: "dock-east-s", to: "s-east", mode: "road", name: "South East Dock Rd" },

    // South Bank Roads
    { id: "e-s1", from: "s-west", to: "s-mid", mode: "road", name: "South Riverfront Rd" },
    { id: "e-s2", from: "s-mid", to: "s-east", mode: "road", name: "Old Town Ring" },
    { id: "e-s3", from: "s-west", to: "hub-south", mode: "road", name: "Co-op Access Rd" },
    { id: "e-s4", from: "hub-south", to: "shelter-clinic", mode: "road", name: "South Clinic Link" },
    { id: "e-s5", from: "s-mid", to: "shelter-clinic", mode: "road", name: "Clinic Approach Rd" },
    { id: "e-s6", from: "shelter-clinic", to: "shelter-delta", mode: "road", name: "Delta Causeway" },
    { id: "e-s7", from: "s-east", to: "shelter-delta", mode: "road", name: "East Delta Hwy" },

    // River & Flood-Canal Waterway Network (for Rescue Boats)
    { id: "e-w1", from: "dock-west-n", to: "dock-mid-n", mode: "water", name: "North Channel West" },
    { id: "e-w2", from: "dock-mid-n", to: "dock-east-n", mode: "water", name: "North Channel East" },
    { id: "e-w3", from: "dock-west-n", to: "dock-west-s", mode: "water", name: "West River Crossing" },
    { id: "e-w4", from: "dock-mid-n", to: "dock-mid-s", mode: "water", name: "Central River Crossing" },
    { id: "e-w5", from: "dock-east-n", to: "dock-east-s", mode: "water", name: "East River Crossing" },
    { id: "e-w6", from: "dock-west-s", to: "dock-mid-s", mode: "water", name: "South Channel West" },
    { id: "e-w7", from: "dock-mid-s", to: "dock-east-s", mode: "water", name: "South Channel East" },
    { id: "e-w8", from: "dock-mid-s", to: "shelter-clinic", mode: "water", name: "Clinic Flood Canal" },
    { id: "e-w9", from: "dock-east-s", to: "shelter-delta", mode: "water", name: "Delta Flood Canal" },
  ];

  const nodesById = new Map(nodes.map((n) => [n.id, n]));
  const hubs = [
    {
      id: "hub-north",
      name: "North Logistics Depot",
      nodeId: "hub-north",
      lat: nodesById.get("hub-north").lat,
      lng: nodesById.get("hub-north").lng,
      elevated: true,
      inventory: {
        water: 600,
        water_tablets: 300,
        medkits: 80,
        food: 450,
        generators: 4,
        blankets: 250,
        insulin: 0,
      },
    },
    {
      id: "hub-pharma",
      name: "MedCold Pharma Vault",
      nodeId: "hub-pharma",
      lat: nodesById.get("hub-pharma").lat,
      lng: nodesById.get("hub-pharma").lng,
      elevated: true,
      inventory: {
        insulin: 90,
        medkits: 140,
        water: 120,
        water_tablets: 200,
        food: 60,
        generators: 1,
        blankets: 80,
      },
    },
    {
      id: "hub-south",
      name: "South Co-op Warehouse",
      nodeId: "hub-south",
      lat: nodesById.get("hub-south").lat,
      lng: nodesById.get("hub-south").lng,
      elevated: false,
      inventory: {
        water: 180,
        water_tablets: 150,
        food: 220,
        blankets: 120,
        medkits: 25,
        generators: 2,
        insulin: 0,
      },
    },
  ];

  const shelters = [
    { id: "shelter-north", name: "Highland Relief Camp", nodeId: "shelter-north", lat: nodesById.get("shelter-north").lat, lng: nodesById.get("shelter-north").lng, population: 340 },
    { id: "shelter-clinic", name: "St. Mary Field Clinic", nodeId: "shelter-clinic", lat: nodesById.get("shelter-clinic").lat, lng: nodesById.get("shelter-clinic").lng, population: 190 },
    { id: "shelter-delta", name: "East Delta Shelter", nodeId: "shelter-delta", lat: nodesById.get("shelter-delta").lat, lng: nodesById.get("shelter-delta").lng, population: 420 },
  ];

  const vehicles = [
    {
      id: "TRK-01",
      name: "Heavy Relief Truck 01",
      type: "truck",
      nodeId: "hub-north",
      lat: nodesById.get("hub-north").lat,
      lng: nodesById.get("hub-north").lng,
      capacityKg: 2500,
      fuelPct: 94,
      coldChain: false,
      status: "idle",
      missionId: null,
      routeCoords: [],
      routeIndex: 0,
    },
    {
      id: "TRK-02",
      name: "ColdChain MedVan 02",
      type: "truck",
      nodeId: "hub-pharma",
      lat: nodesById.get("hub-pharma").lat,
      lng: nodesById.get("hub-pharma").lng,
      capacityKg: 1200,
      fuelPct: 89,
      coldChain: true,
      status: "idle",
      missionId: null,
      routeCoords: [],
      routeIndex: 0,
    },
    {
      id: "TRK-03",
      name: "South Utility Truck 03",
      type: "truck",
      nodeId: "hub-south",
      lat: nodesById.get("hub-south").lat,
      lng: nodesById.get("hub-south").lng,
      capacityKg: 2000,
      fuelPct: 82,
      coldChain: false,
      status: "idle",
      missionId: null,
      routeCoords: [],
      routeIndex: 0,
    },
    {
      id: "BOAT-01",
      name: "SwiftWater Rescue Boat 01",
      type: "boat",
      nodeId: "dock-mid-n",
      lat: nodesById.get("dock-mid-n").lat,
      lng: nodesById.get("dock-mid-n").lng,
      capacityKg: 800,
      fuelPct: 91,
      coldChain: true,
      status: "idle",
      missionId: null,
      routeCoords: [],
      routeIndex: 0,
    },
    {
      id: "DRONE-01",
      name: "AeroMed Cargo Drone 01",
      type: "drone",
      nodeId: "hub-pharma",
      lat: nodesById.get("hub-pharma").lat,
      lng: nodesById.get("hub-pharma").lng,
      capacityKg: 45,
      fuelPct: 98,
      coldChain: true,
      status: "idle",
      missionId: null,
      routeCoords: [],
      routeIndex: 0,
    },
  ];

  // River band visual reference polyline
  const riverPolyline = [
    p(0.001, -0.043),
    p(-0.0005, -0.02),
    p(0.0, 0.0),
    p(0.0005, 0.02),
    p(-0.001, 0.043),
  ];

  return {
    regionName,
    center: { lat: cLat, lng: cLng },
    bounds,
    nodes,
    edges,
    hubs,
    shelters,
    vehicles,
    hazards: [],
    missions: [],
    managerRequests: [],
    sosQueue: [],
    weather: {
      source: "initializing",
      rainfallMmHr: 18.0,
      windKmh: 28.0,
      weatherCode: 63,
      fetchedAt: new Date().toISOString(),
    },
    autonomyThreshold: 0.55, // Risk above 0.55 pauses for 1-click human approval
    prePositioningEnabled: true,
    riverPolyline,
  };
}
