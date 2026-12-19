#!/usr/bin/env node
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  listSkills,
  loadSingleSkill,
  loadSkill,
  skillUri
} from './lib/skill.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PROTOCOL = '2025-06-18';

export function resolveConfig(env = process.env) {
  const singleFile = env.SHARED_INSTRUCTIONS_FILE ? path.resolve(env.SHARED_INSTRUCTIONS_FILE) : null;
  return {
    singleFile,
    skillName: env.SHARED_SKILL_NAME || null,
    rootDir: path.resolve(env.SHARED_SKILLS_ROOT || path.join(HERE, 'skills'))
  };
}

export async function allSkills(config) {
  if (config.singleFile) {
    return [
      await loadSingleSkill(config.singleFile, {
        name: config.skillName || undefined
      })
    ];
  }
  return listSkills(config.rootDir);
}

function summarise(skill) {
  return {
    name: skill.name,
    description: skill.description,
    uri: skillUri(skill.name)
  };
}

function findSkill(skills, name) {
  const found = skills.find((skill) => skill.name === name);
  if (!found) throw new Error(`unknown skill: ${name}`);
  return found;
}

function negotiation(clientVersion) {
  return typeof clientVersion === 'string' && clientVersion.length > 0
    ? clientVersion
    : DEFAULT_PROTOCOL;
}

function capabilityBlock(config) {
  const skills = {
    version: 1,
    listChanged: true,
    source: config.singleFile ? { file: config.singleFile } : { root: config.rootDir }
  };
  return {
    resources: { listChanged: true },
    prompts: { listChanged: true },
    tools: { listChanged: true },
    extensions: { skills },
    experimental: { skills }
  };
}

export function createHandler(config) {
  const instructions = config.singleFile
    ? `Shared global instructions are served from ${config.singleFile}`
    : `Shared global instructions are served from the skills directory ${config.rootDir}`;

  return async function handle(method, params = {}) {
    switch (method) {
      case 'initialize':
        return {
          protocolVersion: negotiation(params.protocolVersion),
          capabilities: capabilityBlock(config),
          serverInfo: { name: 'shared-skills-mcp', version: '0.1.0' },
          instructions
        };

      case 'ping':
        return {};

      case 'skills/list':
      case 'skills.list': {
        const skills = await allSkills(config);
        return { skills: skills.map(summarise) };
      }

      case 'skills/get':
      case 'skills.get': {
        const name = params.name;
        if (!name) throw new Error('invalid params: name is required');
        const skills = await allSkills(config);
        const skill = findSkill(skills, name);
        return {
          name: skill.name,
          description: skill.description,
          instructions: skill.instructions,
          skillMarkdown: skill.skillMarkdown,
          resources: [skillUri(skill.name)]
        };
      }

      case 'resources/list': {
        const skills = await allSkills(config);
        return {
          resources: skills.map((skill) => ({
            uri: skillUri(skill.name),
            name: skill.name,
            description: skill.description,
            mimeType: 'text/markdown'
          }))
        };
      }

      case 'resources/read': {
        const skills = await allSkills(config);
        const skill = skills.find((entry) => skillUri(entry.name) === params.uri);
        if (!skill) throw new Error(`unknown skill resource: ${JSON.stringify(params.uri)}`);
        return {
          contents: [
            {
              uri: skillUri(skill.name),
              mimeType: 'text/markdown',
              text: skill.skillMarkdown
            }
          ]
        };
      }

      case 'prompts/list': {
        const skills = await allSkills(config);
        return {
          prompts: skills.map((skill) => ({
            name: skill.name,
            description: skill.description
          }))
        };
      }

      case 'prompts/get': {
        const skills = await allSkills(config);
        const skill = findSkill(skills, params.name);
        return {
          description: skill.description,
          messages: [
            {
              role: 'user',
              content: { type: 'text', text: skill.instructions }
            }
          ]
        };
      }

      case 'tools/list':
        return {
          tools: [
            {
              name: 'read_shared_instructions',
              description: 'Return the shared global instructions served by this server.',
              inputSchema: {
                type: 'object',
                properties: {
                  name: { type: 'string', description: 'Optional skill name.' }
                },
                additionalProperties: false
              }
            },
            {
              name: 'list_shared_skills',
              description: 'List the shared skills this server exposes.',
              inputSchema: { type: 'object', properties: {}, additionalProperties: false }
            }
          ]
        };

      case 'tools/call': {
        const skills = await allSkills(config);
        if (params.name === 'list_shared_skills') {
          return {
            content: [{ type: 'text', text: JSON.stringify(skills.map(summarise), null, 2) }]
          };
        }
        if (params.name === 'read_shared_instructions') {
          const skill = params.arguments?.name
            ? findSkill(skills, params.arguments.name)
            : skills[0];
          if (!skill) throw new Error('unknown skill: no skills are available');
          return { content: [{ type: 'text', text: skill.instructions }] };
        }
        throw new Error(`unknown tool: ${JSON.stringify(params.name)}`);
      }

      case 'notifications/initialized':
      case 'initialized':
        return undefined;

      default: {
        const error = new Error(`method not found: ${method}`);
        error.code = -32601;
        throw error;
      }
    }
  };
}

function errorCode(error) {
  if (typeof error.code === 'number') return error.code;
  const message = String(error.message || '');
  if (message.startsWith('invalid') || message.startsWith('unknown') || message.startsWith('method not found')) {
    return -32602;
  }
  return -32603;
}

export function startServer({ input = process.stdin, output = process.stdout, env = process.env } = {}) {
  const config = resolveConfig(env);
  const handle = createHandler(config);
  const send = (payload) => output.write(`${JSON.stringify(payload)}\n`);

  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message;
    try {
      message = JSON.parse(trimmed);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } });
      return;
    }
    if (message.id === undefined || message.id === null) return;
    try {
      const result = await handle(message.method, message.params || {});
      send({ jsonrpc: '2.0', id: message.id, result });
    } catch (error) {
      send({
        jsonrpc: '2.0',
        id: message.id,
        error: { code: errorCode(error), message: String(error.message || error) }
      });
    }
  });

  return { config, close: () => rl.close() };
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  startServer();
}
