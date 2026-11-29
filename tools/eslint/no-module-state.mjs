// Local ESLint rule: runtime state of features, services and libraries is born inside install(ctx), never at the top of
// a module (AGENTS.md). Each install, and each test, then gets its own. Constant tables are still allowed:
// `new Set(["a", "b"])` has entries, while an empty array, object, Map or Set, any WeakMap/WeakSet, a top-level `let`
// or a stateful factory (`create…Queue()`, `create…Tracker()`, `create…Cache()`, …) only exist to be mutated at runtime.
const COLLECTIONS = new Set(["Map", "Set"]);
const WEAK = new Set(["WeakMap", "WeakSet"]);
const STATE_FACTORY = /^create\w*(Queue|Tracker|Cache|Registry|Store)$/;

/** `new Map()`, `new Map([])`: no entries to make it a constant table. */
function isEmptyArgument(args) {
  return args.length === 0 || (args.length === 1 && args[0].type === "ArrayExpression" && args[0].elements.length === 0);
}

/** Why a top-level initializer is runtime state, or null. */
function stateKind(init) {
  if (init?.type === "NewExpression" && init.callee.type === "Identifier") {
    const { name } = init.callee;
    if (WEAK.has(name)) return name;
    if (COLLECTIONS.has(name) && isEmptyArgument(init.arguments)) return `${name} vazio`;
  }
  if (init?.type === "ArrayExpression" && init.elements.length === 0) return "array vazio";
  if (init?.type === "ObjectExpression" && init.properties.length === 0) return "objeto vazio";
  if (init?.type === "CallExpression" && init.callee.type === "Identifier" && STATE_FACTORY.test(init.callee.name)) {
    return `${init.callee.name}()`;
  }
  return null;
}

export default {
  meta: {
    type: "problem",
    docs: { description: "Estado de execução no topo de um módulo de feature, serviço ou biblioteca" },
    schema: [],
    messages: {
      moduleLet: "`let` no topo do módulo: crie o estado dentro do install(ctx) (ou use ctx.state).",
      moduleState: "{{kind}} no topo do módulo: crie o estado dentro do install(ctx) (ou use ctx.state)."
    }
  },
  create(context) {
    function check(declaration) {
      if (declaration?.type !== "VariableDeclaration") return;
      if (declaration.kind === "let") {
        context.report({ node: declaration, messageId: "moduleLet" });
        return;
      }
      for (const declarator of declaration.declarations) {
        const kind = stateKind(declarator.init);
        if (kind) context.report({ node: declarator, messageId: "moduleState", data: { kind } });
      }
    }

    return {
      Program(program) {
        for (const node of program.body) check(node.type === "ExportNamedDeclaration" ? node.declaration : node);
      }
    };
  }
};
