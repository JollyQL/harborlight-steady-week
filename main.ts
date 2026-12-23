// Harborlight Steady Week — sandbox entrypoint for predicted-stocks-week-01.
// The live trading bot (bot.mjs) runs on the entrant's own machine against
// predicted.gg's paper markets. This offline sandbox program only has to hand
// the bind-by-receipt file to the scorer: it copies PREDICTED.json from the
// repository root (/bot) to /output/PREDICTED.json, byte for byte, after a
// sanity check that the file really is our bind receipt.

import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const BOT_DIR = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const HANDLE = 'harborlight-steady-week';

const source = join(BOT_DIR, 'PREDICTED.json');
const raw = readFileSync(source, 'utf8');
const bind = JSON.parse(raw) as { handle?: string; order?: unknown; receipt?: unknown };
if (bind.handle !== HANDLE || !bind.order || !bind.receipt) {
  console.error(`PREDICTED.json is not the bind receipt for ${HANDLE}`);
  process.exit(1);
}

mkdirSync(OUTPUT_DIR, { recursive: true });
copyFileSync(source, join(OUTPUT_DIR, 'PREDICTED.json'));
console.log(`copied bind receipt for ${HANDLE} (${raw.length} bytes)`);
