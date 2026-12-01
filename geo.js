// Geographic layout for KDFW. 1 scene unit = 30 ft (9.144 m), matching the
// existing jet span and the stylized N–S runway length. Positions come from
// the official FAA airport diagram (AL-6039, d-TPP 06039AD, cycle 2612,
// 26 NOV 2026–24 DEC 2026) cross-checked with OurAirports runways.csv
// (threshold coordinates, true headings) and published Grand Hyatt coords.
// +X is east, +Z is south, Y up. Origin is the OurAirports ARP.

export const FT = 30;                 // feet per scene unit
export const M_PER_UNIT = 9.144;
export const LAT0 = 32.896801;
export const LON0 = -97.038002;
const DEG = Math.PI / 180;
const M_PER_DEG_LAT = 111132.954;
const M_PER_DEG_LON = 111132.954 * Math.cos(LAT0 * DEG);

export function ll(lat, lon) {
  return {
    x: (lon - LON0) * M_PER_DEG_LON / M_PER_UNIT,
    z: -(lat - LAT0) * M_PER_DEG_LAT / M_PER_UNIT,
  };
}

function seg(nLat, nLon, sLat, sLon, extra = {}) {
  const n = ll(nLat, nLon), s = ll(sLat, sLon);
  const dx = s.x - n.x, dz = s.z - n.z, len = Math.hypot(dx, dz) || 1;
  const ux = dx / len, uz = dz / len;          // north → south
  const px = -uz, pz = ux;                     // 90° (east of course)
  // true heading, degrees clockwise from north (−Z)
  const hdg = (Math.atan2(ux, -uz) + Math.PI * 2) % (Math.PI * 2);
  return {
    xN: n.x, zN: n.z, xS: s.x, zS: s.z,
    ux, uz, px, pz, len, hdg,
    midX: (n.x + s.x) / 2, midZ: (n.z + s.z) / 2,
    ...extra,
  };
}

// Widths and surfaces follow the FAA Chart Supplement / airport diagram,
// not OurAirports (which lists 18L/36R as 150 ft; the FAA says 200 ft CONC).
// Diagonals are the current 9300 / 9000 ft lengths (the Feb 2024 plate Bill
// sent still showed 8500 on the diagonals; 13R and 13L have since been
// published at 9300×150 and 9000×200 with a 627 ft displaced threshold on 13L).
export const RUNWAYS = {
  '17R': seg(32.91569901, -97.0298996, 32.87889862, -97.03009796, {
    name: '17R', rec: '35L', pair: '17R/35L', lenFt: 13400, widFt: 200,
    surface: 'asphalt', alsN: 'malsr', alsS: 'malsr', papiN: 'L', papiS: 'L',
    tdzl: true, rcls: true,
  }),
  '17C': seg(32.91569901, -97.02600098, 32.87889862, -97.02619934, {
    name: '17C', rec: '35C', pair: '17C/35C', lenFt: 13400, widFt: 150,
    surface: 'asphalt', alsN: 'alsf2', alsS: 'alsf2', papiN: 'L', papiS: 'L',
    tdzl: true, rcls: true,
  }),
  '17L': seg(32.89830017089844, -97.00980377197266, 32.875, -97.00990295410156, {
    name: '17L', rec: '35R', pair: '17L/35R', lenFt: 8500, widFt: 150,
    surface: 'concrete', alsN: 'alsf2', alsS: 'alsf2', papiN: 'L', papiS: 'R',
    tdzl: true, rcls: true,
  }),
  '18L': seg(32.915798, -97.050697, 32.879002, -97.050903, {
    name: '18L', rec: '36R', pair: '18L/36R', lenFt: 13401, widFt: 200,
    surface: 'concrete', alsN: 'malsr', alsS: 'malsr', papiN: 'L', papiS: 'L',
    tdzl: true, rcls: true,
  }),
  '18R': seg(32.91579818725586, -97.05460357666016, 32.87900161743164, -97.05480194091797, {
    name: '18R', rec: '36L', pair: '18R/36L', lenFt: 13400, widFt: 150,
    surface: 'asphalt', alsN: 'alsf2', alsS: 'alsf2', papiN: 'L', papiS: 'L',
    tdzl: true, rcls: true,
  }),
  '13R': seg(32.9095993, -97.08309937, 32.89030075, -97.06330109, {
    name: '13R', rec: '31L', pair: '13R/31L', lenFt: 9300, widFt: 150,
    surface: 'concrete', alsN: 'malsr', alsS: 'reil', papiN: 'L', papiS: 'L',
    tdzl: true, rcls: false, diagonal: true,
  }),
  '13L': seg(32.912601470947266, -97.02149963378906, 32.89500045776367, -97.00080108642578, {
    name: '13L', rec: '31R', pair: '13L/31R', lenFt: 9000, widFt: 200,
    surface: 'concrete', alsN: 'reil', alsS: 'malsr', papiN: 'L', papiS: 'L',
    tdzl: false, rcls: false, diagonal: true, dispN: 627 / FT, dispS: 0,
  }),
};

export const RWY_LIST = Object.values(RUNWAYS);

export function rwy(name) {
  return RUNWAYS[name];
}

export function rwyPoint(name, t) {
  const r = RUNWAYS[name];
  return { x: r.xN + r.ux * r.len * t, z: r.zN + r.uz * r.len * t };
}

export function rwyWidth(r) { return r.widFt / FT; }

