# Rollback sem pasta anterior e âncora dos caminhos do servidor (2026-12-26)

Duas lacunas que as notas `2026-12-26-rollback-do-ensure-e-doctor-fix.md` e `2026-12-26-bin-e-estado-dos-motores.md` deixaram abertas.

## A. Rollback do `ensureEngine` sem a pasta anterior

Defeito (provado antes de corrigir, `tests/test-rollback-automatico.mjs`): quando o motor novo não sobe e `<bin>.old-<pid>` não existe mais (apagada por fora), o bloco do rollback fazia `shutdown`, `rmTree(bin)` e só então `renameRetry(previousDir, bin)`. O rename falhava com ENOENT e o motor ficava SEM versão nenhuma no disco (a falha "bin sumiu").

Correção (`kit/index.mjs`): a conferência `existsSync(previousDir)` entra no mesmo `try` que já devolvia a falha da volta, antes de qualquer `shutdown` ou `rmTree`. Sem a anterior, nada é apagado: o `bin` novo (que não sobe) continua onde está e o retorno é `available:false` com `<razão do lifecycle>; a volta para v<anterior> falhou (não há versão anterior para voltar); pasta anterior: <caminho>`. Os dois fracassos da volta (anterior ausente, rename que falha) saem pela mesma mensagem; a cauda mudou de "a versão anterior está em" para "pasta anterior:" porque agora o caminho pode apontar para uma pasta que não existe.

Teste: a v1.4.0 do motor-fantasma apaga `bin.old-*` ao subir e sai com código 1. Antes: `bin` ausente e razão sobre ENOENT (2 falhas). Depois: `bin` com a v1.4.0, razão com "não há versão anterior" e o caminho `bin.old-`. O caminho normal (anterior presente, volta e sobe, `rolledBack`, sem sobras) segue nos casos já existentes do mesmo arquivo, todos verdes.

Fica de fora (não pedido): a versão ruim não entra em quarentena nesse caminho (o `recordSwap` do rollback não roda); o próximo `ensure` tenta a versão ruim de novo.

## B. Âncora de `shutdownPath`, `updatePath` e `healthPath`

### Histórico do manifest (214 commits de `manifest.json`, lidos um a um com `git show <commit>:manifest.json`)

Os três campos ficam em `runtime.*` do descritor (`shutdownPath`: `shutdown` em `kit/lifecycle.mjs` e `kit/religar.mjs`; `updatePath`: o POST com token de `updateCommand` em `kit/inspect.mjs`, via `discover` e `resolve`; `descritorRecusado` os valida como caminho de servidor local).

| motor | campo | mudou? | valores | commit |
|---|---|---|---|---|
| vox-engine | healthPath | SIM | `/health` -> ausente (transporte passou de http para pipe, v0.22.8 -> 0.23.0) | 025baf3 (2026-07-28) |
| vxk | shutdownPath | SIM | ausente -> `/shutdown`, na MESMA versão 0.19.0 | dd13a06 (2026-10-28) |
| vxk | healthPath | SIM | ausente -> `/health`, mesma versão 0.19.0 | dd13a06 |
| mcp-gateway | shutdownPath | SIM | ausente -> `/admin/shutdown`, na MESMA versão 0.17.7 | 538c44d (2026-11-12) |
| todos os outros (embed-house, client-harness, casa-de-embeddings, motor-de-grafo e o linux-x64) | shutdownPath, healthPath | não | fixos desde que o motor entrou | |
| todos | updatePath | NÃO, nunca mudou | só existe em motor-de-grafo e motor-de-grafo-linux-x64, `/api/v1/server/update` desde a entrada (c766c26, ba23305); ausente nos demais | |

Os motores publicados (vxk 0.19.0 a 0.23.1, mcp-gateway 0.17.7) tinham release com tag no repositório quando o descritor mudou: a mudança foi só do registry, sem versão nova do motor. Não há tag de versão do kit no repositório; o "kit antigo" é o manifest embarcado de um commit antigo.

### Como um kit antigo reagiria

