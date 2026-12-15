// Optional Frontier systems. Existing charters have no frontier state and
// continue to use their original daily economy, saves and replay hashes.

export const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'];
export const DISTRICTS = ['Housing', 'Shops', 'Works'];
export const SPECIALTIES = ['Fields', 'Timber', 'River'];
export const RECIPES = ['Flour', 'Planks'];
export const TOOL_COSTS = {
  garden: { coins: 6, wood: 2 }, hens: { coins: 8, wood: 2 },
  rotate: {}, housing: {}, shops: {}, works: {},
};
const ZONES = { housing: 'Housing', shops: 'Shops', works: 'Works' };
export const ROAD_CAPACITY = 3;
const GRANARY_CAPACITY = 20;

export function frontierState(terrain) {
  return {
    districts: terrain.map(() => null),
    timber: terrain.map(t => t === 1 ? 5 : 0),
    wildlife: terrain.map((t, i) => t === 1 && i % 3 !== 0),
    roadLoads: terrain.map(() => 0),
    store: 0,
    merchant: null,
  };
}

export function seasonAt(day) {
  return SEASONS[Math.floor(Math.max(0, day - 1) / 4) % SEASONS.length];
}

export function nearby(state, i, reach) {
  const w = state.grid.w;
  return state.cells.reduce((result, cell, at) => {
    if (cell && Math.max(Math.abs(at % w - i % w), Math.abs(Math.floor(at / w) - Math.floor(i / w))) <= reach) {
      result.push({ cell, at });
    }
    return result;
  }, []);
}

function adjacent(state, i) {
  const w = state.grid.w, x = i % w, y = Math.floor(i / w);
  return [y > 0 ? i - w : -1, x < w - 1 ? i + 1 : -1,
    y < state.grid.h - 1 ? i + w : -1, x > 0 ? i - 1 : -1].filter(at => at >= 0);
}

export function frontierPlacementError(state, i, tool) {
  const cell = state.cells[i];
  if (tool === 'rotate') return cell?.type === 'farm' ? null : 'frontier-farm-only';
  if (tool === 'garden' || tool === 'hens') {
    if (cell?.type !== 'house') return 'frontier-house-only';
    if (cell.backyard === tool) return 'frontier-already';
    return null;
  }
  if ([3, 4].includes(state.terrain[i])) return 'terrain';
  return state.frontier.districts[i] === ZONES[tool] ? 'frontier-already' : null;
}

export function applyFrontierTool(state, i, tool) {
  const cell = state.cells[i];
  if (tool === 'garden' || tool === 'hens') {
    cell.backyard = tool;
  } else if (tool === 'rotate') {
    cell.crop = cell.crop === 'Beans' ? 'Grain' : 'Beans';
    cell.fertility = Math.min(100, (cell.fertility ?? 100) + 30);
    cell.fallow = 1;
  } else {
    state.frontier.districts[i] = ZONES[tool];
  }
}

export function capacity(state, cell) {
  if (!state.frontier || !cell.residents) return 4;
  // The fourth bed is the shared nursery. Households with two or more
  // children need it available rather than accepting another adult.
  return cell.residents.filter(age => age < 4).length >= 2 ? 3 : 4;
}

export function ageHousehold(state, cell, happy, shortage) {
  cell.residents = (cell.residents ?? Array(cell.pop || 0).fill(6))
    .map(age => age + 1).filter(age => age < 24);
  if ((happy < 0.34 || shortage) && cell.residents.length) {
    cell.residents.shift();
  } else if (happy >= 0.66 && !shortage && cell.residents.length < capacity(state, cell)) {
    const adults = cell.residents.filter(age => age >= 4 && age < 18).length;
    if (adults >= 2 && state.tick % 3 === 0) cell.residents.push(0);
    else if (adults < 2 || state.tick % 3 === 1) cell.residents.push(4);
  }
  cell.pop = cell.residents.length;
}

