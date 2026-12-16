# Funções irmãs aditivas depois do kit 0.2.22 (2026-12-16)

Origem: lente de funções irmãs (subagente haiku, esforço alto, só código e documentação, tip `08653ad`). Os quatro candidatos eram aditivos e foram tratados direto.

## Construído

| Candidato | O que ficou | Prova |
|---|---|---|
| `doctor --fix --dry-run` e plano no `engine_doctor` | `decisaoDoFix` e `planoDoFix` (`kit/diagnose.mjs`) são a mesma decisão que o `--fix` aplica; o dry-run nunca religa daemon, instala nem apaga. `engine_doctor` ganha `plano` | `tests/test-doctor-fix-dry-run.mjs` |
| `--dry-run` em `stop`, `unpin` (`--todos` incluído) e `trust --restaurar` | `stopCommand`, `unpinCommand` e `trustRestoreCommand` aceitam `dryRun`; a validação do `.bak` foi extraída e é a mesma | `tests/test-dry-run-stop-unpin-trust.mjs` |
| `engine_verify_release` de todos os instalados | `todos: true` enfileira uma conferência por motor (a fila de uma por vez) e devolve um job; `engine_verify_release_job` mostra o progresso. Estado em memória, 20 jobs | `tests/test-mcp-verify-todos.mjs` |
| `maxVersion` depois da volta automática | `recordSwap` com `via: "rollback"` regrava a maior vista como a versão que voltou | `tests/test-maxversion-volta.mjs` |

Cada teste novo foi visto falhando antes da implementação.

## Não construído: aviso de trocas repetidas no `doctor`

Só valia com um caso real no histórico. `~/.engine-kit/history.jsonl` desta máquina tem 13 linhas: trocas de versão sempre para a frente (`auto-update`) e três `ensure` seguidos de `null` para 0.17.15 do mcp-gateway, que são instalações repetidas de teste, não versões alternando. Nenhum caso encontrado.

## Limites e decisões

- `doctor --fix --dry-run` sai com exit 1 quando há ação ou erro; só "pular" sai 0, como o `--fix` real.
- `stop --dry-run` confere anúncio e pid antes de falar com a porta; um daemon travado (pid vivo, `/health` sem resposta) aparece como "nada vivo", enquanto o `stop` real tentaria o pedido.
- Teto do ferramental: 148200 → 155500 → 158000 (planos aditivos, depois a tool de job). Runtime: 38980 de 39000; o teto de 39 KB está amarrado à cifra da vitrine, por isso não foi subido.
- Um job do `engine_verify_release_job` descartado (o 21º derruba o mais antigo) devolve "job desconhecido"; a conferência em andamento termina e o resultado é perdido.

## Fontes

Código e testes do próprio repositório (`kit/`, `tests/`), `docs/BACKLOG.md` e as pesquisas de 2026-11-12 (backlog técnico, trust atômico e stop sem pid, backlog zerado e doctor pelo bin) e 2026-11-11 (conflito do README na mescla do publish). Nenhuma fonte externa.
