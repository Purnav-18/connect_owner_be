const pincodePkg = require('@optiwari.india/pincode-india');

const PLACEHOLDER_VALUES = new Set(['', 'na', 'n.a', 'n.a.', 'null', 'none', '-', 'not available']);

const STATE_ALIASES = new Map([
  ['andaman & nicobar islands', 'Andaman & Nicobar Islands'],
  ['andaman and nicobar islands', 'Andaman & Nicobar Islands'],
  ['chattisgarh', 'Chhattisgarh'],
  ['chhattisgarh', 'Chhattisgarh'],
  ['dadra & nagar haveli', 'Dadra & Nagar Haveli'],
  ['dadra and nagar haveli', 'Dadra & Nagar Haveli'],
  ['daman & diu', 'Daman & Diu'],
  ['daman and diu', 'Daman & Diu'],
  ['nct of delhi', 'Delhi'],
  ['new delhi', 'Delhi'],
  ['delhi', 'Delhi'],
  ['jammu & kashmir', 'Jammu & Kashmir'],
  ['jammu and kashmir', 'Jammu & Kashmir'],
  ['orissa', 'Odisha'],
  ['odisha', 'Odisha'],
  ['pondicherry', 'Puducherry'],
  ['puducherry', 'Puducherry'],
  ['uttaranchal', 'Uttarakhand'],
  ['uttarakhand', 'Uttarakhand'],
]);

const REMOTE_CACHE_MAX = 2000;
const remotePincodeCache = new Map();
let cachedIndex = null;

function isPlaceholder(value) {
  if (typeof value !== 'string') {
    return true;
  }
  return PLACEHOLDER_VALUES.has(value.trim().toLowerCase());
}

