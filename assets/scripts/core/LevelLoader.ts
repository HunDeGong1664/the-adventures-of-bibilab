import {
  GRID_HEIGHT,
  GRID_WIDTH,
  LevelData,
  LevelFile,
  StoneSpawn,
  TileType,
  cellKey,
  defaultMaterial,
  inBounds,
  tileIndex,
} from './LevelTypes';

const TILE_CHARS: Record<string, TileType> = {
  '.': 'empty',
  '#': 'ground',
  V: 'pit',
  X: 'wall',
  E: 'exit',
  P: 'empty',
  S: 'empty',
  I: 'empty',
  B: 'empty',
};

const SOURCES = new Set(['original-port', 'mechanism-sample', 'product-data']);
const MATERIALS = new Set(['normal', 'ice', 'bounce']);

export class LevelValidationError extends Error {
  constructor(levelId: string, message: string) {
    super(`[level:${levelId}] ${message}`);
    this.name = 'LevelValidationError';
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requirePoint(
  value: unknown,
  levelId: string,
  label: string,
): { x: number; y: number } {
  if (!isObject(value) || !Number.isInteger(value.x) || !Number.isInteger(value.y)) {
    throw new LevelValidationError(levelId, `${label} must be an integer {x,y}`);
  }
  const x = value.x as number;
  const y = value.y as number;
  if (!inBounds(x, y)) {
    throw new LevelValidationError(levelId, `${label} (${x},${y}) is outside 20×12`);
  }
  return { x, y };
}

/**
 * Validates and normalizes product-authored JSON before any game state is created.
 * No procedural fallback levels are generated here.
 */
export function normalizeLevel(input: unknown): LevelData {
  if (!isObject(input)) throw new Error('Level must be a JSON object');
  const id = typeof input.id === 'string' && input.id ? input.id : '<missing-id>';
  if (input.schemaVersion !== 1) {
    throw new LevelValidationError(id, 'schemaVersion must be 1');
  }
  if (typeof input.name !== 'string' || !input.name) {
    throw new LevelValidationError(id, 'name is required');
  }
  if (input.width !== GRID_WIDTH || input.height !== GRID_HEIGHT) {
    throw new LevelValidationError(id, `width/height must be ${GRID_WIDTH}×${GRID_HEIGHT}`);
  }
  if (!SOURCES.has(String(input.source))) {
    throw new LevelValidationError(id, 'source must be original-port, mechanism-sample or product-data');
  }
  const metadata = input.metadata;
  if (input.source === 'original-port' && (!isObject(metadata) || !metadata.originalLevelId)) {
    throw new LevelValidationError(id, 'original-port requires metadata.originalLevelId');
  }
  if (input.objective !== undefined && isObject(input.objective)) {
    const type = input.objective.type;
    if (type !== undefined && type !== 'fill-pits-and-exit' && type !== 'exit-only') {
      throw new LevelValidationError(id, `unsupported objective.type: ${String(type)}`);
    }
  }

  const rows = input.rows;
  const tiles = new Array<TileType>(GRID_WIDTH * GRID_HEIGHT).fill('empty');
  let rowPlayer: { x: number; y: number } | undefined;
  let rowExit: { x: number; y: number } | undefined;
  const rowStones: StoneSpawn[] = [];
  const occupiedRows = new Set<string>();

  if (rows !== undefined) {
    if (!Array.isArray(rows) || rows.length !== GRID_HEIGHT) {
      throw new LevelValidationError(id, `rows must contain exactly ${GRID_HEIGHT} strings`);
    }
    rows.forEach((rowValue, rowIndex) => {
      if (typeof rowValue !== 'string') {
        throw new LevelValidationError(id, `row ${rowIndex} (grid line ${rowIndex + 1}) must be a string; actual type=${typeof rowValue}`);
      }
      const row = rowValue;
      if (row.length !== GRID_WIDTH) {
        const preview = JSON.stringify(row.slice(0, 40));
        const codeList: number[] = [];
        for (let index = 0; index < Math.min(row.length, 24); index++) codeList.push(row.charCodeAt(index));
        const codes = codeList.join(',');
        throw new LevelValidationError(
          id,
          `row ${rowIndex} (grid line ${rowIndex + 1}) must contain exactly ${GRID_WIDTH} characters; `
          + `actual length=${row.length}; preview=${preview}; charCodes=${codes}`,
        );
      }
      for (let x = 0; x < GRID_WIDTH; x++) {
        const char = row.charAt(x);
        const type = TILE_CHARS[char];
        if (!type) throw new LevelValidationError(id, `unknown row character "${char}" at row ${rowIndex}, x=${x}`);
        const y = GRID_HEIGHT - 1 - rowIndex;
        tiles[tileIndex(x, y)] = type;
        if (char === 'P') rowPlayer = { x, y };
        if (char === 'E') rowExit = { x, y };
        if (char === 'S' || char === 'I' || char === 'B') {
          rowStones.push({
            id: `row-stone-${x}-${y}`,
            x,
            y,
            material: char === 'I' ? 'ice' : char === 'B' ? 'bounce' : 'normal',
          });
        }
        if (type === 'ground' || type === 'wall' || type === 'pit' || type === 'exit') {
          occupiedRows.add(cellKey(x, y));
        }
      }
    });
  }

  if (input.tiles !== undefined) {
    if (!Array.isArray(input.tiles)) throw new LevelValidationError(id, 'tiles must be an array');
    for (const entry of input.tiles) {
      if (!isObject(entry)) throw new LevelValidationError(id, 'tile entries must be objects');
      const { x, y } = requirePoint(entry, id, 'tile');
      const type = entry.type;
      if (type !== 'empty' && type !== 'ground' && type !== 'pit' && type !== 'wall' && type !== 'exit') {
        throw new LevelValidationError(id, `invalid tile type at (${x},${y})`);
      }
      tiles[tileIndex(x, y)] = type;
      if (type !== 'empty') occupiedRows.add(cellKey(x, y));
      else occupiedRows.delete(cellKey(x, y));
    }
  }

  if (rows === undefined && input.tiles === undefined) {
    throw new LevelValidationError(id, 'either rows or tiles is required');
  }

  const player = input.player === undefined ? rowPlayer : requirePoint(input.player, id, 'player');
  const exit = input.exit === undefined ? rowExit : requirePoint(input.exit, id, 'exit');
  if (!player) throw new LevelValidationError(id, 'player is required (or put P in rows)');
  if (!exit) throw new LevelValidationError(id, 'exit is required (or put E in rows)');

  const explicitStones: StoneSpawn[] = [];
  if (input.stones !== undefined) {
    if (!Array.isArray(input.stones)) throw new LevelValidationError(id, 'stones must be an array');
    input.stones.forEach((entry, index) => {
      if (!isObject(entry)) throw new LevelValidationError(id, `stones[${index}] must be an object`);
      const point = requirePoint(entry, id, `stones[${index}]`);
      const stoneId = typeof entry.id === 'string' && entry.id ? entry.id : `stone-${index + 1}`;
      const material = entry.material === undefined ? 'normal' : entry.material;
      if (typeof material !== 'string' || !MATERIALS.has(material)) {
        throw new LevelValidationError(id, `stone ${stoneId} has invalid material`);
      }
      if (entry.awake !== undefined && typeof entry.awake !== 'boolean') {
        throw new LevelValidationError(id, `stone ${stoneId}.awake must be boolean`);
      }
      explicitStones.push({
        id: stoneId,
        ...point,
        material: material as StoneSpawn['material'],
        awake: entry.awake as boolean | undefined,
      });
    });
  }

  const stones = [...rowStones, ...explicitStones];
  const stoneCells = new Set<string>();
  const stoneIds = new Set<string>();
  for (const stone of stones) {
    const key = cellKey(stone.x, stone.y);
    if (stoneIds.has(stone.id)) throw new LevelValidationError(id, `duplicate stone id ${stone.id}`);
    if (stoneCells.has(key)) throw new LevelValidationError(id, `multiple stones at ${key}`);
    if (occupiedRows.has(key) && tiles[tileIndex(stone.x, stone.y)] !== 'exit') {
      throw new LevelValidationError(id, `stone ${stone.id} overlaps solid/pit tile ${key}`);
    }
    stoneIds.add(stone.id);
    stoneCells.add(key);
  }

  for (const [label, point] of [['player', player], ['exit', exit]] as const) {
    const index = tileIndex(point.x, point.y);
    const type = tiles[index];
    if (type === 'ground' || type === 'wall') {
      throw new LevelValidationError(id, `${label} overlaps ${type} at ${cellKey(point.x, point.y)}`);
    }
    // Product v0.5 permits a stone to occupy an air exit initially; the exit
    // becomes reachable after the stone is pushed/hit away. Player overlap is
    // always invalid. Do not relocate either point to make validation pass.
    if (label === 'player' && stoneCells.has(cellKey(point.x, point.y))) {
      throw new LevelValidationError(id, 'player overlaps a stone');
    }
  }
  if (tiles[tileIndex(exit.x, exit.y)] !== 'exit') {
    tiles[tileIndex(exit.x, exit.y)] = 'exit';
  }

  if (input.parOps !== undefined && (!Number.isInteger(input.parOps) || (input.parOps as number) < 0)) {
    throw new LevelValidationError(id, 'parOps must be a non-negative integer');
  }
  if (input.limitSteps !== undefined && input.limitSteps !== null
    && (!Number.isInteger(input.limitSteps) || (input.limitSteps as number) < 0)) {
    throw new LevelValidationError(id, 'limitSteps must be null or a non-negative integer');
  }
  if (input.targetType !== undefined && typeof input.targetType !== 'string') {
    throw new LevelValidationError(id, 'targetType must be a string');
  }

  const hints = input.hints;
  if (hints !== undefined && (!Array.isArray(hints) || hints.some((hint) => typeof hint !== 'string'))) {
    throw new LevelValidationError(id, 'hints must be a string array');
  }

  const sparseTiles: NonNullable<LevelData['tiles']> = [];
  tiles.forEach((type, index) => {
    if (type !== 'empty') sparseTiles.push({ x: index % GRID_WIDTH, y: Math.floor(index / GRID_WIDTH), type });
  });

  return {
    schemaVersion: 1,
    id,
    name: input.name,
    source: input.source as LevelData['source'],
    width: GRID_WIDTH,
    height: GRID_HEIGHT,
    rows: rows as string[] | undefined,
    tiles: sparseTiles,
    grid: tiles,
    player,
    exit,
    stones: stones.map((stone) => ({ ...stone, material: defaultMaterial(stone.material) })),
    objective: {
      type: (isObject(input.objective) ? input.objective.type as import('./LevelTypes').ObjectiveType | undefined : undefined)
        ?? 'fill-pits-and-exit',
    },
    parOps: input.parOps as number | undefined,
    limitSteps: input.limitSteps as number | null | undefined,
    targetType: input.targetType as string | undefined,
    hints: hints as string[] | undefined,
    metadata: input.metadata as LevelData['metadata'],
  };
}

export function normalizeLevelFile(input: unknown, sourceName = 'level file'): LevelData[] {
  if (!isObject(input) || input.schemaVersion !== 1 || !Array.isArray(input.levels)) {
    throw new Error(`${sourceName}: expected {schemaVersion:1, levels:[]}`);
  }
  const levels = input.levels.map(normalizeLevel);
  const ids = new Set<string>();
  for (const level of levels) {
    if (ids.has(level.id)) throw new LevelValidationError(level.id, 'duplicate level id in file');
    ids.add(level.id);
  }
  return levels;
}

export function parseLevelFileJson(text: string, sourceName?: string): LevelData[] {
  let input: unknown;
  try {
    input = JSON.parse(text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text);
  } catch (error) {
    throw new Error(`${sourceName ?? 'level file'}: invalid JSON: ${(error as Error).message}`);
  }
  return normalizeLevelFile(input, sourceName);
}

export function emptyLevelFile(): LevelFile {
  return { schemaVersion: 1, levels: [] };
}
