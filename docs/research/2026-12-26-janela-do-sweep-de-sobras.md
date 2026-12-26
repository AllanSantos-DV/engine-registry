# A janela entre listar e apagar as sobras do `doctor --fix` (2026-12-26)

Pergunta do dono: entre o `leftovers` (diagnóstico) e o `rmSync` (sweep do `--fix`), algo em uso pode ser apagado?

## Fatos (leitura do código)

- O diagnóstico (`diagnoseEngines`, kit/diagnose.mjs) chama `leftovers` por motor e guarda a lista em `row.left`; o `planoDoFix` a junta com `staleVerify()`. O `--fix` só apaga depois, e antes dele rodam o `/health` de cada motor (até 2 s) e a resolução no registry: o intervalo é de segundos, não de microssegundos.
- `leftovers` só consulta o `provision.lock` e o pid do `.old-`. Quem cria o lock é só o `provision` (`claimLock`, `openSync(lock, "wx")`, kit/provision.mjs); o helper não é exportado e fica no runtime, que o doctor não deve tocar.

## Caso a caso

- `<asset>.<uuid>.part`: o `provision` grava um uuid novo por tentativa. Um `ensure` que começa depois da listagem não pode colidir com o nome já listado. Seguro sem correção.
- `stage-<semver>` do MESMO motor e versão: colidia. O `provision` toma o lock e faz `rmTree(staging); mkdirSync(staging)` no mesmo nome que o sweep já listou (a sobra de uma instalação interrompida dessa versão). O `rmSync` do sweep então apagava o staging em uso: a extração falha (instalação abortada, fail-closed) ou, se a remoção cai entre a conferência dos hashes e o `rename(staging, bin)`, o `bin` pode entrar sem arquivos que o registro de hashes lista (o `doctor --verify` aponta ADULTERADO depois). Defeito real, janela estreita.
- `<bin>.old-<pid>`: o pid morto na listagem pode ser reaproveitado por um processo que vira o `ensure` com troca de versão; o `provision` apaga o `.old-<pid>` existente (`rmTree(aside)`) e cria o seu com a versão anterior, que o rollback do `ensureEngine` restaura. O `rmSync` do sweep apagaria essa volta. Pid reciclado exatamente nesse número e troca de versão dentro da janela: muito improvável, mas o custo de fechar é o mesmo da correção abaixo.
- Cache de conferência (`verify/`): um `fetch` pode reescrever uma entrada depois da listagem. O `fetch` em curso escreve agora; apagá-la estraga a conferência dele.

## Correção (ferramental, `kit/diagnose.mjs`)

`limparSobras(rows, sobras, log)` substitui o laço do `doctor`: antes de cada `rmSync`, relê a sobra com a mesma regra da listagem. Se ela tem dono nas linhas do diagnóstico, repete `leftovers(engine)` (lock fresco ou pid do lock vivo: nada é sobra; `.old-` com pid vivo: não é sobra); se é entrada do cache de conferência, repete `staleVerify()`. O que deixou de ser sobra sai como `mantido (em uso)` e não conta como falha. O doctor só lê o lock; tomar o lock seria mexer no `provision` (runtime).

Resta o intervalo entre a releitura e o `rmSync` do mesmo caminho: microssegundos, sem como fechar sem tomar o lock. Aceito.

## Prova

`tests/test-doctor-janela-sobras.mjs` roda as duas fases em sequência e muda o disco entre elas: lock tomado e o mesmo `stage-<semver>` recriado, lock vencido (a mesma sobra é apagada), `.old-` cujo pid vive, entrada do cache de conferência reescrita. Antes da correção, três desses casos apagavam o que estava em uso (3 FALHA(S)); depois, nenhum.

Fontes lidas, 2026-12-26 (arquivos do repositório): kit/diagnose.mjs (`leftovers`, `staleVerify`, `planoDoFix`), kit/doctor.mjs, kit/provision.mjs (`claimLock`, `provision`), kit/trust.mjs (`dropStaleLock`), docs/research/2026-12-26-rollback-do-ensure-e-doctor-fix.md.
