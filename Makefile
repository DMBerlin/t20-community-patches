# Development commands. Run them from the worktree you are working on.
SHELL := /bin/bash
.DEFAULT_GOAL := help

.PHONY: help test lint check audit audit-promote active active-status worktree package

help: ## List commands
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-15s %s\n", $$1, $$2}'

test: ## Run unit tests
	@node --test "tests/*.test.mjs"

# Ratchet: lower it when warnings are fixed, never raise it.
LINT_MAX_WARNINGS := 110

lint: ## Lint (ESLint): layer boundaries, size and style; fails above LINT_MAX_WARNINGS warnings
	@npx --no-install eslint --max-warnings $(LINT_MAX_WARNINGS) .

check: ## Syntax-check all scripts, lint, then run tests
	@find scripts tools tests -name '*.mjs' | sort | while read -r f; do node --check "$$f" || exit 1; done
	@$(MAKE) --no-print-directory lint
	@$(MAKE) --no-print-directory test

audit: ## Audit the patches against the installed Tormenta20 bundle, without Foundry (BUNDLE=path overrides)
	@node tools/audit.mjs $(if $(BUNDLE),"$(BUNDLE)")

audit-promote: ## Plan the affected.maximum bump of unchanged patches to the audited version (WRITE=1 writes)
	@node tools/audit.mjs $(if $(BUNDLE),"$(BUNDLE)") --promote $(if $(filter 1,$(WRITE)),--write)

active: ## Make Foundry load THIS worktree (symlink in Data/modules; FOUNDRY_DATA overrides the path)
	@tools/active.sh link "$(CURDIR)"

active-status: ## Show which worktree Foundry is loading
	@tools/active.sh status

worktree: ## Create/reuse the worktree of an issue: make worktree ISSUE=4 [SLUG=name]
	@tools/worktree.sh "$(ISSUE)" $(SLUG)

package: ## Build dist/module.zip and dist/module.json
	@tools/package.sh