export function frontierHappiness(state, i) {
  const neighbors = nearby(state, i, 2);
  const district = state.frontier.districts[i];
  const shops = neighbors.some(({ cell, at }) => cell.type === 'market' && state.frontier.districts[at] !== 'Works');
  const works = neighbors.some(({ cell, at }) => cell.type === 'workshop' || state.frontier.districts[at] === 'Works');
  const guarded = nearby(state, i, 3).some(({ cell }) => cell.type === 'watch');
  const districtBonus = district === 'Housing' ? 0.08 : district === 'Works' ? -0.1 : 0;
  return { guarded, adjustment: districtBonus + (shops ? 0.06 : 0) - (works ? 0.12 : 0) - (guarded ? 0 : 0.17) };
}

// Pass only through roads. Search capacity first and then an unrestricted
// path, so adding a road can route later deliveries around a bottleneck.
function roadPath(state, start, limit) {
  const seen = new Set([start]);
  const queue = [[start, []]];
  for (let q = 0; q < queue.length; q++) {
    const [at, path] = queue[q];
    for (const next of adjacent(state, at)) {
      if (state.cells[next]?.type === 'hall') return path;
      if (seen.has(next) || state.cells[next]?.type !== 'road') continue;
      if (limit && state.frontier.roadLoads[next] >= ROAD_CAPACITY) continue;
      seen.add(next);
      queue.push([next, [...path, next]]);
    }
  }
  return null;
}

function deliveryRate(state, i) {
  const free = roadPath(state, i, true);
  const path = free || roadPath(state, i, false);
  if (!path) return 0;
  for (const at of path) state.frontier.roadLoads[at]++;
  return free ? 1 : 0.5;
}

function harvestForest(state, i) {
  const trees = adjacent(state, i).filter(at => state.frontier.timber[at] > 0 && state.terrain[at] === 1);
  if (!trees.length) return { wood: 0, food: 0 };
  const at = trees.sort((a, b) => state.frontier.timber[b] - state.frontier.timber[a] || a - b)[0];
  const forage = state.frontier.wildlife[at] ? 1 : 0;
  if (--state.frontier.timber[at] === 0) {
    state.terrain[at] = 0;
    if (state.frontier.wildlife[at]) {
      state.frontier.wildlife[at] = false;
      const refuge = state.terrain.findIndex((terrain, tile) => terrain === 1 && !state.frontier.wildlife[tile] &&
        Math.max(Math.abs(tile % state.grid.w - at % state.grid.w),
          Math.abs(Math.floor(tile / state.grid.w) - Math.floor(at / state.grid.w))) <= 3);
      if (refuge >= 0) state.frontier.wildlife[refuge] = true;
    }
  }
  return { wood: Math.min(4, 1 + trees.length), food: forage };
}

export function clearFrontierForest(state, i) {
  if (!state.frontier || !state.frontier.timber[i]) return;
  state.frontier.timber[i] = 0;
  if (!state.frontier.wildlife[i]) return;
  state.frontier.wildlife[i] = false;
  const refuge = adjacent(state, i).find(at => state.terrain[at] === 1 && !state.frontier.wildlife[at]);
  if (refuge !== undefined) state.frontier.wildlife[refuge] = true;
}

export function merchantAvailable(state) {
  return state.cells.some((cell, i) => cell?.type === 'market' && roadPath(state, i, false));
}

export function updateMerchant(state) {
  if (state.frontier.merchant?.expires < state.tick) state.frontier.merchant = null;
  if (state.tick % 6 !== 1 || !merchantAvailable(state)) return;
  const res = ['food', 'wood', 'planks', 'flour'][Math.floor(state.tick / 6) % 4];
  state.frontier.merchant = { res, amount: 5, price: 12, expires: state.tick + 2 };
}

export function buyImport(state) {
  const offer = state.frontier?.merchant;
  if (!offer || offer.expires < state.tick || !merchantAvailable(state)) return 'frontier-no-merchant';
  if (state.resources.coins < offer.price) return 'insufficient-funds';
  return null;
}

