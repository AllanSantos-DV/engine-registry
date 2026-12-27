# `verifyAppRelease` lê cada asset inteiro em memória; `cli-nao-religavel` sem causa provada (2026-12-27)

## `kit/app-release.mjs`: o asset inteiro em memória

`verifyAppRelease` (usado por `verify-release --app` e por `fetch <app>`) baixa cada asset com `anonymousGet`, que devolve `Buffer.concat(chunks, got)`, e guarda todos em `blobs` até gravar o stage. Duas consequências medidas no código:

- **Sem teto de tamanho.** Os únicos limites são de tempo: 120 s sem dado (`idleMs`), 6 h no total (`maxMs`) e 10 retomadas (`retries`). Nenhum limite de bytes recusa um asset grande antes do download; o que o impede é a memória do processo.
- **Mais de uma cópia viva.** Os pedaços (`chunks`) e o `Buffer.concat` coexistem no fim do download, e a conferência de que a assinatura recusa o artefato adulterado cria outra cópia (`Buffer.concat([blob, Buffer.from([0])])`). Um asset de N bytes pesa até cerca de 3N no pico, e todos os assets do app ficam retidos em `blobs`.

Como contraste, o caminho de motor (`provision.mjs`) grava em fluxo, com sha256 incremental. Ordem de grandeza: o maior asset publicado neste registry é o instalador do cerne (324 809 986 bytes, motor, não app); um app desse porte passaria de 1 GiB de pico.

Decisão: item técnico fora do escopo da 0.2.23, anterior a este ciclo, sem efeito no uso (não entra no backlog do produto). Correção prevista: gravar em fluxo no stage com sha256 incremental, como `streamToDisk`, e conferir a assinatura sobre o digest.

## `cli-nao-religavel` (tests/test-ensure-religa-daemon.mjs): causa não provada

Sintoma visto sob carga em rodadas anteriores: a linha "daemon derrubado e NÃO religado por este comando" não aparecia na saída do CLI.

Caminho do aviso: `religador().antes()` define `orfao = !religavel(engine) && s.stopped === true`, e `religar()` só emite o aviso nesse caso (`kit/religar.mjs`). `stopped` só é `true` quando `shutdown` chegou a derrubar um processo; `shutdown` devolve `{ok:true, stopped:false}` (sem aviso) quando `rt.port` falta, quando `waitExit(rt.pid, 0)` diz que o pid morreu, ou quando o anúncio sem pid não está fresco.

O que foi tentado:
- três rodadas completas do arquivo, sem carga, todas verdes (106 OK cada);
- leitura do caminho: o único ponto sensível ao tempo é a sonda de 2 s do `/health`, que desde o gate do token só deixa o pedido seguir (resposta 200/503, sem resposta no prazo ou conexão recusada); nenhum outro prazo curto no caminho do aviso;
- o cenário não foi reproduzido sob carga: a regra da máquina proíbe teste de estresse que sature CPU ou memória.

Hipótese mais provável, não provada: sob carga, o daemon falso ainda não havia gravado o anúncio quando o CLI rodou `shutdown`, que devolveu `stopped:false`. O cenário agora espera o anúncio por evento antes de rodar o CLI (`esperarAnuncio`), o que fecha essa janela. Se voltar a falhar, o log completo da rodada normal (`> arquivo`) mostra qual das três saídas de `stopped:false` foi tomada.

## O que vai no pacote npm

`package.json` `files`: `kit`, `consumers`, `manifest.json`, `README.md`, `CONTRATO-MOTOR.md`, `LICENSE` (exceto `kit/.token-guard`). A pasta `tools/` não vai: `tools/gerar-audio-apresentacao.mjs` e `tools/medir-audio-apresentacao.mjs` (chamam `ffprobe` do PATH) são ferramentas do repositório. Conferido na extração do `npm pack` do tip: só `CONTRATO-MOTOR.md`, `LICENSE`, `README.md`, `consumers`, `kit`, `manifest.json` e `package.json`.