function toTitleCase(value) {
  return value
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((word) => {
      if (word === '&') {
        return '&';
      }
      if (/^\(.+\)$/.test(word)) {
        const inner = word.slice(1, -1);
        return `(${inner.charAt(0).toUpperCase()}${inner.slice(1).toLowerCase()})`;
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

function normalizeStateName(rawState) {
  if (isPlaceholder(rawState)) {
    return '';
  }
  const cleaned = rawState.trim().replace(/\s+/g, ' ');
  const alias = STATE_ALIASES.get(cleaned.toLowerCase());
  return alias || toTitleCase(cleaned);
}

function normalizePlaceName(rawValue) {
  if (isPlaceholder(rawValue)) {
    return '';
  }
  const cleaned = rawValue.trim().replace(/\s+/g, ' ');
  // Preserve already mixed-case names, only fix ALL CAPS or all lowercase strings
  if (cleaned === cleaned.toUpperCase() || cleaned === cleaned.toLowerCase()) {
    return toTitleCase(cleaned);
  }
  return cleaned;
}

function buildLocationIndex() {
  if (cachedIndex) {
    return cachedIndex;
  }

  const stateDistrictsMap = new Map();
  const districtRecords = new Map();

  for (const pincode of pincodePkg.getAllPincodes()) {
    const entry = pincodePkg.getPincodeData(pincode);
    if (!entry) {
      continue;
    }

    const state = normalizeStateName(entry.state);
    const district = normalizePlaceName(entry.district);
    if (!state || !district) {
      continue;
    }

    const taluka = normalizePlaceName(entry.taluk);

    if (!stateDistrictsMap.has(state)) {
      stateDistrictsMap.set(state, new Set());
    }
    stateDistrictsMap.get(state).add(district);

    const districtKey = `${state.toLowerCase()}::${district.toLowerCase()}`;
    if (!districtRecords.has(districtKey)) {
      districtRecords.set(districtKey, {
        state,
        district,
        talukas: new Set(),
        pincodes: new Set(),
        pincodesByTaluka: new Map(),
      });
    }

    const rec = districtRecords.get(districtKey);
    rec.pincodes.add(String(pincode));
    if (taluka) {
      rec.talukas.add(taluka);
      if (!rec.pincodesByTaluka.has(taluka)) {
        rec.pincodesByTaluka.set(taluka, new Set());
      }
      rec.pincodesByTaluka.get(taluka).add(String(pincode));
    }
  }

  const states = Array.from(stateDistrictsMap.keys()).sort((a, b) => a.localeCompare(b));
  const districtsByState = {};
  const allDistricts = [];
  const districtsByLowerName = new Map();

  for (const state of states) {
    const list = Array.from(stateDistrictsMap.get(state)).sort((a, b) => a.localeCompare(b));
    districtsByState[state] = list;
    for (const district of list) {
      allDistricts.push({ district, state });
      const lower = district.toLowerCase();
      if (!districtsByLowerName.has(lower)) {
        districtsByLowerName.set(lower, []);
      }
      districtsByLowerName.get(lower).push({ district, state });
    }
  }

  allDistricts.sort((a, b) => a.district.localeCompare(b.district));

  cachedIndex = {
    states,
    districtsByState,
    allDistricts,
    districtRecords,
    districtsByLowerName,
  };

  return cachedIndex;
}

function getCatalog() {
  const index = buildLocationIndex();
  return {
    states: index.states,
    districtsByState: index.districtsByState,
    allDistricts: index.allDistricts,
  };
}

function getDistrictDetails(rawDistrict, rawState = '') {
  const index = buildLocationIndex();
  const districtQuery = typeof rawDistrict === 'string' ? rawDistrict.trim() : '';
  const stateQuery = normalizeStateName(rawState);
  if (!districtQuery) {
    return null;
  }

  let record = null;
  if (stateQuery) {
    record = index.districtRecords.get(
      `${stateQuery.toLowerCase()}::${districtQuery.toLowerCase()}`,
    );
  }

  if (!record) {
    const matches = index.districtsByLowerName.get(districtQuery.toLowerCase());
    if (matches && matches.length > 0) {
      const firstMatch = matches[0];
      record = index.districtRecords.get(
        `${firstMatch.state.toLowerCase()}::${firstMatch.district.toLowerCase()}`,
      );
    }
  }

  if (!record) {
    return {
      state: stateQuery || '',
      district: normalizePlaceName(districtQuery),
      talukas: [],
      pincodes: [],
      pincodesByTaluka: {},
    };
  }

  const talukas = Array.from(record.talukas).sort((a, b) => a.localeCompare(b));
  const pincodes = Array.from(record.pincodes).sort((a, b) => a.localeCompare(b));
  const pincodesByTaluka = {};
  for (const taluka of talukas) {
    pincodesByTaluka[taluka] = Array.from(record.pincodesByTaluka.get(taluka) || []).sort(
      (a, b) => a.localeCompare(b),
    );
  }

  return {
    state: record.state,
    district: record.district,
    talukas,
    pincodes,
    pincodesByTaluka,
  };
}

function setRemoteCache(pincode, value) {
  if (remotePincodeCache.size >= REMOTE_CACHE_MAX) {
    const oldestKey = remotePincodeCache.keys().next().value;
    if (oldestKey) {
      remotePincodeCache.delete(oldestKey);
    }
  }
  remotePincodeCache.set(pincode, value);
}

async function fetchRemotePincode(pincode) {
  if (remotePincodeCache.has(pincode)) {
    return remotePincodeCache.get(pincode);
  }

  try {
    const response = await fetch(`https://api.postalpincode.in/pincode/${pincode}`, {
      signal: AbortSignal.timeout(4000),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      return null;
    }
    const payload = await response.json();
    const first = Array.isArray(payload) ? payload[0] : null;
    const offices =
      first?.Status === 'Success' && Array.isArray(first.PostOffice) ? first.PostOffice : [];
    if (offices.length === 0) {
      return null;
    }

    const firstValid = offices.find(
      (office) => !isPlaceholder(office?.State) && !isPlaceholder(office?.District),
    );
    if (!firstValid) {
      return null;
    }

    const state = normalizeStateName(firstValid.State);
    const district = normalizePlaceName(firstValid.District);
    const talukasFromRemote = Array.from(
      new Set(
        offices
          .map((office) => normalizePlaceName(office?.Block))
          .filter(Boolean),
      ),
    ).sort((a, b) => a.localeCompare(b));

    const result = {
      pincode,
      state,
      district,
      taluka: talukasFromRemote[0] || '',
      talukas: talukasFromRemote,
      postOffices: offices.map((office) => String(office?.Name || '').trim()).filter(Boolean),
    };
    setRemoteCache(pincode, result);
    return result;
  } catch {
    return null;
  }
}

async function lookupPincode(rawPincode) {
  const pincode = typeof rawPincode === 'string' ? rawPincode.trim() : '';
  if (!/^\d{6}$/.test(pincode)) {
    return { error: 'PIN code must be 6 digits.' };
  }

  const index = buildLocationIndex();
  const offline = pincodePkg.getPincodeData(pincode);
  let state = normalizeStateName(offline?.state);
  let district = normalizePlaceName(offline?.district);
  let taluka = normalizePlaceName(offline?.taluk);
  let postOffices = Array.isArray(offline?.po)
    ? offline.po.map((name) => String(name || '').trim()).filter(Boolean)
    : [];
  let extraTalukas = [];

  if (!state || !district || !taluka) {
    const remote = await fetchRemotePincode(pincode);
    if (remote) {
      state = state || remote.state;
      district = district || remote.district;
      taluka = taluka || remote.taluka;
      extraTalukas = remote.talukas || [];
      if (postOffices.length === 0) {
        postOffices = remote.postOffices;
      }
    }
  }

  if (!state || !district) {
    return null;
  }

  const districtDetails = getDistrictDetails(district, state);
  const canonicalState = districtDetails?.state || state;
  const canonicalDistrict = districtDetails?.district || district;
  const districtsInState = index.districtsByState[canonicalState] || [canonicalDistrict];
  const talukasSet = new Set([
    ...(districtDetails?.talukas || []),
    ...extraTalukas,
    ...(taluka ? [taluka] : []),
  ]);
  const talukasInDistrict = Array.from(talukasSet).sort((a, b) => a.localeCompare(b));

  return {
    pincode,
    state: canonicalState,
    district: canonicalDistrict,
    taluka,
    districtsInState,
    talukasInDistrict,
    pincodesInDistrict: districtDetails?.pincodes || [pincode],
    pincodesByTaluka: districtDetails?.pincodesByTaluka || {},
    postOffices,
  };
}

module.exports = {
  getCatalog,
  getDistrictDetails,
  lookupPincode,
  normalizePlaceName,
  normalizeStateName,
};
