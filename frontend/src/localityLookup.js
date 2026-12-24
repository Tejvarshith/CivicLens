// Verified local locality coordinates for CivicLens (Hyderabad region).
// All lookups stay 100% client-side — complaint data is never sent to
// third-party geocoding services.
//
// Coordinates are approximate locality/stop centers sourced from
// OpenStreetMap / Wikipedia / Mapcarta reference entries.

export const DEFAULT_MAP_CENTER = [17.44, 78.42];
export const DEFAULT_MAP_ZOOM = 11;

export const LOCALITY_COORDINATES = [
  {
    key: "miyapur-bus-stop",
    label: "Miyapur Bus Stop",
    aliases: ["miyapur bus stop"],
    lat: 17.4961,
    lng: 78.3582,
    precision: "Approximate stop area",
  },
  {
    key: "miyapur",
    label: "Miyapur",
    aliases: ["miyapur", "miyapur x roads", "miyapur cross roads"],
    lat: 17.4969,
    lng: 78.362,
    precision: "Approximate locality",
  },
  {
    key: "kukatpally",
    label: "Kukatpally, Hyderabad",
    aliases: ["kukatpally"],
    lat: 17.4865,
    lng: 78.3994,
    precision: "Approximate locality",
  },

    {
    key: "moosapet",
    label: "Moosapet, Hyderabad",
    aliases: ["moosapet", "musa pet", "musapet"],
    lat: 17.46853,
    lng: 78.42067,
    precision: "Approximate locality",
  },
  
  {
    key: "madhapur",
    label: "Madhapur",
    aliases: ["madhapur"],
    lat: 17.4377,
    lng: 78.388,
    precision: "Approximate locality",
  },
  {
    key: "gachibowli",
    label: "Gachibowli",
    aliases: ["gachibowli"],
    lat: 17.4372,
    lng: 78.3444,
    precision: "Approximate locality",
  },
  {
    key: "ameerpet",
    label: "Ameerpet",
    aliases: ["ameerpet"],
    lat: 17.4375,
    lng: 78.4483,
    precision: "Approximate locality",
  },
  {
    key: "secunderabad",
    label: "Secunderabad",
    aliases: ["secunderabad"],
    lat: 17.45,
    lng: 78.5,
    precision: "Approximate locality",
  },
  {
    key: "banjara-hills",
    label: "Banjara Hills",
    aliases: ["banjara hills"],
    lat: 17.4177,
    lng: 78.4399,
    precision: "Approximate locality",
  },
  {
    key: "jubilee-hills",
    label: "Jubilee Hills",
    aliases: ["jubilee hills"],
    lat: 17.4343,
    lng: 78.4111,
    precision: "Approximate locality",
  },
  {
    key: "begumpet",
    label: "Begumpet",
    aliases: ["begumpet"],
    lat: 17.4462,
    lng: 78.463,
    precision: "Approximate locality",
  },
  {
    key: "kondapur",
    label: "Kondapur",
    aliases: ["kondapur"],
    lat: 17.461,
    lng: 78.3532,
    precision: "Approximate locality",
  },
  {
    key: "hitech-city",
    label: "Hitech City",
    aliases: ["hitech city", "hitec city", "hi tech city"],
    lat: 17.4435,
    lng: 78.3772,
    precision: "Approximate locality",
  },
  {
    key: "lb-nagar",
    label: "LB Nagar",
    aliases: ["lb nagar", "l b nagar"],
    lat: 17.3502,
    lng: 78.5511,
    precision: "Approximate locality",
  },
  {
    key: "dilsukhnagar",
    label: "Dilsukhnagar",
    aliases: ["dilsukhnagar"],
    lat: 17.3689,
    lng: 78.5256,
    precision: "Approximate locality",
  },
  {
    key: "charminar",
    label: "Charminar",
    aliases: ["charminar"],
    lat: 17.3568,
    lng: 78.4713,
    precision: "Approximate locality",
  },
  {
    key: "uppal",
    label: "Uppal",
    aliases: ["uppal"],
    lat: 17.4058,
    lng: 78.5591,
    precision: "Approximate locality",
  },
];

// Precompute alias entries sorted longest-first so specific places
// (e.g. "miyapur bus stop") win over broader locality names ("miyapur").
const SORTED_ALIASES = LOCALITY_COORDINATES.flatMap((entry) =>
  entry.aliases.map((alias) => ({ alias, entry }))
).sort((a, b) => b.alias.length - a.alias.length);

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function normalizeLocationString(rawLocation) {
  if (typeof rawLocation !== "string") return "";
  return rawLocation
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Resolve a recorded location string to a verified approximate locality center.
 * Returns null if the location is blank or does not match any verified locality.
 */
export function resolveApproximateLocality(rawLocation) {
  const normalized = normalizeLocationString(rawLocation);
  if (!normalized) {
    return null;
  }

  for (const { alias, entry } of SORTED_ALIASES) {
    const pattern = new RegExp(`(?:^|\\s)${escapeRegex(alias)}(?:$|\\s)`);
    if (pattern.test(normalized)) {
      return entry;
    }
  }

  return null;
}
