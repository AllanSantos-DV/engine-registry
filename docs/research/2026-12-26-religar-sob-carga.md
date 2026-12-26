# `religar` sob carga: "subiu mas não anunciou" no cenário `fake-diverge` (2026-12-26)

Pergunta do orquestrador: o produto desiste numa máquina lenta (o que a pessoa sentiria) ou só o teste? Sintoma: `tests/test-ensure-religa-daemon.mjs` falhou 2 de 4 rodadas completas sob carga com `... fake-diverge.mjs subiu mas não anunciou em 1500ms (encerrei o pid N)` e "o daemon saudável que anuncia outra versão não é morto".

## Fontes lidas

`kit/religar.mjs` (`subir`, `esperar`, `divergiu`, `religador`, `PRAZO_RELIGAR_MS`, `PISO_FILHO_MS`), `kit/lifecycle.mjs` (`launchDetached`, `waitExit`, `lifecycle`), `kit/client.mjs` (`discover`, `ensureHome`), `kit/diagnose.mjs` (`probeHealth`, 2 s por sondagem), `kit/ensure.mjs` (`religarPrazoMs`), `tests/test-ensure-religa-daemon.mjs`, `tests/_daemon-falso.mjs`, `docs/research/2026-11-26-ensure-religa-o-daemon.md`, e o log da rodada que falhou (`npmfull-er-falha-religa.log`, em volta da linha 3885).

## Como o produto decidia

- O prazo vem de `PRAZO_RELIGAR_MS` (60 s) ou de `religarPrazoMs`; `fim = Date.now() + prazoMs` é fixado no início de `subir`. O filho lançado espera até `max(fim, lançadoEm + min(piso, prazo))`: o relógio conta a partir do spawn, sem sinal de vida do filho (o primeiro sinal dele é o próprio anúncio).
- A espera (`esperar`) sondava `discover` a cada `sondaMs` (250 ms) e só parava quando o anúncio tinha a versão esperada. Anúncio saudável de OUTRA versão não parava a espera: o veredito de divergência (`divergiu`) só vinha depois do prazo inteiro.
- Estourado o prazo sem anúncio, o filho vivo é encerrado (`matar`, `process.kill(boot.pid)`) e a razão é "subiu mas não anunciou em Nms". Ou seja, o ramo pode matar um daemon que subia bem, só devagar: não há distinção entre "lento" e "mudo" antes do prazo, e o único sinal de vida observável do filho é o anúncio.

## Reprodução (carga limitada)

Rig em `.probe.tmp/carga/rig.mjs`: HOME, USERPROFILE, APPDATA, LOCALAPPDATA, ENGINE_KIT_HOME, TEMP e TMP numa pasta do repo; teste, filhos e até 2 laços ocupados de node em `/BELOWNORMAL` presos a 1 ou 2 núcleos por `/AFFINITY` (os outros 14 núcleos livres); memória livre medida a cada 2 s (a queda observada, 1 a 5 GB, é das outras sessões: os processos do teste ficam abaixo de 200 MB).

- Cenário `fake-diverge` isolado, prazo 1500 ms (o do teste antigo), 2 laços no mesmo núcleo: 3 de 3 voltas falharam com a mesma saída do log do orquestrador (a 4a volta caiu antes, no preparo: `o daemon v1 não anunciou`, outro relógio fixo de 10 s no fixture). Sem carga: 0 falhas.
- Latência sem o kit (`latencia.mjs`): um node que sobe um servidor e escreve o anúncio leva 0,4 a 0,7 s sem carga; com 2 laços em 2 núcleos, 3 a 8,5 s; com 2 laços em 1 núcleo, 10 a 31 s. O filho "devagar" do teste é uma máquina de 5 a 60 vezes mais lenta; o limite de 1500 ms só cobria 3 vezes.

## Veredito: dos dois

- Produto: o veredito de "versão diferente" esperava o prazo inteiro mesmo com o daemon saudável já anunciado. Na prática, uma pessoa com um motor que anuncia versão diferente da do registry (a versão do `package.json` não bate com a que o daemon anuncia, por exemplo) esperava 60 s para ouvir "anuncia vX, esperado vY". Medido: 40928 ms para um prazo de 40000 ms com o daemon anunciando em menos de 1 s. Esse atraso forçava o teste a usar um prazo curto (1500 ms) e criar a corrida entre relógios.
- Teste: o prazo curto de 1500 ms disputava com a partida fria do node do filho. Com o veredito no primeiro anúncio, o cenário não precisa de prazo curto.
- Não é defeito do produto desistir aos 60 s: é o contrato (o mesmo do `ensureHome`) e nenhuma máquina de 3x de lentidão chega perto. O que o produto ainda faz é encerrar um daemon que passou de 60 s sem anunciar; não há sinal de vida do filho além do anúncio que permita distinguir lento de mudo, então isso ficou como está.

## Correção

- `kit/religar.mjs`: `esperar` agora para no primeiro anúncio saudável de qualquer versão (`olhar`); o `certa(o)` decide se é a versão esperada. A versão diferente cai no mesmo caminho pós-espera de antes (`divergiu`, o filho que perde é encerrado, o saudável de outra versão segue vivo). `noAr` saiu (substituído por `certa`), `divergiu` reusa `certa`. A contagem de sondagens do caminho feliz e do prazo estourado é a mesma de antes.
- `tests/test-ensure-religa-daemon.mjs`: cenário novo "a versão diferente é veredito do primeiro anúncio saudável, não do fim do prazo" (prazo 120 s, exige o veredito em menos da metade); o `fake-diverge` e o `+build` usam o prazo padrão do produto em vez de 1500/3000 ms; o preparo espera o anúncio da v1 por até 30 s (`esperarAnuncio`, que agora é uma só).
- Vermelho antes: `FALHA o veredito veio quando o daemon anunciou... — 40928ms para um prazo de 40000ms`. Verde depois: mesmo cenário em 28 s no total, sem carga; 3 rodadas completas com 2 laços em 2 núcleos, o `fake-diverge` passou nas 3.

## Evento ou sondagem (regra zero)

O processo que sai tem evento (`exit` do filho, já escutado em `launchDetached` e lido como `boot.dead`); o anúncio é um arquivo que poderia ser observado por `fs.watch`, mas o que a espera precisa é a prontidão do `/health` de um processo de outro dono, que não emite evento. A sondagem de 250 ms (no máximo até o prazo) continua sendo a leitura honesta dessa prontidão; o que a correção removeu foi esperar o prazo inteiro depois de o evento relevante (o anúncio saudável) já ter acontecido. `waitExit` de um pid que não é filho também não tem evento em Node.

## Orçamento

`kit/religar.mjs`: 5496 para 5444 bytes de código (-52, ferramental). `lifecycle.mjs` e `ensure.mjs` sem mudança.

## O que sobrou

Sob 2 laços em 2 núcleos (5 a 10 vezes mais lento), outros cenários do mesmo arquivo, também com prazo curto fixo no teste (3000 a 6000 ms) e anúncio do "outro daemon" dentro do prazo, falharam em algumas das 3 rodadas completas: `piso-filho`, `filho-perde`, `filho-perde-igual`, `sem-pid`, `so-no-fim-*` (o fixture `SO_NO_FIM` exige duas sondagens com menos de 500 ms de intervalo) e o `cli-nao-religavel` (saída do CLI sem a linha de aviso). É a mesma classe de corrida entre relógios; não faz parte do `fake-diverge` e ficou para o backlog.
