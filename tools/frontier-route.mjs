import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { materialize, practiceContent } from '../js/content.js';
import { apply, createGame, frontierOpening, neighbors4, placementError } from '../js/rules.js';

export function planFrontier() {
  const content = materialize(practiceContent('frontier'));
  let state = createGame(content);
  const place = (tool, tile) => {
    const [x, y] = tile;
    const result = apply(state, { type: 'place', building: tool, x, y });
    if (!result.ok) throw new Error(`${tool} at ${x},${y}: ${result.reason}`);
    state = result.state;
  };
  const openings = ['road', 'house'].map(tool => {
    const opening = frontierOpening(state);
    if (opening?.building !== tool) throw new Error(`No legal Frontier opening for ${tool}`);
    place(tool, [opening.x, opening.y]);
    return opening;
  });
  const { x, y } = content.hall;
  const near = neighbors4(state, x, y);
  const moves = ['well', 'watch', 'granary'].map(tool => {
    const tile = near.find(([x, y]) => !placementError(state, x, y, tool));
    if (!tile) throw new Error(`No legal Frontier starter tile for ${tool}`);
    place(tool, tile);
    return [tool, tile];
  });
  const home = openings[1];
  return { content, openings, moves, house: [home.x, home.y] };
}

export function mapPoint(content, [x, y], width, height) {
  const a = x - (content.grid.w - 1) / 2, b = y - (content.grid.h - 1) / 2;
  const sp = Math.sin(0.95), cp = Math.cos(0.95), ground = 0.01;
  const focal = height / (2 * Math.tan(24 * Math.PI / 180));
  const distance = (content.grid.w * 1.25 + 5) * Math.max(1, (height / width) ** 0.72);
  const depth = distance - (a + b) * Math.SQRT1_2 * sp - ground * cp;
  return [Math.round(width / 2 + focal * (a - b) * Math.SQRT1_2 / depth),
    Math.round(height / 2 - focal * (ground * sp - (a + b) * Math.SQRT1_2 * cp) / depth)];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = process.argv[2];
  if (!path) throw new Error('Pass the generated native play filename.');
  const { content, moves, house } = planFrontier();
  const names = { well: 'Well', watch: 'Watch Post', granary: 'Granary' };
  const touch = tile => 'touch ' + mapPoint(content, tile, 390, 844).join(' ');
  const route = [
    '# viewport 390x844@2', 'ready', 'until 600 Daily Trail', 'frames 20', 'touch =Practice',
    'until 300 Start Frontier Charter', 'touch =Start Frontier Charter',
    'until 400 Day 0 / 56', 'expect Resume time', 'save frontier-opening',
    'touch Village Hall → Road', 'until 300 Road → House', 'touch Road → House', 'until 300 Resume time ▶',
    'frames 35',
    ...moves.flatMap(([key, tile]) => [`touch ${names[key]} (`, 'frames 8', touch(tile), 'frames 14']),
    'touch Inspect,', 'frames 10', touch(house), 'until 180 ✅ Patrol',
    'touch =Garden', 'until 180 Garden', 'expect Children:', 'save frontier-home',
    'touch Toggle inspector panel', 'frames 10', 'touch =Resume time', 'frames 10', 'touch =Speed 1',
    'until 1500 Summer', 'expect Stored food:', 'save frontier-season', '',
  ];
  writeFileSync(path, route.join('\n'));
}