// International Parkway sits at ~-97.0403 (OSM Energy Plaza / FlixBus stops
// on the parkway, plus the A/B DART-TEXRail stations just north of it), not
// at the ARP lon. Latitudes for A–E follow Bill's figures, cross-checked
// against the FAA plate: A/C/E east of the parkway, B/D west. Terminal E is
// east and south of C (Bill's E lon of -97.0447 would have put it on the
// west with B/D; the official layout has E on the east). X is not taken
// from those longitudes — the previous mid-concourse lons planted the
// horseshoes out on 17R / 18L. applyLayout hugs each landside mouth to the
// parkway curb instead. Hotel: OSM Grand Hyatt 32.897435, -97.044455, then
// re-anchored onto D's landside roof so it travels with the terminal.
export const PARKWAY_LON = -97.0403;
export const PARKWAY_HALF_W = 7;   // matches the 14-unit parkway deck
export const CURB_GAP = 3.2;       // curb road between deck edge and mouth
export const RSA_FT = 250;         // FAA runway safety area, half-width from CL

export const POI = {
  hotel:  { ...ll(32.8974353, -97.0444550), name: 'Grand Hyatt DFW' },
  termA:  { ...ll(32.9055, -97.0366), side: 1,  name: 'A' },
  termB:  { ...ll(32.9045, -97.0447), side: -1, name: 'B' },
  termC:  { ...ll(32.8985, -97.0353), side: 1,  name: 'C' },
  termD:  { ...ll(32.8985, -97.0447), side: -1, name: 'D' },
  termE:  { ...ll(32.8905, -97.0353), side: 1,  name: 'E' },
  twrE:   { ...ll(32.8925, -97.0175), h: 16.2, kind: 'modern', name: 'EAST' },
  twrW:   { ...ll(32.9005, -97.0635), h: 16.2, kind: 'modern', name: 'WEST' },
  twrC:   { ...ll(32.8992, -97.0403), h: 9.4,  kind: 'center', name: 'CENTER' },
  parkwayX: ll(32.896801, PARKWAY_LON).x,
  customs: { ...ll(32.8962, -97.0450), name: 'U.S. CUSTOMS' },
  westFreight: { ...ll(32.9105, -97.0620), name: 'WEST AIR FREIGHT' },
  eastFreight: { ...ll(32.9120, -97.0180), name: 'EAST AIR FREIGHT' },
  westHangars: { ...ll(32.9050, -97.0625), name: 'HANGARS' },
  eastHangar:  { ...ll(32.8885, -97.0185), name: 'HANGAR' },
  corpRamp:    { ...ll(32.9125, -97.0380), name: 'CORPORATE AVIATION RAMP' },
  holdN:       { ...ll(32.9148, -97.0380), name: 'HOLD PAD' },
  holdC:       { ...ll(32.8910, -97.0380), name: 'HOLD PAD AT CENTRAL' },
  holdS:       { ...ll(32.8815, -97.0380), name: 'SOUTH HOLD PAD' },
  fireW:       { ...ll(32.9080, -97.0660), name: 'FIRE STATION #2' },
  fireE:       { ...ll(32.8910, -97.0160), name: 'FIRE STATION #1' },
  fire3:       { ...ll(32.8880, -97.0600), name: 'FIRE STATION #3' },
  fire4:       { ...ll(32.8840, -97.0380), name: 'FIRE STATION #4' },
  deice:       { ...ll(32.8820, -97.0440), name: 'SW DE-ICING AREA' },
};

export const BOUNDS = { x0: -560, x1: 460, z0: -360, z1: 400 };

export function sideRunways(side) {
  // South flow. 17L is reserved for the player; east AI uses 17C.
  if (side > 0) return { dep: RUNWAYS['17C'], land: RUNWAYS['17C'], arr: RUNWAYS['17L'] };
  return { dep: RUNWAYS['18R'], land: RUNWAYS['18L'], arr: RUNWAYS['18L'] };
}

// Write real coordinates into the shared L layout used by terminals,
// Skylink, traffic, and any leftover L.rwy* readers.
export function terminalMouthX(side) {
  return POI.parkwayX + side * (PARKWAY_HALF_W + CURB_GAP);
}

export function applyLayout(L) {
  const map = { A: 'termA', B: 'termB', C: 'termC', D: 'termD', E: 'termE' };
  for (const [k, id] of Object.entries(map)) {
    const p = POI[id];
    // Z from published latitude; X hugged to the parkway so the landside
    // face and curb sit on the street, not out on a runway.
    p.x = terminalMouthX(p.side);
    L.terms[k].x = p.x;
    L.terms[k].z = p.z;
    L.terms[k].side = p.side;
  }
  L.rwyArr = RUNWAYS['17L'].xN;
  L.rwyDep = RUNWAYS['17C'].xN;
  L.zEnd = -RUNWAYS['17C'].zN;
  L.parkwayX = POI.parkwayX;
  // Hotel and customs travel with Terminal D's landside / parkway face.
  const d = L.terms.D;
  POI.hotel.x = d.x + d.side * 8;   // onto D's courtyard / landside roof
  POI.hotel.z = d.z + 1.5;
  POI.customs.x = d.x + 2;
  POI.customs.z = d.z + 22;
  // Center tower in the parkway median, between A and C.
  POI.twrC.x = POI.parkwayX;
  POI.twrC.z = (L.terms.A.z + L.terms.C.z) / 2;
  return L;
}
