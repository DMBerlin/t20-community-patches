import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const eslint = new ESLint({ cwd });

async function problems(file, code) {
  const [result] = await eslint.lintText(code, { filePath: `${cwd}/scripts/${file}` });
  return result.messages.filter((m) => m.ruleId === "t20/no-module-state" || m.fatal).map((m) => m.messageId ?? m.ruleId);
}

test("runtime state at the top of a feature, service or library is an error", async () => {
  const cases = [
    ["features/a/integration.mjs", "const queues = new Map();\nexport const f = () => queues;", "moduleState"],
    ["features/a/integration.mjs", "const seen = new WeakSet();\nexport const f = (x) => seen.add(x);", "moduleState"],
    ["features/a/domain/x.mjs", "export const cache = new WeakMap();", "moduleState"],
    ["services/s.mjs", "let count = 0;\nexport const f = () => ++count;", "moduleLet"],
    ["lib/x.mjs", "const run = createKeyedQueue();\nexport const f = () => run;", "moduleState"],
    ["features/a/integration.mjs", "const seen = new Set([]);\nexport const f = (x) => seen.add(x);", "moduleState"],
    ["features/a/integration.mjs", "const passes = [];\nexport const f = (p) => passes.push(p);", "moduleState"],
    ["features/a/integration.mjs", "const seen = {};\nexport const f = (k) => (seen[k] = true);", "moduleState"],
    ["features/a/integration.mjs", "const tracker = createReductionTracker();\nexport const f = () => tracker;", "moduleState"]
  ];
  for (const [file, code, expected] of cases) assert.deepEqual(await problems(file, code), [expected], `${file}: ${code}`);
});

test("constant tables, state inside install and the composition root are allowed", async () => {
  const cases = [
    ["features/a/domain.mjs", 'const MELEE = new Set(["corpo-a-corpo"]);\nexport const f = (x) => MELEE.has(x);'],
    ["features/a/domain.mjs", 'export const ENTRIES = createEntries();\nexport const KEYS = ["a"];'],
    ["features/a/integration.mjs", "export function install(ctx) {\n  const queues = new Map();\n  ctx.state.q = queues;\n}"],
    ["main.mjs", "const contexts = new Map();\nlet fresh = false;\nexport const f = () => [contexts, fresh];"],
    ["kernel/x.mjs", "export const registry = new Map();"]
  ];
  for (const [file, code] of cases) assert.deepEqual(await problems(file, code), [], `${file}: ${code}`);
});
