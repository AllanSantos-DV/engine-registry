# Pasta de conferência do `--de-arquivo` e passos da entrada da casa-de-embeddings (2026-12-27)

## A conferência usa sempre a mesma pasta

`ensure --de-arquivo --dry-run` e `import --de-pasta --dry-run` criavam uma pasta `mkdtemp` nova a cada execução. O `finally` a apagava, mas um processo morto no meio a deixava em `tmpdir` e nada a recolhia.

Agora a pasta é `engine-kit/cache/<versão do kit>/conferir-<motor>` sob o `LOCALAPPDATA` (ou `~/.cache`), com o lock `conferir-<motor>.lock` ao lado (`reservarPasta`, `kit/de-arquivo.mjs`):

- a sobra de um processo morto é apagada na rodada seguinte, e o lock de um dono morto é reclamado sem esperar;
- as pastas de versões anteriores do kit são apagadas no começo;
- uma conferência em curso do mesmo motor é esperada.

Medido em `tests/test-ensure-de-arquivo-dry-run.mjs`: 0 arquivos no cache depois da primeira rodada e 0 depois da segunda; o `tmpdir` fica com as mesmas entradas em sucesso, recusa e fetcher que lança. O teste falhou em 6 casos antes da mudança.

Reusados: `ownVersion` (`kit/update.mjs`), `alive` e `verifyRoot` (`kit/diagnose.mjs`), `dropFile` e `dropStaleLock` (`kit/trust.mjs`), `LOCK_STALE_MS` (`kit/provision.mjs`). O `claimLock` do `provision` não foi exportado porque o fecho do runtime não tem folga. Teto do ferramental: 180450 → 182159, medido. A revisão do diff pediu três ajustes, cada um com caso no mesmo teste: a falha ao apagar a pasta vira recusa com o caminho (`planoDeArquivo` não lança), a pasta de versão anterior em uso fica, e `EPERM` persistente no lock falha em segundos.

## Entrada da casa-de-embeddings 0.3.18, a aplicar quando o artefato assinado chegar

1. A sessão da casa publica a release `casa-de-embeddings-v0.3.18` no registry, com o asset, o `.sha256` e o `.sig`.
2. No mesmo commit: `version` 0.3.18 em `manifest.json`, a linha do README e o card da vitrine.
3. `node kit/verify-release.mjs casa-de-embeddings` em HOME isolado: exit 0.
4. `npm test` (inclui `tests/test-readme-versions.mjs`), commit em develop e, depois, o caminho normal até a main.

Até lá a entrada fica em 0.3.16.