export function produceFrontier(state) {
  const season = seasonAt(state.tick);
  state.frontier.roadLoads.fill(0);
  let food = 0, wood = 0, taxes = 0;
  const outposts = state.cells.flatMap((cell, i) => cell?.type === 'outpost' && roadPath(state, i, false)
    ? [{ i, specialty: cell.specialty ?? 'Fields' }] : []);
  for (let i = 0; i < state.cells.length; i++) {
    const cell = state.cells[i];
    if (!cell) continue;
    const district = state.frontier.districts[i];
    const neighbors = nearby(state, i, 3);
    const hamlets = outposts.filter(post => neighbors.some(({ at }) => at === post.i));
    if (cell.type === 'house') {
      if (cell.pop > 1) deliveryRate(state, i);
      if (cell.backyard === 'garden' && season !== 'Winter') food += 1;
      if (cell.backyard === 'hens' && state.tick % 2 === 0) food += 2;
    } else if (cell.type === 'farm') {
      const water = adjacent(state, i).some(at => state.terrain[at] === 3);
      const fertility = cell.fertility ?? 100;
      cell.fertility = Math.max(10, fertility - (cell.crop === 'Beans' ? 5 : 10));
      if (cell.fallow) { cell.fallow--; continue; }
      let crop = (cell.crop === 'Beans' ? 3 : 4) + Number(water)
        + Number(hamlets.some(post => post.specialty === 'Fields'))
        + Number(water && hamlets.some(post => post.specialty === 'River'));
      if (season === 'Winter') crop = Math.max(0, crop - 3);
      if (season === 'Summer' && !water) crop = Math.max(0, crop - 2);
      food += Math.floor(crop * fertility / 100 * deliveryRate(state, i));
    } else if (cell.type === 'lumber') {
      const rate = deliveryRate(state, i);
      if (!rate) continue;
      const harvest = harvestForest(state, i);
      wood += Math.floor((harvest.wood + Number(harvest.wood > 0 && hamlets.some(post => post.specialty === 'Timber'))) * rate);
      food += Math.floor(harvest.food * rate);
    } else if (cell.type === 'market') {
      const favorable = district === 'Shops' && neighbors.some(({ cell: other }) => other.type === 'house');
      taxes += Math.floor(deliveryRate(state, i) * (neighbors.filter(({ cell: other }) => other.type === 'house').length * 2 + (favorable ? 2 : 0)));
    }
  }
  state.resources.food += food;
  state.resources.wood += wood;
  state.resources.coins += taxes;
  for (let i = 0; i < state.cells.length; i++) {
    const cell = state.cells[i];
    if (cell?.type !== 'workshop' || !deliveryRate(state, i)) continue;
    const [input, output] = cell.recipe === 'Planks' ? ['wood', 'planks'] : ['food', 'flour'];
    if (state.resources[input] < (input === 'food' ? 5 : 2)) continue;
    state.resources[input] -= 2;
    state.resources[output] += state.frontier.districts[i] === 'Works' ? 2 : 1;
  }
  return { food, wood, taxes };
}

export function handleGranaries(state, consumption) {
  const capacity = state.cells.filter((cell, i) => cell?.type === 'granary' && roadPath(state, i, false)).length * GRANARY_CAPACITY;
  const season = seasonAt(state.tick);
  state.frontier.store = Math.min(state.frontier.store, capacity);
  if (season === 'Winter' || state.resources.food < consumption) {
    const supplied = Math.min(state.frontier.store, Math.max(0, consumption - state.resources.food));
    state.frontier.store -= supplied;
    state.resources.food += supplied;
  } else {
    const deposited = Math.min(3, Math.max(0, state.resources.food - consumption - 5), capacity - state.frontier.store);
    state.frontier.store += deposited;
    state.resources.food -= deposited;
  }
}
