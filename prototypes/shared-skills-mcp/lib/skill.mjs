import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

export const SKILL_FILENAME = 'SKILL.md';
export const NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

export function parseFrontmatter(text) {
  const normalised = text.replace(/\r\n/g, '\n');
  if (!normalised.startsWith('---\n')) {
    return { attrs: {}, body: normalised.trim(), raw: normalised };
  }
  const end = normalised.indexOf('\n---', 4);
  if (end === -1) {
    return { attrs: {}, body: normalised.trim(), raw: normalised };
  }
  const header = normalised.slice(4, end);
  const after = normalised.slice(end + 4);
  const attrs = {};
  for (const line of header.split('\n')) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    attrs[match[1]] = value;
  }
  return { attrs, body: after.trim(), raw: normalised };
}

export function assertSkillName(name) {
  if (typeof name !== 'string' || !NAME_PATTERN.test(name) || name.includes('..')) {
    throw new Error(`invalid skill name: ${JSON.stringify(name)}`);
  }
  return name;
}

function deriveName(filePath) {
  return path.basename(path.dirname(filePath)) === '.'
    ? path.basename(filePath, path.extname(filePath))
    : path.basename(path.dirname(filePath));
}

function firstLine(text) {
  const line = text
    .split('\n')
    .map((value) => value.trim())
    .find((value) => value.length > 0 && !value.startsWith('#'));
  return line || 'Shared instructions served as an MCP skill';
}

export async function readSkillFile(filePath, overrides = {}) {
  const raw = await readFile(filePath, 'utf8');
  const parsed = parseFrontmatter(raw);
  const name = overrides.name || parsed.attrs.name || deriveName(filePath);
  return {
    name: assertSkillName(name),
    description: overrides.description || parsed.attrs.description || firstLine(parsed.body),
    instructions: parsed.body,
    skillMarkdown: parsed.raw,
    source: filePath
  };
}

export async function loadSkill(rootDir, name) {
  const safeName = assertSkillName(name);
  const root = path.resolve(rootDir);
  const filePath = path.resolve(root, safeName, SKILL_FILENAME);
  if (filePath !== path.join(root, safeName, SKILL_FILENAME) || !filePath.startsWith(root + path.sep)) {
    throw new Error(`skill path escapes root: ${JSON.stringify(name)}`);
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('not a file');
  } catch {
    throw new Error(`unknown skill: ${safeName}`);
  }
  return readSkillFile(filePath);
}

export async function listSkills(rootDir) {
  const root = path.resolve(rootDir);
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const skills = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    try {
      skills.push(await loadSkill(root, entry.name));
    } catch {
      continue;
    }
  }
  return skills;
}

export async function loadSingleSkill(filePath, overrides = {}) {
  const resolved = path.resolve(filePath);
  const info = await stat(resolved).catch(() => null);
  if (!info || !info.isFile()) {
    throw new Error(`instructions file not found: ${resolved}`);
  }
  return readSkillFile(resolved, overrides);
}

export function skillUri(name) {
  return `skill://${assertSkillName(name)}/${SKILL_FILENAME}`;
}