Um kit com a âncora e com o embarcado de antes do commit dd13a06 (vxk sem `runtime`) leria do registry o `runtime.shutdownPath "/shutdown"` do vxk e o `desvioDoEmbarcado` recusaria o motor inteiro: `vxk: runtime.shutdownPath "/shutdown" difere do embarcado "": o registry não decide onde o kit instala e apaga`. O mesmo para o `shutdownPath` do mcp-gateway e o `healthPath` do vxk. O registry ficaria sem poder acrescentar um endereço a um motor já embarcado até cada consumidor atualizar o kit: o oposto de "o registry publica o motor novo, o kit antigo o instala". Por isso `shutdownPath` e `healthPath` NÃO foram ancorados.

### O que foi ancorado

Só `runtime.updatePath` (nunca mudou). A lista de pares do `desvioDoEmbarcado` ganhou o campo (o `runtimeFile` e o `updatePath` saem de um `map` sobre dois nomes). Diferença para os outros pares: o `updatePath` é rota de servidor, não arquivo, então é comparado com `!==` e não com `path.relative` (que ignora caixa no Windows e normaliza `..` e barra final, e `/API/V1/SERVER/UPDATE` ou `/…/update/` são outras rotas). Ausente vale ausente: motor embarcado sem `updatePath` (vxk) não ganha um por declaração do registry, e um que tem não o perde.

`install.entry` fica como está (confinado ao `extractTo`, conferido no staging).

Teste (`tests/test-ancora-updatepath.mjs`): antes, o registry com `updatePath` apontando para o `shutdownPath` do mesmo motor, para o mesmo caminho com outra caixa, com barra final ou com `/server/../server/`, ou omitido, ou acrescentado ao vxk, era aceito e o `ensure` instalava (11 falhas); depois, `ensure` e `resolve` recusam citando motor, campo, valor declarado e embarcado, e nada é baixado. O descritor igual ao embarcado instala, o motor fora do embarcado segue só com a regra de caminho do servidor, e `shutdownPath`/`healthPath` diferentes do embarcado seguem resolvendo (a decisão acima, travada em teste).

Risco que fica: o `updatePath` nunca mudou até hoje, mas o padrão do histórico é um motor ganhar o endereço administrativo depois (vxk e mcp-gateway ganharam o `shutdownPath` com a versão já publicada). Se um motor embarcado sem `updatePath` ganhar um updater, o kit que embarca o manifest sem ele o recusará até atualizar. Alternativa não construída: ancorar só a mudança de um valor já embarcado (embarcado ausente aceita qualquer caminho de servidor local; embarcado com valor exige o mesmo). Cobre "o registry troca o endereço que já existe" e não quebra o padrão de acrescentar; não cobre acrescentar. Decisão do dono.

## Orçamento (`node kit/budget.mjs`, bytes de código do runtime)

Antes 53908/54000. Depois 53999/54000.

- A, rollback: +72 B (`index.mjs`; a primeira versão, com retorno separado, custou +164 B; fundir a conferência no `try` que já devolvia a falha da volta pagou 92 B).
- B, âncora do `updatePath`: +32 B (`provision.mjs`).
- Dedup honesta: -13 B. A chave `${process.platform}-${process.arch}` era calculada em `resolve.mjs` (`target`) e de novo em `desvioDoEmbarcado`; `target` passou a viver em `provision.mjs` (o `resolve` a importa e reexporta, a API pública não muda).
- Saldo: +91 B, folga final 1 B.

O ferramental (180552/180000 no momento da medição) estoura por trabalho de outros builders (`diagnose.mjs`, `doctor.mjs`, `fetch.mjs`), não por estes dois itens: nenhum arquivo de ferramental foi tocado aqui.

## Fontes lidas

Acessadas em 2026-12-26 (repositório): `kit/index.mjs` (`ensureEngine`), `kit/provision.mjs` (`desvioDoEmbarcado`, `descritorRecusado`), `kit/resolve.mjs`, `manifest.json` e seu histórico (`git show <commit>:manifest.json` nos 214 commits que o tocaram; commits 025baf3, dd13a06, 538c44d, c766c26, ba23305), `tests/test-ancora-runtimefile.mjs`, `tests/test-ancora-do-embarcado.mjs`, `tests/test-rollback-automatico.mjs`, `docs/research/2026-12-26-rollback-do-ensure-e-doctor-fix.md`.
