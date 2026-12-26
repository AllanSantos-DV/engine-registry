# Rollback do `ensure` e `doctor --fix`: o `.old-<pid>` sem lock (2026-12-26)

Pergunta do dono: `ensure` e `doctor --fix` podem pegar o mesmo lock? Se o conserto é pequeno, corrija; senão, custo e chance real.

## Fatos (leitura do código)

- Quem toma o lock: só o `provision` (`kit/provision.mjs`, `claimLock`, `openSync(lock, "wx")` em `<home>/provision.lock`). O `ensureEngine` chama o `provision`, e o `doctor --fix` também (kit/doctor.mjs, laço `pending`). Os dois competem pelo MESMO arquivo: o segundo espera até `lockWaitMs` o instalado servir e, no fim, recusa com `provision-locked-timeout`.
- O lock é reclamado só por idade (`dropStaleLock`, kit/trust.mjs:53, mtime > `LOCK_STALE_MS` = 120 s); o `provision` não olha o pid gravado nele. O batimento renova o mtime a cada `lockStaleMs / 3` (40 s).
- Janela do lock no `ensure`: de `claimLock` (provision.mjs:265) até o `finally` (provision.mjs:292), cobrindo download, extração, troca (`<bin>.old-<pid>` criado em :286) e o `rmTree(aside)`. Com `keepPrevious: true` (o `ensureEngine` sempre passa, kit/index.mjs:68) a pasta anterior não é apagada e o lock é solto mesmo assim.
- Depois do `finally`, o `ensureEngine` roda `lifecycle` (`bootTimeoutMs` default 60 s, lifecycle.mjs:119) e, se o motor novo não sobe, `shutdown`, `rmTree(bin)` e `renameRetry(previousDir, bin)` (index.mjs:68). Sem falha, `rmTree(previousDir)` (index.mjs:70). Toda essa janela tem `.old-<pid do ensure>` e nenhum lock.
- O `doctor --fix` varre sem pegar lock: `leftovers` (kit/diagnose.mjs:95-109) só LÊ o lock. Ele pula (`left: []`) quando o mtime do lock é menor que `LOCK_STALE_MS` ou quando o pid gravado no lock está vivo (`process.kill(pid, 0)`; EPERM conta como vivo, ESRCH como morto). Com o lock apagado (o caso da janela acima), `readFileSync` lança ENOENT, o `catch` ignora e a varredura segue: `<bin>.old-<dígitos>` era sobra sem olhar o pid.
- A janela real é, portanto, `lifecycle` + rollback do `ensureEngine` (até ~60 s, mais o `shutdown`), e só importa se o motor novo falha em subir.
- A varredura é calculada em `diagnoseEngines` e apagada depois em `doctor.mjs` (linhas 76-83), sem reconferir: sobra uma janela residual de segundos entre as duas.

## Defeito provado

`tests/test-doctor-sobra-old-pid-vivo.mjs`, antes da correção: com `<home>/bin.old-<process.pid>` (pid vivo), `bin` novo presente e sem lock, o `--fix` removia o `.old-<pid vivo>` e o plano do `--dry-run` o listava (2 FALHA(S)).

## Correção (ferramental, `kit/diagnose.mjs`)

- `leftovers` só lista `<bin>.old-<pid>` quando `!alive(pid)`; `alive` é o helper que já existe no módulo (`process.kill(pid, 0)`, EPERM = vivo).
- A checagem do lock passou a usar o mesmo `alive` no lugar do `process.kill` inline: mesmo comportamento (EPERM vivo, ESRCH morto, pid inválido morto), menos código.
- Dry-run e `--fix` usam o mesmo `leftovers`, então o plano e a ação concordam.
- Orçamento: ferramental 178128 -> 178156 B (+28); runtime intocado (a correção não mexe no ciclo de vida do lock).

## `keepPrevious` legítimo

Só o `ensureEngine` e consumidores diretos do `provision` passam `keepPrevious`; o `doctor --fix` não passa. `.old-<pid>` de pid morto continua sobra e continua sendo apagada: nada indica um dono, e o pid do nome é o único sinal que o kit tem. A correção só protege `.old-` cujo dono vive (o `ensure` na janela do lifecycle, ou um consumidor que chamou `provision({keepPrevious})` e ainda guarda `previousDir`). Um consumidor que quer reter a pasta além da vida do próprio processo precisa movê-la; isso fica no JSDoc de `leftovers`.

## O que continua de fora

- Reuso de pid: um pid morto reaproveitado por outro processo deixa o `.old-` até esse processo sair. Falha para o lado seguro (não apaga).
- Janela entre o cálculo (`diagnoseEngines`) e o `rmSync` do `doctor`: o `ensure` poderia começar nesse intervalo. Fechá-la exigiria reconferir no sweep ou pegar o lock no `doctor`; fechada depois com a releitura de cada sobra antes do `rmSync`, em `docs/research/2026-12-26-janela-do-sweep-de-sobras.md`.
- Hardening do runtime não feito (custa bytes do runtime, folga de 149 B): o rollback do `ensureEngine` faz `rmTree(bin)` antes de conferir `existsSync(previousDir)`. Se a pasta anterior sumir por outro motivo, o motor fica sem instalação até o próximo `ensure`, que o reinstala (a versão ruim não entra em quarentena nesse caminho, porque o `recordSwap` do rollback não chega a rodar).

## Chance real

Exige três coisas ao mesmo tempo: um `doctor --fix` rodando dentro dos até 60 s do lifecycle de um `ensure` que trocou de versão, no mesmo motor, E o motor novo falhando em subir. A troca de versão acontece uma vez por release; o `doctor --fix` é manual (nenhum agendador no kit). Chance muito baixa, consequência temporária (o próximo `ensure` reinstala).

## Fontes lidas

Acessadas em 2026-12-26 (arquivos do repositório): `kit/provision.mjs` (`claimLock`, `provision`), `kit/index.mjs` (`ensureEngine`), `kit/lifecycle.mjs` (`lifecycle`, `waitExit`), `kit/trust.mjs` (`dropStaleLock`), `kit/diagnose.mjs` (`alive`, `leftovers`, `planoDoFix`), `kit/doctor.mjs`, `tests/test-doctor-leftovers.mjs`, `docs/research/2026-11-09-anti-rollback-e-diagnostico-engine-kit-0.2.5.md`, `docs/research/2026-11-12-backlog-zerado-doctor-pelo-bin-e-campos-do-adaptador.md`. Node.js `process.kill(pid, 0)`: https://nodejs.org/api/process.html#processkillpid-signal (sinal 0 só testa a existência; EPERM = existe sem permissão).
