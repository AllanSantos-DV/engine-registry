# `/health` que exige autenticação: `shutdown` recusado e `doctor` dizendo TRAVADO (2026-12-28)

Achado no exercício do kit instalado, depois da suíte completa verde.

## O que foi visto

- `engine-kit doctor`: `client-harness` v0.4.2 com o processo no ar aparecia como `TRAVADO`, com `/health` respondendo HTTP 401.
- O daemon do `client-harness` 0.4.2 (`src/daemon.mjs`) trata `/shutdown` com o `x-shutdown-token` antes da autenticação, e exige `Authorization` para o restante, inclusive `/health`.
- O `shutdown` do kit sondava o `healthPath` sem credencial e só enviava o token com 200 ou 503. Resultado: `engine-kit stop client-harness` e a parada antes de atualizar ou voltar de versão eram recusadas.
- A 0.2.22, publicada, enviava o `POST` sem sonda (`git show main:kit/lifecycle.mjs`): a recusa é regressão da 0.2.23. O estado `TRAVADO` é anterior, pela mesma causa.

## Por que os testes não pegaram

Os daemons falsos respondiam `/health` sem credencial. O teste da sonda listava o 401 entre as respostas de um listener alheio.

## O que mudou

- `kit/lifecycle.mjs`: 401 é aceito pela sonda. 404, 403 e 500 continuam recusando sem enviar o token.
- `kit/diagnose.mjs` (`lifeOf`): 401 é `VIVO`. O `probeHealth` não muda, porque decide o reaproveitamento de daemon no `ensureEngine`.
- O kit não envia o token de serviço do motor no `/health`.

- `stop --dry-run` (verbo novo nesta versão) decidia por conta própria, com o `urlCommand`, e divergia do `stop`: "nada vivo" para o motor protegido, para o travado e para o listener alheio. Passa a usar a decisão do próprio `shutdown`, que com `dryRun` para antes do `POST`.

## Limites

- Um listener alheio que responda 401 recebe o pedido de desligamento com o token, como já recebia o que respondesse 200. O token só é enviado com o pid do anúncio vivo. A 0.2.22 o enviava a qualquer listener.
- `discover` (cliente), `url` e `engine_url` continuam reconhecendo só 200 e 503: quem usa o daemon não o adota sem o health aberto.
- Um daemon religável que respondesse 401 seria desligado e o que sobe não seria reconhecido, igual à 0.2.22. Nenhum motor religável do registry pede autenticação no health; o README passa a dizer o requisito.

Prova: `tests/test-shutdown-confirma-o-motor.mjs` (três casos de 401) e `tests/test-dry-run-stop-unpin-trust.mjs` (o plano dos daemons protegido e travado e a recusa do listener alheio), vermelhos antes e verdes depois.
