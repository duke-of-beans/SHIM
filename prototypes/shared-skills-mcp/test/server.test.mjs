import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';

const HERE = import.meta.dirname;
const SERVER = path.join(HERE, '..', 'server.mjs');
const FIXTURE_ROOT = path.join(HERE, 'fixtures', 'skills');
const FIXTURE_FILE = path.join(FIXTURE_ROOT, 'demo', 'SKILL.md');

function startClient(env) {
  const child = spawn(process.execPath, [SERVER], {
    cwd: path.join(HERE, '..'),
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'inherit']
  });
  const pending = new Map();
  const rl = readline.createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.error) entry.reject(Object.assign(new Error(message.error.message), message.error));
    else entry.resolve(message.result);
  });
  let nextId = 1;
  const request = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  const stop = () =>
    new Promise((resolve) => {
      child.once('exit', resolve);
      child.stdin.end();
      child.kill();
    });
  return { request, stop };
}

test('handshake advertises the skills extension', async () => {
  const client = startClient({ SHARED_SKILLS_ROOT: FIXTURE_ROOT });
  try {
    const result = await client.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '0' }
    });
    assert.equal(result.protocolVersion, '2025-06-18');
    assert.equal(result.serverInfo.name, 'shared-skills-mcp');
    assert.equal(result.capabilities.extensions.skills.version, 1);
    assert.ok(result.capabilities.resources);
    assert.ok(result.capabilities.prompts);
    assert.ok(result.capabilities.tools);
  } finally {
    await client.stop();
  }
});

test('serves the skill over the extension method and standard surfaces', async () => {
  const client = startClient({ SHARED_SKILLS_ROOT: FIXTURE_ROOT });
  try {
    await client.request('initialize', { protocolVersion: '2025-06-18' });

    const list = await client.request('skills/list');
    assert.deepEqual(list.skills.map((skill) => skill.name), ['demo']);
    assert.equal(list.skills[0].uri, 'skill://demo/SKILL.md');

    const got = await client.request('skills/get', { name: 'demo' });
    assert.match(got.instructions, /always run the tests/);

    const resources = await client.request('resources/list');
    assert.equal(resources.resources[0].uri, 'skill://demo/SKILL.md');

    const read = await client.request('resources/read', { uri: 'skill://demo/SKILL.md' });
    assert.match(read.contents[0].text, /description: Fixture skill/);

    const prompts = await client.request('prompts/list');
    assert.deepEqual(prompts.prompts.map((prompt) => prompt.name), ['demo']);

    const prompt = await client.request('prompts/get', { name: 'demo' });
    assert.match(prompt.messages[0].content.text, /Fixture body/);

    const tools = await client.request('tools/list');
    assert.deepEqual(
      tools.tools.map((tool) => tool.name).sort(),
      ['list_shared_skills', 'read_shared_instructions']
    );

    const tool = await client.request('tools/call', {
      name: 'read_shared_instructions',
      arguments: {}
    });
    assert.match(tool.content[0].text, /Fixture body/);
  } finally {
    await client.stop();
  }
});

test('single-file mode serves one shared instructions file', async () => {
  const client = startClient({
    SHARED_INSTRUCTIONS_FILE: FIXTURE_FILE,
    SHARED_SKILL_NAME: 'global-instructions'
  });
  try {
    await client.request('initialize', { protocolVersion: '2025-06-18' });
    const list = await client.request('skills/list');
    assert.deepEqual(list.skills.map((skill) => skill.name), ['global-instructions']);
    const got = await client.request('skills/get', { name: 'global-instructions' });
    assert.match(got.instructions, /always run the tests/);
  } finally {
    await client.stop();
  }
});

test('returns JSON-RPC errors for unknown methods and bad params', async () => {
  const client = startClient({ SHARED_SKILLS_ROOT: FIXTURE_ROOT });
  try {
    await client.request('initialize', { protocolVersion: '2025-06-18' });
    await assert.rejects(() => client.request('does/not/exist'), { code: -32601 });
    await assert.rejects(() => client.request('skills/get', { name: 'nope' }), { code: -32602 });
    await assert.rejects(
      () => client.request('resources/read', { uri: 'skill://nope/SKILL.md' }),
      { code: -32602 }
    );
  } finally {
    await client.stop();
  }
});
