# Download do verify-release: inatividade, teto e retomada por Range (2026-12-14)

## Sintoma

`anonymousGet` (usado por `verify-release` e `verifyAppRelease`) baixava o asset inteiro com `AbortSignal.timeout(300000)`. O `.tgz` de 870 MB da casa-de-embeddings 0.3.12 num link de 0,84 MB/s nunca cabia em 5 min, então a prova abortava e o `publish-manifest` não enviava o manifest (o registry seguia em 0.3.11).

## O que mudou

| Item | Antes | Agora |
|---|---|---|
| Prazo | total fixo de 300 s | inatividade (`idleMs`, 120 s sem byte) e teto absoluto (`maxMs`, 6 h) |
| Observabilidade | nenhuma | progresso a cada 15 s; na falha, motivo, MiB recebidos e próxima ação |
| Conexão cortada no meio | erro `terminated` | retomada com `Range: bytes=<recebido>-` até 10 vezes; servidor que não responde 206 falha alto |
| Verificação | sha256 e assinatura | igual: digest e assinatura sobre o arquivo inteiro, mais a metade negativa |

A linha da conexão cortada veio da prova real: a primeira tentativa terminou com `terminated`, não com o prazo, o que mostrou que prazo por inatividade sozinho não bastava para 870 MB.

## Prova

`tests/test-verify-release-inatividade.mjs` (na lista do `npm test`), servidor em 127.0.0.1: lento e contínuo passa com o total maior que o prazo; parado no meio aborta; teto absoluto aborta; conexão que cai é retomada e o arquivo sai íntegro; servidor sem Range falha alto; 404 falha. `npm test`: exit 0, 107 suítes verdes. Prova real: `publish-manifest casa-de-embeddings --version 0.3.12` terminou com exit 0 e o manifest da main fixa 0.3.12.

## Fontes aplicadas

- `2026-11-18-download-em-fluxo.md`: o mesmo desenho de prazo por inatividade do `fetchArtifact`; aqui o `verify-release` mantém o `Buffer` (callers inalterados) e só troca o prazo.
- `2026-11-12-backlog-tecnico-g2-o-p-e-verify-release.md`: a prova negativa (adulterado recusado) ficou intacta.
- `2026-11-11-conflito-do-readme-na-mescla-do-publish.md`: o fluxo do publish (worktree a partir da main, mescla na develop) exigiu a correção na main antes do publish, porque o worktree usa o `verify-release` dela.
- Orçamento: ferramental 141700 → 143500 em `kit/budget.mjs`.
