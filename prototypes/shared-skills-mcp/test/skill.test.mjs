import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  assertSkillName,
  listSkills,
  loadSingleSkill,
  loadSkill,
  parseFrontmatter,
  skillUri
} from '../lib/skill.mjs';

const HERE = import.meta.dirname;

async function scratch() {
  const dir = await mkdtemp(path.join(HERE, '.tmp-'));
  return {
    dir,
    cleanup: () => rm(dir, { recursive: true, force: true })
  };
}

test('parses frontmatter and body', () => {
  const parsed = parseFrontmatter('---\nname: demo\ndescription: "quoted text"\n---\n\nHello.\n');
  assert.equal(parsed.attrs.name, 'demo');
  assert.equal(parsed.attrs.description, 'quoted text');
  assert.equal(parsed.body, 'Hello.');
});

test('treats files without frontmatter as body-only', () => {
  const parsed = parseFrontmatter('# Title\n\nPlain instructions.\n');
  assert.deepEqual(parsed.attrs, {});
  assert.equal(parsed.body, '# Title\n\nPlain instructions.');
});

test('rejects unsafe skill names', () => {
  for (const name of ['../escape', 'a/b', 'Upper', '..', '', null]) {
    assert.throws(() => assertSkillName(name), /invalid skill name/);
  }
  assert.equal(assertSkillName('ok-name_1'), 'ok-name_1');
});

test('loads a skill and derives missing metadata', async () => {
  const { dir, cleanup } = await scratch();
  try {
    const skillDir = path.join(dir, 'plain');
    await mkdir(skillDir, { recursive: true });
    await writeFile(path.join(skillDir, 'SKILL.md'), 'Just do the thing.\n');
    const skill = await loadSkill(dir, 'plain');
    assert.equal(skill.name, 'plain');
    assert.equal(skill.description, 'Just do the thing.');
    assert.equal(skill.instructions, 'Just do the thing.');
    assert.equal(skillUri(skill.name), 'skill://plain/SKILL.md');
  } finally {
    await cleanup();
  }
});

test('loadSkill refuses traversal and missing skills', async () => {
  const { dir, cleanup } = await scratch();
  try {
    await assert.rejects(() => loadSkill(dir, '../etc'), /invalid skill name/);
    await assert.rejects(() => loadSkill(dir, 'missing'), /unknown skill/);
  } finally {
    await cleanup();
  }
});

test('listSkills returns only directories with SKILL.md, sorted', async () => {
  const { dir, cleanup } = await scratch();
  try {
    for (const name of ['zeta', 'alpha']) {
      await mkdir(path.join(dir, name), { recursive: true });
      await writeFile(path.join(dir, name, 'SKILL.md'), `---\nname: ${name}\n---\nBody ${name}\n`);
    }
    await mkdir(path.join(dir, 'empty'), { recursive: true });
    const skills = await listSkills(dir);
    assert.deepEqual(skills.map((skill) => skill.name), ['alpha', 'zeta']);
  } finally {
    await cleanup();
  }
});

test('loadSingleSkill reads the one shared file with an override name', async () => {
  const { dir, cleanup } = await scratch();
  try {
    const file = path.join(dir, 'global.md');
    await writeFile(file, 'Shared rules.\n');
    const skill = await loadSingleSkill(file, { name: 'global-instructions' });
    assert.equal(skill.name, 'global-instructions');
    assert.equal(skill.instructions, 'Shared rules.');
    await assert.rejects(() => loadSingleSkill(path.join(dir, 'nope.md')), /not found/);
  } finally {
    await cleanup();
  }
});
