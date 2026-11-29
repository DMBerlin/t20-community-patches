# AGENTS.md: convenções do projeto

Este arquivo é lido automaticamente pelos agentes (Copilot CLI e outros). As skills em `.github/skills/` dependem dele.

## O que é o projeto

Módulo do Foundry VTT (`t20-community-patches`) com correções ativáveis para bugs confirmados do sistema **Tormenta20**.

Princípios inegociáveis:
- **Nunca** editar arquivos do sistema Tormenta20 nem do core do Foundry. Toda correção é feita por wrapper ou interceptação em tempo de execução, dentro do módulo.
- Corrigir só o que está comprovadamente quebrado, seguindo a intenção do sistema. Não mudar comportamento oficial que funciona.
- Toda correção tem três modos (Automático, Desligado, Forçar), é limitada por versão (`system.affected`) e, sempre que possível, tem um teste em tempo de execução (`isNeeded()`) que devolve um diagnóstico com nível de confiança.

## Layout de worktrees (`.bare`)

```
t20-community-patches/
├── .bare/                 repositório bare (git common dir)
├── .git                   "gitdir: ./.bare"
├── .envrc                 local (direnv): GH_TOKEN, FOUNDRY_DATA, FOUNDRY_CORE, T20_BOOKS
├── LOCAL.md               local (opcional): referências desta máquina (core do Foundry, livros)
├── .work-archive/         local: artefatos das issues integradas, preservados pelo land
├── main/                  worktree da branch main (principal)
└── <n>-<slug>/            worktree da issue #n, branch issue/<n>-<slug>
```

- Criar ou reutilizar a worktree de uma issue: `make worktree ISSUE=<n> [SLUG=<slug>]`. A worktree nasce de `origin/main`, sem upstream.
- O slug padrão é o id do patch que aparece entre parênteses no título da issue.
- Artefatos locais de trabalho ficam em `<worktree>/.work/`, ignorado pelo git: corpo da issue, rodadas de review, plano de teste manual, entrada do CHANGELOG.

## Idioma

- Documentação do projeto (`README.md`, `CHANGELOG.md`, `AGENTS.md`, skills, issues e comentários): **somente pt-BR**.
- Exceções: as mensagens de commit são em inglês (skill `commit`), e a interface do módulo continua traduzida em `lang/pt-BR.json` e `lang/en.json`.

## Caminhos externos

| Variável | Uso | Padrão |
|---|---|---|
| `FOUNDRY_DATA` | Pasta Data do Foundry | `~/Library/Application Support/FoundryVTT/Data` |
| `FOUNDRY_CORE` | Código-fonte do core do Foundry (`client/`, `common/`) | sem padrão; definir no `.envrc` |
| `T20_BOOKS` | PDFs dos livros do Tormenta20 (base bibliográfica das regras) | sem padrão; definir no `.envrc` |

- Se `../LOCAL.md` existir (na raiz do projeto, fora do git), leia-o para saber o que há em `FOUNDRY_CORE` e em `T20_BOOKS` e quando consultar cada um. O arquivo é opcional e nunca é versionado.
- Bundle do sistema (somente leitura): `$FOUNDRY_DATA/systems/tormenta20/tormenta20.mjs`. Nas issues, as referências ao código usam o formato `T20:<linha>`, e as linhas podem mudar entre versões. Confirme sempre pelo conteúdo, não só pelo número.
- Versão instalada do sistema: `node -p "require('$FOUNDRY_DATA/systems/tormenta20/system.json').version"`.

## Comandos

| Comando | O que faz |
|---|---|
| `make test` | Testes unitários (`node --test "tests/*.test.mjs"`) |
| `make lint` | ESLint: fronteiras entre camadas, tamanho e estilo (precisa de `npm ci` na worktree) |
| `make check` | `node --check` em todos os scripts, lint e testes; o CI roda o mesmo em push e PR |
| `make active` | Faz o Foundry carregar **esta** worktree (link simbólico em `Data/modules`) |
| `make active-status` | Mostra qual worktree o Foundry está carregando |
| `make worktree ISSUE=n` | Cria ou reutiliza a worktree da issue |
| `make audit [BUNDLE=…]` | Auditoria estática dos patches contra o bundle do Tormenta20 instalado, sem abrir o Foundry (ver "Auditoria estática") |
| `make audit-promote [BUNDLE=…] [WRITE=1]` | Sobe o `affected.maximum` dos patches cujas funções não mudaram para a versão auditada; simulação sem `WRITE=1` (ver "Auditoria estática") |
| `make package` | Gera `dist/module.zip` e `dist/module.json` |
| `node tools/changelog.mjs …` | `add`, `next`, `release`, `compat`, `notes` (ver o cabeçalho do arquivo) |

