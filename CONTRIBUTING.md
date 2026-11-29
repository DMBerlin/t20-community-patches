# Como contribuir

Obrigado pelo interesse! Este módulo corrige bugs confirmados do sistema **Tormenta20** no Foundry VTT e implementa regras dos livros que o sistema ainda não tem. Contribuições de código, testes, traduções e relatos de bugs são bem-vindas.

## Antes de começar

- **Relate um bug ou proponha uma regra** pelos [modelos de issue](https://github.com/DMBerlin/t20-community-patches/issues/new/choose). Uma issue com reprodução e a versão do sistema poupa muito tempo.
- Bugs que só o sistema pode corrigir também devem ser relatados [no repositório do Tormenta20](https://gitlab.com/vizael/Tormenta20/-/issues).
- Para mudanças grandes, abra uma issue antes do PR para combinar a abordagem.

## Princípios

- **Nunca** edite arquivos do Tormenta20 nem do core do Foundry. Toda correção é um wrapper ou uma interceptação em tempo de execução, dentro do módulo.
- Corrija só o que está comprovadamente quebrado, seguindo a intenção do sistema.
- Toda correção tem os modos Automático, Desligado e Forçar, é limitada às versões afetadas (`system.affected`) e, sempre que possível, tem um teste em tempo de execução (`isNeeded`).

As convenções completas (camadas, contrato de uma feature, diagnóstico, auditoria) estão em [`AGENTS.md`](AGENTS.md). Leia pelo menos as seções "Camadas e fronteiras" e "Contrato de uma feature" antes de escrever código.

## Ambiente

Requisitos: Node.js 22 ou mais novo (o CI usa a versão do [`.nvmrc`](.nvmrc)), `make` e git. O Foundry VTT só é necessário para testar no jogo.

```bash
git clone https://github.com/<seu-usuário>/t20-community-patches.git
cd t20-community-patches
npm ci
make check        # sintaxe, lint e testes: o mesmo comando do CI
```

Para testar no Foundry, crie um link simbólico da pasta do repositório em `Data/modules/t20-community-patches` (o `make active` faz isso no layout de worktrees do mantenedor; ver `AGENTS.md`). Com a pasta do bundle do sistema instalada, `make audit` confere os patches contra o Tormenta20 sem abrir o Foundry.

## Fluxo de um PR

1. Faça um fork e crie uma branch a partir da `main`.
2. Implemente a mudança:
   - lógica de decisão em funções puras, testadas em `tests/<id>.test.mjs`;
   - integração com o Foundry fina, só pelo `ctx` (os globais do Foundry ficam em `scripts/platform/`, e o lint garante isso);
   - textos da interface em `lang/pt-BR.json` **e** `lang/en.json`;
   - a tabela "Correções" ou "Regras opcionais" do [`README.md`](README.md) atualizada.
3. Rode `make check` até passar sem erros. O número de avisos do lint não pode subir.
4. Commits seguem [Conventional Commits](https://www.conventionalcommits.org/), em inglês e numa linha só, por exemplo `fix(conditions): keep the upgrade chain on unlinked tokens (#42)`.
5. **Não** edite o `CHANGELOG.md`: a entrada é escrita na integração. Descreva a mudança no PR.
6. Abra o PR preenchendo o modelo: o que muda, a issue, como testou e em que versões do Foundry e do Tormenta20.

## Idioma

A documentação, as issues e os PRs são em português (pt-BR). As mensagens de commit são em inglês. A interface do módulo é traduzida nos dois idiomas.

## Conduta

Ao participar, você concorda com o [Código de Conduta](CODE_OF_CONDUCT.md).
