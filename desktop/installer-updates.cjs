'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const UPDATE_CHECK_MODES = new Set(['startup', 'manual']);

async function writePendingUpdateCheckChoice(mode, configDir) {
  if (!UPDATE_CHECK_MODES.has(mode)) throw new TypeError('UPDATE_CHECK_MODE');
  if (typeof configDir !== 'string' || !path.isAbsolute(configDir)) {
    throw new TypeError('UPDATE_CHECK_CONFIG_DIR');
  }

  const directory = path.resolve(configDir);
  const destination = path.join(directory, 'update-check-choice.json');
  const temporary = path.join(directory, `.update-check-choice.${process.pid}.${randomUUID()}.tmp`);
  const contents = `${JSON.stringify({ schemaVersion: 1, updateCheckMode: mode })}\n`;

  await fs.mkdir(directory, { recursive: true });
  try {
    await fs.writeFile(temporary, contents, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    await fs.rename(temporary, destination);
  } catch (error) {
    await fs.unlink(temporary).catch(() => {});
    throw error;
  }
  return destination;
}

async function main() {
  const [mode, configDir, ...extra] = process.argv.slice(2);
  if (extra.length !== 0) throw new TypeError('UPDATE_CHECK_ARGUMENTS');
  await writePendingUpdateCheckChoice(mode, configDir);
  process.stdout.write('UPDATE_CHOICE_SAVED\n');
}

if (require.main === module) {
  main().catch(() => {
    process.stderr.write('UPDATE_CHOICE_SETUP_FAILED\n');
    process.exitCode = 1;
  });
}

module.exports = { writePendingUpdateCheckChoice };