## Camadas e fronteiras

O `eslint.config.mjs` garante as fronteiras da arquitetura em camadas (épico #82). Rode `npm ci` uma vez em cada worktree; depois, `make lint` ou `make check`.

- Camadas: `scripts/kernel`, `scripts/platform`, `scripts/services`, `scripts/lib`, `scripts/features/<feature>` e `scripts/apps` (a Central). Patches e regras opcionais ficam todos em `scripts/features/` (#89); não existe mais `scripts/rules/`.
- **Globais do Foundry só em `scripts/platform/`.** `game`, `CONFIG`, `ui`, `foundry`, `canvas`, `Hooks`, `CONST`, `Roll`, `ChatMessage`, `Actor`, `Item` e `Handlebars` são proibidos em todo o resto de `scripts/`: `kernel`, `services`, `lib`, todas as features (domínio, integração e UI), `apps`, `main.mjs` e `registry.mjs` (lista `NO_GLOBALS` do `eslint.config.mjs`). Isso vale também para `globalThis.<global>`, `window.<global>` e `self.<global>`, para cadeias como `globalThis.window.game` e para desestruturação (`const { game } = window`), via a regra local `t20/no-foundry-globals`.
- A regra local `t20/layer-boundaries` (`tools/eslint/layer-boundaries.mjs`) resolve cada importação relativa a partir do arquivo, em qualquer profundidade de pasta. Importações dentro da mesma feature são livres, salvo as do domínio abaixo. Ela também verifica `export … from` e `import()`; nas features e em `scripts/lib`, `import()` só aceita caminho literal. Nas camadas, só caminhos relativos (`./`, `../`): caminho absoluto, URL ou pacote é erro.
- Plataforma (`scripts/platform/foundry.mjs`): `createPlatform()` devolve um objeto congelado com as portas `system`, `classes` (classes de documento do sistema), `t20()`, `t20Config()`, `statusEffects()`, `settings` (chaves deste módulo), `i18n`, `notify`, `hooks`, `user`, `documents`, `utils`, `dice`, `forms`, `log`, `sourceOf(fn)` (código-fonte da função original, sob os wrappers do módulo), `sourceOfMethod(rótulo)` (o mesmo, a partir de um rótulo como `ItemT20#rollDamage`; ver "Auditoria estática"), `module` e, em `scripts/platform/ports.mjs`, `config` (`document(nome)` lê `CONFIG[nome]`; `setControlIcon`, `setSpecialStatus`), `core` (classes do core: `Actor`, `Item`, `ActiveEffect`, `Combat`, `Combatant`, `ActorSheetV1`, `ApplicationV2`, `fields`, `operators`), `settingsOf(namespace)` (configurações do sistema ou do core: `get`, `set`, `entry`, `registerMenu`) e `handlebars`. Em `scripts/platform/rule-ports.mjs` (#89): `users` (`current`, `activeGM`, `players`, `designated`, `whisperRecipients`), `chat` (`create`, `speaker`, `applyMode`, `updateMessage`), `ui` (`renderControls`, `application(id)`, `reloadConfirm`), `canvas` (`tokenHud`, `controlledTokens`, `scene`, `activeCombat`), `apps` (`ApplicationV2`, `HandlebarsApplicationMixin`) e os dados do módulo em `module` (`version`, `coreVersion`, `bugs`); `constants()` devolve `CONST`, e `i18n` tem `lang()` e `listFormat(itens)`. Tudo é lido sob demanda, porque `CONFIG`, `game.user` e as traduções mudam entre o `init` e o `ready`. Uma porta nova entra aqui, nunca como global lido numa feature.
- Contexto (`scripts/kernel/context.mjs`): cada feature recebe um `ctx` congelado em `isNeeded(ctx)`, `install(ctx)` e `lateProbe(ctx)`, com `id`, `platform`, `log` (prefixado com o id), `hooks`, `wrap(alvo, método, wrapper)` e `wrapGetter(alvo, chave, wrapper)` (o dono é `wrapOwner ?? id`), `setting(chave)`, que só lê chaves declaradas em `settings` da própria feature e lança nas outras, `onSettingChange(chave, fn)` (ouve mudanças de uma chave declarada; devolve a função que remove o ouvinte), `publish(nome, valor)` (acrescenta `api.<nome>` ao módulo; nome repetido ou reservado lança), `state` (objeto mutável do contexto, compartilhado por `isNeeded`, `install` e `lateProbe`, para o que o `install` deixa para o `lateProbe`), `services` e `features` (abaixo).
- Bibliotecas (`scripts/lib/`): helpers puros e sem estado compartilhados entre features (constantes, cálculos, leitura de dados). Recebem por parâmetro o que precisariam ler de globais (por exemplo `getProperty`, `fromUuidSync`, um leitor de configuração).
- Serviços (`scripts/services/`, registrados em `SERVICES`, de `scripts/services/index.mjs`): contratos **com estado** compartilhados entre features (`stacking-exclusions`, `use-dialog-guard`, `mana-queue`, `use-targets`, `attack-outcome`, `applied-changes`). Cada serviço exporta `{ id, install(ctx) }`; o `install` devolve a API, guarda o estado no próprio fechamento e é chamado **uma vez**, pelo kernel (`scripts/kernel/services.mjs`), logo antes da primeira feature que declara o serviço em `services`. O `ctx` do serviço tem `id`, `platform`, `log`, `hooks` e `wrap` (o dono dos wrappers é o id do serviço). Uma feature lê a API em `ctx.services[id]`; um id não declarado lança. Se o serviço falha ao instalar, os wrappers que ele já tinha instalado são desfeitos (`wraps.transaction`) e as features que o declaram viram `error`.
- Dependências entre features (`scripts/kernel/features.mjs`): uma feature que precisa saber o estado ou a configuração de outra declara o id em `interactsWith` e lê por `ctx.features.isActive(id)` (patch aplicado ou regra instalada; leia só em tempo de uso, nunca durante o `install`) ou `ctx.features.setting(id, chave)` (só chaves declaradas em `settings` da outra; lança se a configuração não estiver registrada). Nunca leia `api.status` nem a configuração de outra feature por `game.settings`. `api.graph()` mostra as dependências declaradas.
- O `main.mjs` é a raiz de composição: cria a plataforma, os registros de serviços, features e contextos e liga o `init` (configurações, menu da Central, `bootFeatures`, API) e o `ready` (perfil inicial e `runReady`, em `scripts/kernel/ready.mjs`: avisos do carregamento e diagnósticos tardios). Recebe o catálogo de perfis de `scripts/features/profiles.mjs`; a lógica dos perfis fica no kernel e na Central, não em uma feature específica.
- Nos testes, use `createFakePlatform(overrides)` e `createFakeContext(feature, platform)`, de `tests/support/fake-platform.mjs`, sem tocar em `globalThis`. A plataforma falsa guarda os avisos em `platform.notes` e o log em `platform.logs`. Para features com `services` ou `interactsWith`, use `createTestKernel({ platform, features, status })`: `install(feature)` instala os serviços declarados e a feature, `service(id)` devolve a API de um serviço, `changeSetting(chave, valor)` grava uma configuração e dispara o `onChange` e os ouvintes, e `published()` devolve o que foi publicado com `ctx.publish`.
- **Uma feature não importa outra feature** nem `scripts/platform`; ela recebe a plataforma por `ctx`. Código comum puro vai para `scripts/lib`; código comum com estado vira um serviço em `scripts/services`; o estado ou a configuração de outra feature é lido por `ctx.features`, com `interactsWith`.
- O domínio de uma feature (`domain.mjs` ou `domain/`) e `scripts/lib` não importam `integration`, `ui`, `scripts/platform` nem `scripts/services`; `scripts/lib` também não importa features. Os dois também não importam a raiz de `scripts/` (`main.mjs`, `registry.mjs`): mova o código puro para `scripts/lib`.
- A Central (`scripts/apps/patch-manager/`) não importa `scripts/platform` nem as features: `scripts/platform/manager-menu.mjs` monta a classe com uma fábrica que recebe a plataforma, as features e o estado. Os helpers puros dela ficam em `rows.mjs` e em `scripts/kernel/center.mjs`.
- No máximo 300 linhas por arquivo em todo `scripts/`. Um domínio maior vira uma pasta `domain/`.
- Estilo: retorno antecipado (`no-else-return`), profundidade de blocos até 3, `===` (exceto com `null`), `const` e nenhum `var`. Complexidade acima de 12 e mais de 4 parâmetros geram aviso. O total de avisos tem um teto, `LINT_MAX_WARNINGS`, no `Makefile`: `make lint` falha acima dele. Quem corrige avisos baixa o teto no mesmo commit; ninguém o sobe.
- Os testes seguem as mesmas regras de estilo, sem exceção legada (#82); só `complexity` e `max-params` ficam desligadas neles. Desestruturação que omite chaves (`const { a, ...resto }`) não conta como variável sem uso.

## GitHub e git

- Repositório: `DMBerlin/t20-community-patches`, público, branch padrão `main`.
- `gh` precisa usar a conta **DMBerlin**: `export GH_TOKEN="$(gh auth token --user DMBerlin)"`. O `.envrc` já faz isso quando o direnv está ativo.
- `git push` funciona sem nada extra: o `.bare/config` tem um credential helper da conta DMBerlin.
- Commits: siga **sempre** a skill `commit` (`.github/skills/commit/SKILL.md`). Os commits são atômicos, seguem Conventional Commits e têm **mensagem de uma linha**, sem corpo e **sem trailers** (nada de `--trailer` ou `Co-authored-by`). São assinados por `commit.gpgsign`.
- Labels:
  - tipo: `patch` (corrigível no módulo), `upstream-only` (registro para reporte ao sistema; pode permanecer aberto mesmo com mitigação no módulo, vinculada no corpo), `enhancement`, `ui-hide`, `data`;
  - prioridade: `priority: critical|high|medium|low`;
  - estado: `needs-repro`, `upstream-reported`.
- Título de issue: descrição em português; issues de patch terminam com o id do patch entre parênteses, por exemplo `Efeitos de uso … (suppressed-usage-effects)`.
- Upstream: https://gitlab.com/vizael/Tormenta20 (issues e branches).
- Uma decisão revista deve aparecer no resumo e na seção de viabilidade da issue, com o link da solução e seus limites. Preserve os comentários históricos, mas não deixe só neles a decisão vigente. Distingua bug ainda presente no sistema de correção ou mitigação já disponível no módulo.

## Contrato de uma feature

Patches (correções) e regras opcionais seguem um contrato único, `Feature` (`scripts/kernel/feature.mjs`), com `kind: "patch" | "rule"`. A lista `FEATURES`, em `scripts/features/index.mjs`, define a ordem de instalação: primeiro os patches (`PATCHES`, de `scripts/features/patches.mjs`), depois as regras. Quem vem antes fica mais perto do original em cada cadeia de wrappers. O ciclo de vida (`bootFeatures`, em `scripts/kernel/lifecycle.mjs`) é o único ponto que instala features e isola erros: uma feature que lança vira `error` e não impede as outras. Cada `install` roda dentro de `wraps.transaction`: se ele lança no meio, os wrappers que já tinha instalado são desfeitos, do mais novo ao mais antigo, e a feature não deixa a cadeia pela metade. O `main.mjs` não conhece nenhuma feature específica.

Cada correção fica numa pasta própria, `scripts/features/<id>/`, e é registrada em `PATCHES`, em `scripts/features/patches.mjs` (#88):

- `index.mjs`: o cabeçalho do patch (bug, correção e referências `T20:<linha>`) e o `export default` abaixo, sem lógica;
- `domain.mjs` (ou `domain/`, com `domain/index.mjs` reexportando): funções puras exportadas, testadas em `tests/<id>.test.mjs`;
- `integration.mjs` (ou `integration/`): `install(ctx)`, `isNeeded(ctx)` e `lateProbe(ctx)`, só com `ctx`;
- `ui.mjs` (opcional): HTML, diálogos e renderização.

O `install(ctx)` falha cedo: se uma API do sistema não existe, lança antes de qualquer wrapper. O `kind: "patch"` é adicionado pelo kernel (`patchFeature`).

```js
export default {
  id: "<id>",                       // também é a chave de i18n: T20CP.Patches.<id>.Name/Hint
  group: "<um de GROUPS>",          // conditions | sheet-effects | usage-effects | items | settings | actor | combat
  issue: <n>,
  system: { id: "tormenta20", affected: { minimum: "1.6.5", maximum: "1.6.5" } },
  guarded: false,                   // opcional: true se o install() só age quando o bug aparece
  settings: [/* opcional: SettingSpec, registradas só quando o patch é aplicado */],
  interactsWith: ["<id>"],          // opcional: features lidas por ctx.features (estado ou configuração)
  services: ["<id>"],               // opcional: serviços lidos em ctx.services, instalados antes do install()
  sources: ["ItemT20#rollDamage"],  // rótulos das funções do sistema de que o patch depende (make audit)
  probeKind: "behavior",            // opcional: o isNeeded executa código ou lê CONFIG, dados ou configurações
  isNeeded(ctx) { /* síncrono, seguro no init, roda antes do install(): devolve um Diagnosis */ },
  async lateProbe(ctx) { /* opcional: diagnóstico depois do ready; só atualiza selo e aviso */ },
  install(ctx) { /* instala os wrappers com ctx.wrap; chamado uma vez no init */ }
};
```

Cada regra opcional fica em `scripts/features/<id>/` (#89), com o mesmo layout dos patches (`index.mjs` com o `export default`, `domain`, `integration`, `ui`), e é adicionada a `FEATURES`, na posição certa:

```js
export default {
  id: "<id>",                       // id da entrada na Central (T20CP.Manager.Rules.<id> quando há várias chaves)
  kind: "rule",
  group: "<um de GROUPS>",
  system: { id: "tormenta20" },     // outro sistema → estado "incompatible", sem install
  settings: [{ key: "<chave>", scope: "world", type: String, choices: {…}, default: "off", name, hint, onChange }],
  after: ["<id>"],                  // opcional: ids que precisam vir ANTES em FEATURES; "*" = a última
  interactsWith: ["<id>"],          // opcional: features lidas por ctx.features (estado ou configuração)
  services: ["<id>"],               // opcional: serviços lidos em ctx.services, instalados antes do install()
  wrapOwner: "<dono>",              // opcional: dono dos wrappers quando difere do id (nomes históricos de api.wraps())
  install(ctx) { /* lê a própria configuração a cada uso, com ctx.setting("<chave>") */ }
};
```

- `SettingSpec`: o objeto passado a `game.settings.register`, mais `key`. O registro força `config: false`. Um tipo que depende do core (por exemplo um `NumberField`) vem de `typeOf(platform)`, chamado no registro. O `onChange` da spec é estático: o que mexe no estado do `install` usa `ctx.onSettingChange`. A Central mostra a configuração na aba "Regras opcionais" (`centerSettings(FEATURES)`, em `scripts/kernel/settings.mjs`), agrupada por `centerId ?? id`; `center: false` a esconde. **Nunca** renomeie uma chave existente.
- As configurações das regras são registradas antes de qualquer `install`, em qualquer sistema.
- `after` não reordena nada: é uma restrição verificada por `validateFeatures` (no `init` e em `tests/kernel-feature.test.mjs`). Ao incluir uma regra, escolha a posição em `FEATURES` e declare em `after` as dependências de ordem, com um comentário que explique o motivo.
- `api.status` lista patches e regras (`kind`); as regras têm estado `installed`, `incompatible` ou `error`. Avisos e a aba de correções da Central só usam os patches.

- Estado de execução das features e dos serviços (caches, filas, `Map`/`Set`, `WeakMap`/`WeakSet` de documentos, flags) nunca fica no topo de um módulo nem em `let` de topo: ele nasce dentro do `install(ctx)`, de modo que cada instalação (e cada teste) tem o seu. O `ctx.state` permite compartilhá-lo com os diagnósticos da mesma feature. Isso não se confunde com os registros e ouvintes que a raiz de composição monta para o ciclo de vida do módulo. A regra local `t20/no-module-state` (`tools/eslint/no-module-state.mjs`) reprova, em `scripts/features`, `scripts/services` e `scripts/lib`, um `let` de topo, `WeakMap`/`WeakSet`, `Map`/`Set` vazios e filas (`create…Queue()`) no topo; tabelas constantes, como `new Set(["a"])`, continuam permitidas.

### Perfis de regras opcionais

- `scripts/features/profiles.mjs` declara `PROFILES` e `RULE_PROFILES` (#96): Só correções (`fixes-only`), Assistido (`assisted`) e Livro configurado (`book`). Personalizado (`custom`) não é uma tabela de valores: mantém o que o GM escolheu. Os perfis não mudam os modos dos patches.
- Toda configuração de regra exibida na Central (`center !== false`) deve ter um valor válido em **todos** os perfis. Ao adicionar uma regra ou configuração, atualize esse catálogo, a documentação e as traduções necessárias. Configurações de patches, como `segmentedSceneMaxSegments`, não entram nos perfis. `tests/rule-profiles.test.mjs` verifica a cobertura e os valores.
- `scripts/kernel/profiles.mjs` calcula diferenças e resolve o perfil. O protocolo de gravação passa primeiro por Personalizado, grava as regras e só então salva o perfil escolhido se os valores conferirem; uma falha não deixa um perfil pronto indicando valores que não foram gravados.
- `scripts/kernel/rule-profile.mjs` guarda o perfil inicial e verifica mudanças externas. A inicialização e o guard só gravam pelo GM ativo. A Central e a inicialização usam a fila `exclusive` do guard para não intercalar uma gravação com uma verificação no mesmo cliente.
- `scripts/apps/patch-manager/profile.mjs` controla a prévia no formulário e a confirmação ao salvar. Escolher um perfil não grava nada; escolher Personalizado não redefine regras. Mudanças que deixam de corresponder ao perfil salvo passam para Personalizado, inclusive por macros ou outros módulos; coincidir depois com outro perfil não o seleciona automaticamente.
- Só correções é o perfil neutro dos filtros e o recomendado para mundos sem configurações deste módulo gravadas no `init`. O GM ativo o grava no `ready`, com pedido de recarga quando necessário. Ao receber o suporte a perfis, mundos que já usavam o módulo mantêm seus valores e começam em Personalizado; nas cargas seguintes, o perfil salvo é preservado enquanto os valores corresponderem a ele. Os defaults registrados de cada ajuste não são necessariamente os valores do perfil inicial.

### Diagnóstico

Diagnóstico (`Diagnosis`, em `scripts/kernel/diagnosis.mjs`; `scripts/registry.mjs` reexporta os módulos do kernel): `{ bug: "present" | "fixed" | "unknown", confidence: "high" | "low", evidence?: string }`.
- `confidence: "high"` só quando a evidência cobre **tudo** o que o patch corrige. Em Automático, só `fixed`/high deixa de aplicar a correção; `fixed`/low vira `suspected-fixed` e a correção continua aplicada.
- Um teste que **só lê código-fonte** nunca devolve `fixed`/high: ignore comentários (`stripComments`), leia a função original por rótulo (`ctx.platform.sourceOfMethod("Classe#método")`, que segue o `unwrap`) e responda `unknown` para código não reconhecido (por exemplo, o wrapper de outro módulo). Uma correção parcial do sistema não é `fixed`.
- Booleanos legados continuam aceitos: `true` → present/high, `false` → fixed/low, `undefined` → unknown.
- `guarded: true` permite aplicar a correção numa versão não verificada sem confirmar o bug (`applied-guarded`).
- `lateProbe()` só roda quando o patch foi aplicado, não pode medir o efeito do próprio patch e devolve `undefined` quando não aprendeu nada.

### Auditoria estática (`make audit`)

`tools/audit.mjs` (#90) confere os patches contra um bundle do Tormenta20 sem abrir o Foundry: o bundle é só lido e analisado com acorn, nunca importado nem executado.
- Rótulos (`scripts/lib/method-label.mjs`): `Classe#membro` (método ou getter do protótipo), `Classe.membro` (estático), `#helper:nome` (helper do Handlebars) e `#local:nome` (função de topo do bundle, que só existe na auditoria; no Foundry é `null`).
- Um `isNeeded` de código-fonte lê o sistema **só** por `ctx.platform.sourceOfMethod(rótulo)`, e todo rótulo lido está em `sources`. A auditoria roda esse `isNeeded` contra o bundle; qualquer outra porta lança `RequiresFoundry` e vira erro. Um teste que executa código ou lê `CONFIG`, dados ou configurações declara `probeKind: "behavior"` e não roda na auditoria. Em todo patch, `sources` inclui também as funções do sistema que o cabeçalho aponta como causa do bug, mesmo que o teste não as leia: são elas que a auditoria vigia (`CHANGED`). Patches só de dados de compêndio ou de condições, sem uma função do sistema identificada como causa, podem ficar sem `sources`.
- As impressões digitais (`sourceFingerprint`) de todos os rótulos ficam em `tests/fixtures/audit-baseline.json`, por versão. A comparação usa a versão `verified` do `module.json` (ou a mais nova registrada). Ao declarar um rótulo novo em `sources`, inclua-o no baseline da versão verificada usando o bundle correspondente; depois de verificar uma versão nova do sistema, grave a dela com `node tools/audit.mjs [bundle] --write-baseline`. Não substitua o baseline de uma versão pelo de outra para fazer o teste passar.
- Promoção da faixa (#93): `make audit-promote` (`node tools/audit.mjs [bundle] --promote [--write]`) compara a versão do baseline escolhido (`from`) com a do bundle (`to`) e classifica cada patch (`planPromotion`, em `tools/audit/promote.mjs`): `current` (`maximum` ≥ `to`), `retired` (`maximum` < `from`), `review` (sem `sources`, impressão digital `CHANGED` ou fora do baseline, erro ou `fixed` no teste, rótulo fora de `sources`, referência `missing`, `maximum` entre `from` e `to` ou `affected` fora da forma canônica `export default { system: { affected: { minimum: "x", maximum: "y" } } }`, lida com acorn) e `promote` (o resto). É uma simulação; com `WRITE=1` (`--write`), troca só o `maximum` dos `promote` no `index.mjs`. Nunca grava o baseline nem o `module.json`. Sai com 1 quando sobra algum `review` e com 0 quando o bundle não é mais novo que o baseline.
- As referências `T20:<linha>` dos arquivos de patch (todos os `.mjs` de `scripts/features/<id>/`) são conferidas pelo nome de código mais próximo: `ok`, `shifted` (o código andou), `missing`, `pinned` (a linha cita outra versão, como `1.6.5`) e `no-anchor`.
- Código de saída 1 quando uma impressão digital muda (`CHANGED`), um teste lança, um rótulo lido falta em `sources` ou uma referência some (`missing`).

Regras (patches e regras opcionais):
- Lógica de decisão em **funções puras exportadas**, testadas em `tests/<id>.test.mjs`. A integração com o Foundry fica fina.
- Wrappers preservam `this`, argumentos e o valor de retorno, e falham de forma segura (sem quebrar o sistema).
- Todo wrapper de método passa por `ctx.wrap(alvo, "método", function (original, ...args) { … })` (ou, nas regras legadas e nos serviços, `wraps.wrap(alvo, "método", "<dono>", …)`, de `scripts/kernel/wrap.mjs`); nunca atribua direto ao protótipo. O dono é o id do patch ou da regra (ou o nome do serviço compartilhado). Quem registra primeiro fica mais perto do original, e a ordem aparece em `api.wraps()` e no snapshot `tests/fixtures/wrap-order.json` (regerar com `UPDATE_WRAP_ORDER=1 node --test tests/wrap-order.test.mjs` quando a ordem mudar de propósito). Para uma fábrica pura `(original) => substituta`, use `fromFactory`. Um getter (por exemplo `BaseEffect#isSuppressed`) passa por `ctx.wrapGetter(alvo, "chave", function (original) { … })`, que acha o getter na cadeia de protótipos (`findDescriptor`, de `scripts/lib/source.mjs`), preserva o setter e entra na mesma cadeia de `api.wraps()`; nunca use `Object.defineProperty` num protótipo do sistema. `scripts/kernel/` não lê globais do Foundry.
- Nunca avaliar texto de usuário como JavaScript (`eval`, `Function`, `Roll.safeEval`). Fórmulas passam por `foundry.dice.Roll` (`ctx.platform.dice.Roll` nas features), como no core.
- Para cada patch, atualizar:
  - `lang/pt-BR.json` e `lang/en.json` (paridade de chaves; é a tradução da interface do módulo);
  - a tabela "Correções" do `README.md`.
- **Não** editar o `CHANGELOG.md` na worktree. A entrada é escrita em `.work/changelog.md` e inserida na main durante o land (ver abaixo).

## CHANGELOG e versões

- Formato Keep a Changelog. A seção `## Unreleased` acumula tudo o que já entrou na main e ainda não tem tag.
- Seções: `Added`, `Changed`, `Fixed`, `Security`, `Removed`. Cada entrada é **uma linha** em português que cita a issue (`(#n)`).
- Entradas entram **somente no land**: `node tools/changelog.mjs add <Seção> "<linha>"`.
- Versões: SemVer próprio do módulo, independente do Tormenta20. A compatibilidade é documentada no `module.json`, na linha `**Compatibilidade:**` de cada versão do CHANGELOG (`node tools/changelog.mjs compat`) e no título da GitHub Release (`vX.Y.Z · Tormenta20 <verified>`).
- Release: skill `release`. Ela confirma a versão com o usuário, roda `node tools/changelog.mjs release <x.y.z>`, cria o commit e a tag assinada `vX.Y.Z`, faz `git push --atomic origin main vX.Y.Z` e acompanha o workflow até o manifesto servir a nova versão. Tags publicadas nunca são movidas.
- O workflow `.github/workflows/release.yml` publica a GitHub Release, com `module.json` e `module.zip`, quando recebe a tag, e confere a URL do manifesto depois de publicar, num job separado (`verify`) que pode ser refeito sozinho. Antes, `tools/release-guard.mjs` recusa uma tag que não seja mais nova que a última release publicada, porque a release sai marcada como `latest`. A verificação falha fechada: só um 404 (nenhuma release ainda) conta como primeira release, e qualquer outro erro da API interrompe o workflow. Os dois workflows usam o Node do `.nvmrc` e fixam as actions por SHA, atualizadas pelo Dependabot. O manifesto instalado no Foundry aponta para `releases/latest/download/module.json`, ou seja, para a última release publicada, e não para uma branch.

## Ciclo de vida (skills)

- `onboarding`: início de sessão; faz um briefing do ambiente, do repositório e do backlog e carrega o resto sob demanda.
0. `commit`: regras de commit, usadas por todas as outras skills.
1. `triage`: lista as issues abertas por prioridade (valor × complexidade). Não altera nada.
2. `issue`: investiga e abre uma issue completa, pronta para outro agente implementar.
3. `implement`: worktree, implementação, testes, commit e ciclo de review de QA (gpt-6.1-sol, no máximo 5 rodadas) até sair CLEAN; depois `make active` e o plano de teste manual.
   - `playtest`: opcional, entre `implement` e `land`; executa o plano de teste manual no Foundry real com Playwright e grava as evidências em `.work/playtest.md`.
4. `land`: squash na main, entrada no CHANGELOG, push, comentário com as evidências, fechamento da issue e remoção da worktree.
5. `release`: anuncia, confirma a versão e os pontos abertos, gera o commit e a tag assinados, faz o push e acompanha o pipeline até a publicação.
