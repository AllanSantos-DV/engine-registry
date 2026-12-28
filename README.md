# engine-registry

Repositório (marketplace) de **MOTORES independentes** e, em uma seção separada, de aplicativos
distribuídos. O `engine-kit` continua lendo somente `manifest.engines`.

O registry não é um motor que acopla outros motores: é a prateleira de onde cada motor é baixado,
conferido e atualizado. Cada motor tem a própria release, a própria chave de assinatura e a própria
versão; nenhum motor declara dependência de outro no manifest, e cada um recebe atualizações
separadamente (e pode ser fixado sozinho com `engine-kit pin`).

Um motor **não é um plugin**: não se instala pela vitrine de extensões, não tem `hooks` nem
`extensions`. Ele é **infraestrutura**: instala **uma vez por máquina** em `~/.<motor>` e serve
**N consumidores** (Copilot, Claude Code, Cursor, VS Code, scripts…), sem depender do host.

```
extensões/plugins  ──declaram──►  engine-kit  ──resolve──►  engine-registry
   (voice-chat,                  (esta lib)     provision      (manifest.json)
    modo-auto,                                  lifecycle           │
    mcp-bridge…)                                    │               ▼
                                                    └──────►  ~/.<motor>  (1 por máquina)
```

## Por que existe

Antes, cada plugin carregava seu próprio `boot.mjs` com a lógica de "achar ou baixar o motor" —
o mesmo código copiado em cada consumidor. Um motor novo obrigava a repetir tudo. Aqui a lógica
vive num lugar só e o consumidor apenas **declara a dependência**.

## Motores registrados

| Motor | Versão | Tipo | O que faz |
|---|---|---|---|
| `embed-house` | 1.0.5 | `daemon` (http) | Casa de embeddings (MiniLM-L6-v2, 384-dim): carrega o modelo uma vez e serve vetores a N consumidores. |
| `vox-engine` | 0.33.8 | `daemon` (pipe), **self-managed** | Motor de voz (STT/TTS) compartilhado, com auto-unload quando ocioso. Traz o próprio instalador e updater. |
| `mcp-gateway` | 0.17.23 | `daemon` (http) | Agregador MCP: conecta uma vez em cada servidor MCP e reexpõe tudo num endpoint único. |
| `neural-link` | 0.7.16 | `cli` | Dispatcher adaptativo de hooks: recebe o evento por stdin, pontua os handlers e devolve uma decisão composta. |
| `vxk` | 0.24.7 | `cli` | Explicações visuais animadas e narradas como servidor MCP (stdio): devolve UM HTML autocontido e offline, ou o vídeo MP4 (preset, aplicativo real, Motion) e o PDF. Um daemon único por máquina atende os agentes. A narração vem do `vox-engine`. |
| `cerne` | 0.4.18 | `daemon`, **self-managed** | Leitura ativa de vídeo (captura, quadros, transcrição, tradução) exposta via MCP. Instalador Inno por usuário, Windows. |
| `skill-engine` | 0.4.1 | `cli` | Gerencia skills de agentes fora de qualquer IDE: busca repositórios em quarentena, varre com regras determinísticas e só ativa o que sai limpo. |
| `client-harness` | 0.4.2 | `cli` | Daemon local que faz o Claude Code e o Codex respeitarem os padrões de cada cliente: confere cada ação do agente contra as regras da pasta e recusa antes de gravar, com o motivo. |
| `motor-de-grafo` | 0.1.3 | `cli` | Indexa uma pasta e responde o grafo de código (símbolos, busca, chamadores, chamados, referências, índice SCIP) e, no mesmo banco, o de documentos e qualquer tipo de nó que um produto registrar, com busca por nome, texto, vetor e propriedade. Atualiza pelo próprio updater. |
| `motor-de-grafo-linux-x64` | 0.1.3 | `cli` | O mesmo motor de grafos para Linux x64 (`motor-de-grafo-linux-x64.tgz`, executável `bin/motor-de-grafo`), na mesma release do motor do Windows; atualiza pelo próprio updater e roda como unidade de usuário do systemd. |
| `casa-de-embeddings` | 0.3.16 | `cli` | Casa local de embeddings: um daemon por máquina que serve `/embed`, `/similarity` e `/rerank`, dono do modelo e da identidade do espaço vetorial (`space_id`). Nenhum produto carrega o próprio modelo. |

**Todos** são publicados aqui, assinados com Ed25519 e verificados antes de instalar.

Um motor pode ser de dois tipos (`kind`):

- **`daemon`** — processo longo que anuncia `runtime.json` e responde a um `healthCheck`. O kit
  sobe e espera o auto-anúncio.
- **`cli`** — executável invocado **por evento** (ex.: um dispatcher de hooks). Não há processo
  para manter vivo: provisionar já é entregar. O `lifecycle` devolve o caminho do binário sem
  spawn, sem health e sem runtime — forçar um daemon aqui seria inventar um ciclo de vida que o
  motor não tem. Exceção: `vxk` (shim stdio por agente) e `client-harness` são `cli` mas delegam a
  um daemon único por máquina. O kit não sobe nem espera esse daemon, mas o manifest declara `runtime`
  (`run/daemon.json`, `shutdownPath`, token) para o `ensure` pedir o desligamento antes de trocar a
  instalação — no Windows um daemon vivo segura a pasta e o swap falharia com EPERM.

E pode declarar `status: "self-managed"`: o motor traz o **próprio instalador/updater** (o caso do
`vox-engine`, um app Python). A entrada aqui é o **descritor de registro** — onde está a release,
qual a chave, qual a versão — e o `provision` recusa com razão explícita em vez de tentar extrair
um instalador como se fosse um tarball.

## Instalar um motor com um comando

Sem clonar o repositório, com Node 18 ou mais:

```sh
npx engine-kit ensure vxk                     # instala ou atualiza; reusa se já estiver em dia
npx engine-kit ensure vxk --version 0.23.0    # versão exata (downgrade permitido)
npx engine-kit pin vxk                        # congela o vxk na versão instalada
npx engine-kit pin vxk --version 0.22.0       # instala essa versão (assinatura conferida) e congela
npx engine-kit pin vxk skill-engine           # congela vários motores de uma vez, cada um na versão instalada
npx engine-kit pin --instalados               # congela todo motor instalado aqui que o ensure --instalados atualiza
npx engine-kit unpin vxk                      # o vxk volta a receber atualizações
npx engine-kit unpin --todos                  # solta todos os pins gravados
npx engine-kit unpin --todos --dry-run        # lista quem soltaria e de qual versão, sem gravar
npx engine-kit stop vxk                       # pede ao vxk que se encerre pelo shutdownPath do registry
npx engine-kit stop vxk --dry-run             # diz se desligaria o daemon vivo, sem desligar nada
npx engine-kit ensure neural-link --register  # instala e também registra os hooks (config global do usuário)
npx engine-kit ensure neural-link --unregister  # instala e desfaz esse registro (precisa de um neural-link com uninstall())
npx engine-kit fetch vxk                      # só baixa e confere (sha256 + Ed25519); nada é instalado
npx engine-kit fetch agent-launcher           # idem para um app de `manifest.apps`
npx engine-kit fetch vxk motor-de-grafo --com-assinaturas   # grava também o .sha256 e o .sig conferidos, para `ensure <motor> --de-arquivo`
npx engine-kit fetch --instalados --dest espelho            # espelho em lote: baixa e confere o artefato de cada motor instalado aqui, sem instalar
npx engine-kit fetch --de-export ambiente.json --dest espelho   # idem para cada motor do documento do `export`, na versão registrada nele
npx engine-kit fetch <motor|app> --dry-run [--json]   # mostra o que o fetch baixaria (versão, nome do artefato, tamanho se o descritor informar, senão "tamanho não informado", e o destino), sem baixar o artefato nem criar a pasta; as mesmas recusas do fetch que se sabem sem baixar o artefato (inclusive as de autenticidade e a de pasta de destino que não se pode criar, sem ver ACL no Windows); não vê o que só existe depois do download ou nos arquivos de assinatura (sha256 e .sig inacessíveis, versão divergente) nem o atestado Sigstore; vale também com --instalados e --de-export; não combina com --com-assinaturas
```

`fetch` grava na pasta atual (ou em `--dest <pasta>`) o artefato que passou na conferência, com a mesma chave do
primeiro contato do `ensure`. Não extrai, não executa e não toca o HOME do motor. Tudo é conferido (sha256, assinatura, versão do artefato e sidecars) numa pasta de staging dentro de `--dest`, e só então os arquivos entram, todos ou nenhum: a falha não deixa arquivo nem toca no que já estava na pasta (um arquivo de mesmo nome só é substituído por um conferido, e um destino que é pasta é recusado). A versão do artefato sai dos bytes dele, sem executá-lo: `.tgz` pelo `package.json`, `.zip` (o instalador do `vox-engine`) pelo nome do wheel no diretório central, `.exe` (o `cerne`) pelo `ProductVersion` do PE; zip ou exe sem versão legível é recusado. `--dest` dentro do home de um motor é recusado: o `doctor --fix` trata o artefato ali como sobra de instalação.

Motor atestado: `fetch --com-assinaturas` grava o `<artefato>.sigstore.json` no lugar do `.sig`, e `ensure --de-arquivo` (`--atestado <bundle.json>`; sem a flag, o que está ao lado) e `import --de-pasta` o conferem sem rede, com a política do manifest embarcado; sem o bundle, recusam.

`fetch <motor> [<motor>...] --com-assinaturas` grava, ao lado de cada `.tgz` conferido, o `<artefato>.sha256` e o `<artefato>.sig` da release: a pasta que `ensure <motor> --de-arquivo <artefato.tgz>` aceita (ele exige os três). Os sidecars gravados são os que o kit conferiu, sem segundo download: o sha256 do sidecar é o hash do artefato gravado e a assinatura Ed25519 confere com a chave do manifest embarcado, e os três chegam juntos ao destino, por rename, depois de tudo conferido. Falha de conferência ou de gravação não deixa nem altera nenhum deles. Vários motores numa chamada, como no `ensure`: uma falha não esconde os outros, o exit é 1 se algum falhou e o resultado (texto e `--json`, `{ ok, engines }` com mais de um motor) lista os três arquivos de cada um. Vale só para motor (app é recusado), `--version` não vale com vários motores e `--dest` dentro do home continua recusado. Sem a flag nada muda: dois motores sem ela seguem sendo argumento inesperado.

`fetch --instalados` e `fetch --de-export <documento>` são o espelho em lote: baixam e conferem (sha256 + Ed25519, com os sidecars quando há `--com-assinaturas`) o artefato de vários motores para `--dest`, sem instalar nada. `--instalados` pega o mesmo conjunto do `ensure --instalados` (os motores instalados aqui; self-managed, motor de outra plataforma e motor não instalado ficam de fora) na versão do registry (ou o pin), mesmo com quarentena, `updatePath` ou `ENGINE_KIT_NO_AUTO_UPDATE`, que só decidem o que o `ensure` instala; `--de-export` pega cada motor do documento do `export`, validado como no `import` (documento inválido é recusado inteiro, antes de baixar qualquer coisa), na versão registrada nele, e recusa nome que não é motor do kit (um app, por exemplo). O resultado é o de vários motores, texto e `--json` `{ ok, engines }`: uma falha não esconde os outros e o exit é 1 se algum falhou; sem motor a listar não é erro (exit 0, `engines: []`). As duas formas vêm logo depois de `fetch`, não combinam entre si, com nomes de motor nem com `--version`, e `--dest` dentro do home de um motor segue recusado para esse motor. O `fetch <motor>` com nomes explícitos não muda.

O `npx` baixa o kit do npm e o kit baixa o motor da release, confere o **sha256**, a **assinatura Ed25519**
e a **versão** do artefato; qualquer divergência aborta sem instalar nada. A chave pública do primeiro contato
vem do `manifest.json` que viaja **dentro do pacote** (publicado no npm por publicação confiável, com
proveniência): se o registry servir outra chave, é ABORT já na primeira instalação. Motor que o pacote não
conhece é recusado (`npx engine-kit@latest ensure <motor>` traz o kit novo). Motores `self-managed`
(`vox-engine`, `cerne`) seguem pelo próprio instalador: o `ensure` recusa apontando a página da release e o
`engine-kit fetch <motor>`, que baixa e confere hash e assinatura sem instalar.

Atualização automática, ligada por padrão: o kit consulta a última versão no npm e, se houver uma nova, roda o
mesmo comando nela (o `npx` sem versão reusaria a da cache); o motor instalado é atualizado para a versão do
registry, com o aviso `motor atualizado: <motor> vA → vB`. `ENGINE_KIT_NO_AUTO_UPDATE=1` desliga as duas trocas e
deixa só o aviso de versão nova disponível; `ensureEngine` respeita a mesma variável e devolve a versão nova em `engine.updateAvailable`. `--version` explícito sempre vale. O "sem rede" dos verbos abaixo é do que o verbo faz: a consulta
da versão do kit no npm vem antes de todo verbo, menos `completion` e `mcp`.

Quarentena: a versão que o motor não conseguiu subir nesta máquina (a volta automática grava `rollback` em `history.jsonl`) fica de lado. Enquanto o registry
oferecer só ela, o `ensure` (o comando e o `ensureEngine`) não baixa, não derruba o motor e não troca: mantém a instalada, avisa `v<x> em quarentena` e devolve `engine.quarantined = { version }`
(e `engine.updateAvailable`); o comando devolve `quarantined: { version }` no resultado e no `--json`, com o aviso em `warns`, e o `--dry-run` planeja `manter`. Sai da quarentena quando o registry oferece outra versão, ou na hora com `--version <x>`; o pin e o `--de-arquivo` também mandam. A versão que subiu de novo depois da volta (por `--version`) deixa de contar como falha. O `doctor --fix` pula o motor em quarentena (`PULADO <motor>: vX em quarentena (--version X força)`) sem derrubar o daemon nem piorar o exit code, e o `ensure --de` devolve `quarantined` e `warns` do motor mantido.

Desligar: `npx engine-kit stop <motor>` pede ao motor que se encerre pelo `shutdownPath` que o registry declara (o mesmo pedido
que o kit faz antes de trocar a instalação); motor sem `shutdownPath` declarado é recusado com o motivo, e motor parado
(ou com o `runtime.json` apontando para um processo que já morreu) responde que não há nada vivo. Motor ocupado (HTTP 202) é esperado por até 120 s, com um aviso. O comando só desliga: não remove arquivos nem estado do usuário.
`stop <motor> --dry-run` resolve o descritor como o `stop`, recusa pelas mesmas razões e diz `PLANO <motor>: desligaria o daemon vivo (pid N)` ou `nada vivo para desligar`, sem chamar o `shutdownPath`, sem levar o token e sem tocar na porta de um anúncio órfão.
Na lib, `stopEngine(nome, { registryUrl, manifest, log })` faz o mesmo e devolve `{ ok, stopped }` sem lançar.

Daemon religado: trocar a instalação de um motor com daemon vivo exige derrubá-lo (arquivo em uso não se sobrescreve no Windows), e quem estava usando ficava sem o motor. O `ensure` agora **religa o que ele próprio derrubou**: se o
motor tinha daemon vivo (anúncio de `runtime.runtimeFile`, pid existente e `healthPath` respondendo, ou demorando mais de 2 s, o estado `TRAVADO`) e a troca terminou, o kit sobe o executável novo (como o `ensureHome` do `kit/client.mjs`: sem janela, saída em
`<home>/run/boot.log`), espera o anúncio e o `/health` por até 60 s (`PRAZO_RELIGAR_MS`, em `kit/religar.mjs`) e registra no log `[engine-kit] <motor>: religando o daemon que estava no ar...` e o resultado.
O retorno (e o `--json`) traz `restarted: { ok: true, pid, version, bootLog }`. Se o daemon não sobe, sai com exit 1, `restarted: { ok: false, reason, bootLog }` e a linha `FALHOU <motor>: v<x> instalada, mas o daemon NÃO está no ar: …` aponta o `boot.log`:
a instalação nova fica feita e o estado de falha é visível, não silencioso; um processo que subiu e não anunciou no prazo é encerrado. Daemon que **não** estava no ar não é lançado (o kit continua sem verbo para subir motor), e
`--dry-run` não derruba nem religa: o plano diz `atualizaria vA → vB; derrubaria e religaria o daemon vivo`. Religam-se os motores `kind: daemon` e a casa de embeddings e o motor de grafo (`kind: cli`, mas o executável instalado é o daemon que o
cliente compartilhado sobe); motor sem bloco `runtime`, `self-managed`, o `vxk` (shim stdio) e motor com `runtime.updatePath` (o `ensure` não troca a instalação dele; quem atualiza é o próprio daemon, `engine-kit update`) não são religados; se o `ensure` ou o `doctor --fix` derruba o daemon de um desses, a saída traz uma linha `daemon derrubado e NÃO religado por este comando (quem o sobe é o consumidor)`, sem mudar o exit. Um daemon que o kit religa responde o `healthPath` com 200 ou 503 sem credencial: com 401 o kit o desliga, mas não reconhece o que sobe.
Na lib, `ensureEngine` de um `kind: daemon` já sobe o daemon no fim (`lifecycle`) e a casa e o grafo sobem pelo `ensureHome`; o religar do `ensure` é do CLI (`ensureCommand` aceita `religarPrazoMs`).
Se a troca falha depois de o daemon cair (arquivo em uso, rename recusado), o `ensure` sai com exit 1, a instalação antiga fica intacta e o kit religa **essa** instalação: a razão diz `a troca falhou; o daemon anterior foi religado` ou, se ele não sobe, `o daemon NÃO está no ar` com o `boot.log`, e `restarted` traz o resultado; se a troca já tinha apagado a instalação anterior, a razão diz `a troca falhou e a instalação anterior não existe mais: o daemon NÃO está no ar` e nada é lançado. O fim do `boot.log` que entra na razão tem até 5 linhas e 400 caracteres e omite o `shutdownToken` do anúncio e toda sequência de 24 ou mais caracteres `[A-Za-z0-9_-]` (token em base64, hexadecimal ou numa URL `?token=`). Para scripts: o `ensure` sai com exit 1 também quando a instalação foi feita mas o daemon que ele derrubou não subiu (o `--json` traz `ok:false`, a razão em `restarted.reason` e o `boot.log` em `restarted.bootLog`). O daemon novo que outro consumidor já pôs no ar durante a troca é reconhecido em vez de lançar um segundo, e o anúncio de um pid vivo nunca é apagado. `entry` e `runtimeFile` do descritor fora do home do motor são recusados sem apagar nem lançar; o daemon religado roda na pasta do executável, sem `NODE_OPTIONS` nem `COPILOT_SDK_PATH`. O motor que se relança sozinho ao desligar (`shutdownPath` com `relaunch=1`) não é religado.
`doctor --fix` religa o daemon que derruba, com a mesma regra do `ensure` (só o que estava vivo e ele próprio derrubou, mesmo prazo de 60 s, troca que falha religa a instalação anterior): a falha ao religar conta em `failures`, o texto traz `FALHA <motor> — v<x> instalada, mas o daemon NÃO está no ar: …` com o caminho do `boot.log` e o exit é 1; daemon parado antes não é lançado.

Hooks do neural-link: `npx engine-kit ensure neural-link` só instala o dispatcher e avisa que nada foi registrado;
`npx engine-kit ensure neural-link --register` também roda o `install()` do motor, que escreve a declaração de cada
evento em `~/.copilot/hooks/` (config global do usuário) e lista os eventos gravados. Na CLI o registro só acontece com `--register`; o adaptador de lib (`ensureNeuralLink`) registra a cada chamada.
`--unregister` roda o `uninstall()` do motor instalado e desfaz esse registro; enquanto o neural-link não expõe `uninstall()`, o comando falha dizendo isso, sem apagar nada. `--register` e `--unregister` não combinam.

Pin por motor: `engine-kit pin <motor>` grava a versão fixada só desse motor no `trust.json` da máquina. A
atualização automática (o `ensure`, o `doctor --fix` e o `ensureEngine` dos consumidores) pula os motores fixados e
continua atualizando os outros. Um `ensure --version` diferente da versão fixada é recusado com a saída (trocar o pin
ou `unpin`); um consumidor que exige versão maior que a fixada recebe `available:false` explicando o `unpin`. Motores
`self-managed` não são fixados pelo kit. Com vários motores (`pin vxk skill-engine`) ou com `--instalados` (todo motor instalado que o `ensure --instalados` atualiza, sem self-managed nem motor de outra plataforma), o `pin` sai no formato de vários motores do `ensure` (`--json` devolve `{ ok, engines }`; no texto, uma linha por motor): uma falha não esconde os outros e dá exit 1, `--dry-run` só mostra o plano, e `--version` não vale nesses modos. `unpin --todos` solta de uma vez todo pin gravado, e `--todos` só existe no `unpin`. `unpin <motor>|--todos --dry-run` só lista quem soltaria e de qual versão, sem gravar o `trust.json`.

Publicar o kit: tag `engine-kit-v<versão do package.json>` criada na `main`; o workflow `.github/workflows/publish.yml`
publica por OIDC (sem token guardado; a suíte roda no pré-check local, nunca no runner hospedado). Conferir a proveniência: `npm audit signatures` num projeto
que dependa do `engine-kit`, ou o selo "Provenance" na página do pacote.

## Conciliar a máquina

```sh
npx engine-kit doctor [--engine <motor>]          # diagnostica: o que reusar, atualizar ou baixar
npx engine-kit doctor --fix [--engine <motor>]    # aplica e limpa as sobras de instalação interrompida
npx engine-kit doctor --fix --dry-run [--json] [--engine <motor>]   # mostra o que o --fix faria (instalar, atualizar, reparar ou pular cada motor, e as sobras que apagaria) sem tocar em nada; exit 0 sem ação, 1 com ação ou erro
npx engine-kit doctor --json [--engine <motor>]   # mesmo diagnóstico em JSON, para agentes e hooks
npx engine-kit doctor --exit-por-erro [--fix [--dry-run]] [--json]   # o exit 1 só vale para ERRO, ILEGÍVEL e ADULTERADO: motor ausente, desatualizado e sobras saem com 0, também no --fix --dry-run; o --fix que falha segue com 1
npx engine-kit doctor --verify [--engine <motor>] # confere o sha256 de cada arquivo instalado: alterado ou ausente = ADULTERADO
npx engine-kit doctor --report [--engine <motor>] # texto colável para suporte: kit, Node, plataforma, variáveis, motores, sobras e hooks; sem token nem chave
npx engine-kit list --registry [--registry-url <url>] [--apps] [--json]  # o catálogo que o registry publica (usa a rede, só lê), cada motor marcado contra o manifest embarcado: NOVO (o kit ainda não traz), DIFERE (outra versão) ou igual; registry fora é erro, nunca a lista embarcada
npx engine-kit list [--json] [--apps]             # os motores do pacote, a plataforma de cada um e a versão instalada (sem rede); no --json cada motor traz também o pin e, em quarentena, `quarantined` (as versões); o texto marca o motor em quarentena; --apps acrescenta os apps de manifest.apps, com a plataforma e o pin de cada um
npx engine-kit history [motor] [--json]           # as trocas de versão gravadas nesta máquina: de → para e a origem
npx engine-kit ensure <motor> <motor> [...] [--registry-url <url>] [--json]   # vários motores numa chamada; uma falha não esconde os outros, exit 1 se algum falhou, --json devolve { ok, engines }
npx engine-kit ensure <motor> --dry-run [--version <x.y.z>] [--json] [--falhar-se-desatualizado]   # diz o que o ensure faria (instalaria, atualizaria, reusaria, manteria) sem baixar nem gravar; vale com vários motores e com --de; --falhar-se-desatualizado (não vale com --de) sai com exit 1 se algum motor teria plano diferente de reusar
npx engine-kit ensure --instalados [--dry-run] [--json] [--falhar-se-desatualizado]   # atualiza, numa chamada, os motores instalados aqui (pin respeitado; self-managed e motor de outra plataforma ficam de fora); com --dry-run, --falhar-se-desatualizado sai com exit 1 se algum teria plano diferente de reusar
npx engine-kit ensure <motor> --de-arquivo <artefato.tgz>   # instala do artefato local, com <artefato>.sha256 e <artefato>.sig ao lado (os três assets da release); sha256, Ed25519 e versão continuam obrigatórios
npx engine-kit ensure <motor> --de-arquivo <artefato.tgz> --dry-run [--json] [--falhar-se-desatualizado]   # o plano do ensure (instalaria, atualizaria, reusaria) conferindo o artefato local (sha256, Ed25519, versão) na pasta de conferência do cache do kit, apagada no fim; não troca a instalação, não religa daemon e não grava o trust.json; motor atestado precisa do bundle Sigstore em disco
npx engine-kit info <motor|app> [--json]          # descritor, versão no manifest, versão instalada, estado, pin, plataformas e release de um motor (de um app: o descritor e o pin, sem versão instalada) e, no motor instalado com atestado Sigstore, `attestation` (repositório, workflow, ref e hora do Rekor); só lê, sem rede
npx engine-kit versions <motor|app> [--json]       # as versões que o kit conhece do motor, da mais nova à mais velha: a do registry (que expõe só a versão atual), a instalada e a fixada, cada uma com suas marcas e a release; só lê, sem rede
npx engine-kit update <motor> [--check] [--json]       # pede ao updater do daemon vivo (motor com runtime.updatePath, como o motor-de-grafo) que se atualize; --check só compara as versões; o token do anúncio vai só no cabeçalho
npx engine-kit rollback <motor> [--json]          # volta à versão anterior à última troca do history (sha256 + Ed25519) e fixa nela; recusa primeira instalação e self-managed
npx engine-kit rollback <motor> --dry-run [--json]   # diz de qual versão para qual voltaria e que fixaria nela, sem trocar a versão nem gravar o pin; as mesmas recusas
npx engine-kit pin <motor> --version <x.y.z> --dry-run [--json]   # diz o que o pin faria (fixaria, instalaria e fixaria, trocaria e fixaria) sem instalar nem gravar o pin; sem --version, o plano é fixar a versão instalada; vale também com vários motores e com --instalados
npx engine-kit trust [motor] [--json]             # o que o trust.json guarda por motor (chave pública, origem, maior versão, pin), se bate com o manifest embarcado e o estado do .bak; só lê
npx engine-kit trust --restaurar                  # devolve o trust.json a partir do .bak quando ele está ilegível (a cópia é validada, a troca é atômica)
npx engine-kit trust --restaurar --dry-run [--json]   # valida a cópia como o --restaurar e diz que motores restauraria e que arquivo trocaria, sem gravar; as mesmas recusas
npx engine-kit path <motor> [--json]              # caminho do executável do motor instalado e o estado do cli.json; sem rede, não sobe nada
npx engine-kit export [arquivo]                   # os motores instalados aqui (nome, versão instalada e pin) num JSON, gravado em arquivo ou impresso; nunca leva chave, assinatura, caminho, usuário nem máquina
npx engine-kit export [arquivo] --formato cyclonedx  # inventário CycloneDX 1.6 (um componente por motor instalado, com os arquivos e o SHA-256 de cada um, do registro da extração ou, sem ele, do disco); sem rede
npx engine-kit import <arquivo|-> [--de-pasta <espelho>] [--dry-run] [--permitir-rebaixar] [--json]   # `-` lê o documento da entrada padrão (engine-kit export | engine-kit import -); instala a versão registrada de cada motor do documento (sha256 + Ed25519) e fixa o que estava fixado; --dry-run mostra só o plano; versão abaixo da instalada só com --permitir-rebaixar; --de-pasta restaura sem rede da pasta que `fetch --de-export <documento> --com-assinaturas --dest <espelho>` gravou
npx engine-kit completion <bash|zsh|powershell>  # imprime o script de completion do shell (verbos, flags e motores), sem rede e sem gravar nada
npx engine-kit mcp                                # servidor MCP (stdio) que não instala nem fixa nada: engine_list, engine_history, engine_check, engine_path, engine_url, engine_trust, engine_doctor, engine_info, engine_versions, engine_export, engine_report e, com rede, engine_plan (um motor, com `version` opcional; `instalados:true`; ou `de` com um manifesto de plugin), engine_import_plan, engine_fetch_plan (o plano do `fetch --dry-run`: `engine` obrigatório; `version` e `dest` opcionais), engine_verify_release (um motor, ou `todos:true` como job), engine_verify_release_job e engine_check com rede:true; não atualiza o kit
npx engine-kit lock [motor...] && npx engine-kit check --lock [arquivo] [--json]  # trava do projeto: `lock` grava engine-kit.lock.json (versão, sha256 do artefato e dos arquivos instalados; o do artefato é o que o `ensure` conferiu ao instalar e, sem esse registro, o `lock` baixa o artefato e confere assinatura e versão); instalação anterior ao registro de hashes só é travada se os arquivos forem os do artefato baixado, e então ganha o registro; `check --lock` confere a versão e os arquivos extraídos pela instalação (arquivo criado depois não conta) sem rede, nem self-update, e sai 1 nomeando cada diferença
npx engine-kit check meu-plugin/plugin.json --rede   # além do check: diz se a versão publicada satisfaz a faixa do que falta ou está fora dela
npx engine-kit check meu-plugin/plugin.json [outro/plugin.json ...] [--json]   # confere o bloco `engines` de um ou mais manifestos de plugin contra o instalado; com vários, --json devolve { ok, manifests }
npx engine-kit ensure --de meu-plugin/plugin.json [outro/plugin.json ...] [--registry-url <url>] [--json]   # instala ou atualiza o que o check reprova e reconfere
npx engine-kit url casa-de-embeddings [--json]    # endereço do daemon vivo (url, versão, pid); nunca imprime o token
npx engine-kit log <motor> [--json]               # o fim do boot.log do motor (<home>/run/boot.log, a saída da última subida feita pelo kit), até 40 linhas, sem o token do anúncio nem sequência longa que possa ser segredo; sem o arquivo diz que não há log; só lê, sem rede
npx engine-kit ensure|pin|fetch|check|rollback ... --retry <0-5>   # repete a conexão que caiu, o 5xx e o 429 com espera crescente (ou ENGINE_KIT_RETRY=<0-5>); desligado por padrão
npx engine-kit ensure|pin|fetch|stop <motor> --json   # um objeto JSON por chamada, na forma das linhas do doctor (name, ok, state, detail, warns, pin), também na falha
```

O `--fix` também remove as sobras do `provision`, só pelos nomes exatos que ele grava: `stage-<semver>` e `<asset>.<uuid>.part` no home do motor e `<bin>.old-<pid>` ao lado do bin (o artefato `<asset>` solto e qualquer outro nome ficam),
nunca com instalação em curso (`provision.lock` recente ou com o processo dono ainda vivo); o diagnóstico sem `--fix` só as avisa.
Se o `home`, o `extractTo` ou o `runtime.runtimeFile` que o registry declara para um motor do manifest embarcado difere do embarcado, o descritor é recusado: o motor aparece em `ERRO` com o valor declarado e o embarcado, o `--fix` sai com exit 1 e nada é instalado nem apagado. A pasta de instalação (e a da entrada) nunca é tratada como sobra, mesmo que o nome dela case com o de uma.

**Vida do daemon.** A linha `vida:` confere o anúncio do motor (`runtime.json`) com o motor de verdade. `VIVO` só quando o pid existe **e** o `healthPath` do registry responde (200 ou 503, como o `discover`
de `kit/client.mjs`; ou 401, de motor que só responde o health a quem se autentica). Pid que existe com o `/health` mudo é `TRAVADO`, com a causa (status HTTP, `ECONNREFUSED` ou o prazo de 2 s). `PID-VIVO`: o anúncio não traz porta válida e o `/health` não pôde ser conferido.
`ÓRFÃO` (o pid não existe; a porta nem é consultada), `PARADO` e `SEM-DECLARAÇÃO` completam os estados. Dois avisos acompanham a linha e nunca mudam o estado: versão anunciada diferente da instalada (o daemon
roda outra versão que a do disco) e heartbeat atrasado (runtime mais velho que 3 × `heartbeatMs`; o mcp-gateway só escreve o runtime no boot e fica fora dessa conta). Nenhum estado de vida muda o exit code do doctor.
No `--json` a vida é `life: { state, detail, warns }`.

Para cada motor o diagnóstico diz se o `stop` se aplica (`stoppable` no `--json`, quando o registry declara `shutdownPath`) e, no neural-link, se os hooks estão registrados (`hooks: { registered, events }`, lidos dos `_dispatcher-*.json` no config global; só lê arquivos).

O diagnóstico avisa, sem alterar nada, quando o registry não respondeu (o descritor veio do cache) e quando a chave
publicada pelo registry difere da gravada em `trust.json` (o próximo `ensure` abortaria).

No clone do repositório, `node kit/doctor.mjs` faz o mesmo (o `--report` só existe pelo bin).

**Relatório para suporte.** `doctor --report` imprime um texto para colar num chamado: versão do kit, Node, plataforma, `ENGINE_KIT_NO_AUTO_UPDATE` e `ENGINE_KIT_HOME`,
e, por motor, o estado, os avisos, a vida (pid e porta, conferidos no `/health`), o ponteiro `cli.json`, o atestado Sigstore gravado na instalação (repositório, workflow, ref e hora do Rekor, só no motor que o tem), a última troca de versão (de → para, origem e data, lidas do `history.jsonl`; histórico ilegível sai como `indisponível` com a causa), as sobras de instalação (só o nome) e os hooks do neural-link. Não traz token, chave privada, caminho
de chave nem o `--registry-url`; o anúncio do motor (`runtime.json`) entra só como pid e porta. Aceita `--engine`, `--local` e `--verify`; não combina com `--json` nem com `--fix`.

**Histórico de trocas.** Cada troca de versão grava uma linha JSON em `history.jsonl`, ao lado do `trust.json` (`ENGINE_KIT_HOME` ou `~/.engine-kit`): `ts` ISO, `engine`, `from` (null na primeira
instalação), `to` e `via` (`ensure`: instalação nova; `auto-update`: troca sem versão pedida; `version`: versão exata, de `--version` ou de um pin; `rollback`: a volta quando a versão nova não subiu).
Reusar a instalação não é troca. Se a linha não puder ser gravada, a instalação segue e o aviso sai em stderr. `engine-kit history [motor] [--json]` lê o arquivo; uma linha ilegível
é erro com o número dela.

**Faixa do plugin.** `engine-kit check <manifesto.json>` lê o bloco `engines` do manifesto do plugin (`{ "embed-house": ">=1.0.0" }`) e diz, por motor, se está instalado e se a versão
instalada satisfaz a faixa: `>=`, `>`, `<=`, `<`, `=` (ou só `x.y.z`) e `^x.y.z` (mesma major; em 0.x a mesma minor; em 0.0.x exata). Faixa que não é uma dessas (`~`, `*`, `latest`, duas
condições juntas) é erro explícito (`FAIXA-INVALIDA`), nunca ignorada. Motor ausente (`AUSENTE`), fora da faixa (`FORA-DA-FAIXA`), desconhecido do kit (`DESCONHECIDO`) e motor
`self-managed`, cuja versão o kit não lê (`NAO-VERIFICAVEL`), contam como não satisfeitos: exit 1. Não usa rede.

**Gate de CI do plugin.** `npx engine-kit check meu-plugin/plugin.json --rede --json` serve de passo de CI do próprio plugin: o exit code é 1 quando um motor da faixa `engines` está fora dela ou ausente do registro, e o `--json` traz `{ ok, manifests }`. Rode-o no runner Linux do plugin; este repositório não o roda em CI hospedado.

**Instalar pela faixa do plugin.** `engine-kit ensure --de <manifesto.json>` roda o mesmo `check` e instala ou atualiza, pelo `ensure` de sempre (sha256 e Ed25519, chave do pacote), cada motor
reprovado por `AUSENTE` ou `FORA-DA-FAIXA`; depois reconfere pelo `check` e mostra o estado final de cada motor com a ação (`instalado`, `atualizado`, `reusado`, `pulado`, `mantido`, `recusado`, `falhou`).
Estado atual:
- Motor que já satisfaz a faixa não é tocado (`reusado`, nenhum download). `self-managed` nunca é instalado: aparece como `pulado` com o motivo e conta `NAO-VERIFICAVEL`, como no `check` (exit 1).
- Faixa inválida (`FAIXA-INVALIDA`) é erro explícito, exit 1, e nada é instalado: todas as faixas são validadas antes do primeiro `ensure`. `DESCONHECIDO` e `ERRO` do `check` ficam `recusado`.
- O `ensure` traz a última versão do registry (ou mantém a instalada com `ENGINE_KIT_NO_AUTO_UPDATE`, ação `mantido`). Se ela não satisfaz a faixa (`=`, `^`, `<`), o motor reprova como `FORA-DA-FAIXA` e o texto pede
  `engine-kit ensure <motor> --version x.y.z`: o kit não escolhe versão sozinho nem finge sucesso.
- Exit 0 só se todos os motores satisfazem no fim; exit 1 caso contrário. Falha de um motor não impede os outros. `--json` devolve `{ ok, manifest, reason?, engines }`, uma linha por motor com `acao`, `state`, `satisfied`, `installed`, `version` e `previous`.
- `--de` substitui o nome do motor e não combina com `--version`, `--register` nem `--unregister`.

**Simular, atualizar tudo, instalar de arquivo e repetir a conexão.** Quatro jeitos novos que deixam o uso anterior como estava:
- `ensure <motor> --dry-run` calcula o plano pelo mesmo caminho do `ensure` e devolve `instalar`, `atualizar`, `reusar` ou `manter` (com `installed`, `version` e `available`); nenhum artefato é baixado, a instalação não muda e nada entra no histórico. Lê o descritor do registry (ou do cache dele). Com `--de`, cada motor traz a ação `instalaria`, `atualizaria`, `reusado`, `mantido` ou `pulado`. Com `ENGINE_KIT_UPDATE_DELAY_HORAS` ligado, o plano de um motor desatualizado também consulta no GitHub a data da release, como o comando de verdade, e grava em `~/.engine-kit` a cópia da data e o log dessa busca (as tools MCP não consultam).
- `ensure --instalados` roda o `ensure` em cada motor instalado aqui, no formato de vários motores (`{ ok, engines }`). Pin é respeitado; motor `self-managed`, motor de outra plataforma e motor não instalado ficam de fora, e nenhum instalado é exit 0 com uma frase dizendo isso. Não combina com nomes de motores, `--version`, `--register`, `--unregister` nem `--de`.
- `ensure <motor> --faixa "<faixa>"` (a faixa do `check`) instala a versão do registry só se ela a satisfaz; fora dela mantém a instalada que satisfaz e avisa, e sem nenhuma das duas recusa apontando `--version x.y.z`. Vale com `--dry-run`; não combina com `--version`, `--de` nem `--instalados`.
- `ensure <motor> --de-arquivo <artefato.tgz>` instala do arquivo, com o `.sha256` e o `.sig` ao lado (baixe os três assets da release, ou copie-os de um espelho). A conferência é a do download: sha256, assinatura Ed25519 e a versão do artefato contra a do registry; sidecar ausente é ABORT. O caminho dado tem de ser um arquivo que exista: inexistente ou pasta falha, no plano e na execução real, mesmo com o motor em dia. Uma origem que é o próprio `<home>/<asset>` ou está dentro de `<home>/<extractTo>` (padrão `bin`) ou de `<home>/stage-*` é recusada (o caminho é conferido depois de seguir links e junções), mesmo com o motor em dia, porque o kit grava e apaga ali: use uma cópia em outra pasta. Troca o motor instalado mesmo com `ENGINE_KIT_NO_AUTO_UPDATE`, porque o arquivo foi pedido. O descritor ainda vem do registry (ou do cache dele): só o artefato sai do disco. Com `--dry-run` (`--json` e `--falhar-se-desatualizado` valem) devolve o plano do `ensure --dry-run` (`instalar`, `atualizar` ou `reusar`): em `instalar` e `atualizar` o kit confere sha256, assinatura Ed25519 e versão do artefato (`conferido`) na pasta de conferência do cache do kit (`engine-kit/cache/<versão>/conferir-<motor>`, a mesma em toda rodada), com uma cópia do `trust.json`, e apaga tudo no fim; em `reusar` a execução real nunca lê o conteúdo do arquivo (só confere que o caminho existe), então o plano diz que ele não seria lido e não afirma `conferido`. A instalação, o histórico e o `trust.json` reais (nem o primeiro contato) não são tocados e nenhum daemon é derrubado ou religado. Motor atestado é recusado como no `--de-arquivo`: o atestado vem da API do GitHub, não do arquivo.
- `--retry <0-5>` (ou `ENGINE_KIT_RETRY`) repete a conexão que caiu, o 5xx e o 429, com espera de 0,5 s que dobra a cada tentativa; 4xx como o 404 nunca é repetido. Desligado por padrão: sem a opção, a primeira falha aborta, como sempre. Vale para `ensure`, `pin`, `fetch`, `check` e `rollback`; uma queda no meio do download do artefato não é repetida, só a conexão que não chegou a abrir.

`engine-kit info <motor>` junta o que o kit sabe de um motor (`list` continua como era). `engine_doctor`, no `engine-kit mcp`, é o `doctor --json --local` como tool de leitura (com `plano: true`, também o plano do `doctor --fix --dry-run`).

**Plano de troca, apps e tools de plano.** Três jeitos aditivos; sem a flag ou a tool nova o comportamento é o de antes:
- `rollback <motor> --dry-run` e `pin <motor> [--version <x.y.z>] --dry-run` devolvem o plano sem trocar versão nem gravar o pin, no formato do plano do `ensure` (`PLANO <motor>: ...` em texto; em `--json`, `state: "PLANO"`, `plan`, `detail`, `version`, `installed` e `pin`). O plano do rollback é `reverter` (de `installed` para `version`, e fixaria nela); o do `pin --version` é `fixar` (a versão já está instalada), `trocar-e-fixar` ou `instalar-e-fixar`; sem `--version`, `fixar` a versão instalada. Todas as recusas de antes valem no plano (sem troca gravada, primeira instalação, instalação que o histórico não descreve, self-managed, motor desconhecido, `trust.json` ilegível). Como o `ensure --dry-run`, o plano consulta o registry e pode atualizar o cache do descritor; não baixa artefato e não confere se o asset da versão existe.
- `engine-kit info <app>` e `engine-kit list --apps` mostram os apps de `manifest.apps`. `info` de app devolve `kind: "app"`, `app: true`, `version`, `summary`, `platforms`, `supported`, `release`, `pin` (o do `trust.json`), `installed: null` e `state: "APP"` com o caminho do `fetch`: o kit não instala app nem lê a versão instalada dele. `list --apps` acrescenta o campo `apps` (`name`, `version`, `summary`, `platforms`, `supported`, `pin`) e, em texto, uma seção `apps:` depois das linhas de sempre; sem `--apps` as chaves e as colunas do `list` são as de antes. `trust.json` ilegível recusa `list --apps` e `info <app>` com o motivo.
- No `engine-kit mcp`, três tools irmãs, que não instalam nem fixam nada: `engine_plan` com `instalados: true` devolve o plano de cada motor instalado que o `ensure` atualiza (o `ensure --instalados --dry-run`, `{ ok, engines }`; `engine` continua sendo o plano de um motor só e os dois juntos são recusados); `engine_import_plan` recebe o caminho de um documento do `export` e devolve o plano do `import --dry-run` (instalar, trocar ou fixar cada motor, sem instalar nem fixar; documento inválido é recusado inteiro); `engine_verify_release` confere a release publicada de um motor como o `verify-release` (sha256, versão no pacote e assinatura Ed25519) na versão que o manifest do kit anuncia, baixando o artefato só para a pasta de conferência; motor sem publicKey é recusado e uma conferência roda por vez. `engine_import_plan` só lê arquivo comum de até 1 MiB.
- No `engine-kit mcp`, `engine_verify_release` aceita `todos: true` no lugar de `engine` e confere a release de cada motor instalado que o kit conhece (a lista do `ensure --instalados`, sem rede) como um JOB, porque cada conferência pode levar até 10 min: devolve na hora `{ ok, job, engines, pendentes }` e a tool nova `engine_verify_release_job` (`{ job }`) mostra o progresso, `{ ok, job, estado: "rodando"|"concluido", total, feitos, resultados, pendentes }`, com o resultado de cada motor na ordem; a falha de um não esconde os outros. As conferências seguem uma por vez, entre motores e entre chamadas. Sem `engine` nem `todos: true`, ou com os dois, a tool recusa; sem motor instalado, também; job desconhecido é recusado. O estado dos jobs fica só em memória do servidor (os 20 mais recentes) e a forma de um motor só (`engine`) não mudou.
- No `engine-kit mcp`, `engine_info` (o `info`, sem rede) e `engine_plan` (o `ensure --dry-run` de um motor; a carência de release usa só a data já em disco e, sem ela, fica a instalada) entram como tools novas, e `engine_check` ganha a opção `rede`. `engine_plan`, e `engine_check` com `rede: true`, falam com o registry: além de ler, gravam o cache do descritor em `~/.engine-kit` (é a única escrita; nenhum artefato é baixado e nada é instalado, fixado nem registrado no histórico). Das demais, `engine_fetch_plan` e `engine_import_plan` também consultam o registry e gravam o cache do descritor, e `engine_verify_release` baixa o artefato para a pasta de conferência; as outras seguem sem rede e sem gravar nada.

**Levar os motores para outra máquina.** `export` e `import`, aditivos; sem eles o comportamento é o de antes:
- `export [arquivo]` lê o que está instalado aqui (sem rede) e produz `{ formato, kit, engines: [{ name, version, pin? }] }`: o nome, a versão instalada, o pin do `trust.json` (só se houver) e a versão do kit. Com arquivo grava por `.part` e rename; sem arquivo imprime o JSON. Chave pública, assinatura, caminho local, usuário e máquina nunca entram: o documento só tem essas chaves, e o export recusa gerar um que o `import` recusaria (versão instalada fora de `x.y.z`, `trust.json` ilegível).
- `import <arquivo>` valida o formato antes de tocar em qualquer coisa (só as chaves conhecidas, `name` em minúsculas, `version` e `pin` em `x.y.z`, motor repetido, `__proto__`; documento inválido é recusado inteiro). Depois, para cada motor, roda o `ensure` com `--version` da versão registrada (sha256, assinatura Ed25519 e a chave do manifest embarcado, como em qualquer instalação; a versão do registry de hoje não importa) e, se havia pin, fixa. Um motor recusado (desconhecido deste kit, sem build para a plataforma, versão que o registry não tem, artefato adulterado, pin local diferente) não impede os outros; o exit é 1 se algum falhou. `--json` devolve `{ ok, engines }` na linha do `ensure`; `--registry-url` e `--retry` valem como no `ensure`.
- `import --dry-run` mostra o plano do `ensure --dry-run` por motor (`instalaria v1.0.0 e fixaria`, `reusaria v1.0.0, já em dia`, `atualizaria v1.0.0 → v1.1.0`): não baixa, não instala, não fixa e não grava histórico.
- `import <documento> --de-pasta <espelho>` é a restauração offline em lote: o artefato e os sidecars de cada motor saem da pasta que `fetch --de-export <documento> --com-assinaturas --dest <espelho>` gravou (o nome do asset sai do template do manifest com a versão registrada no documento, então documento de versão antiga lê o arquivo dessa versão). O descritor é o do manifest embarcado (ou o de `--registry-url`, se dado), sem rede; sha256, Ed25519 e a chave do manifest embarcado são conferidos como no `ensure`, e a política de rebaixamento (`--permitir-rebaixar`), o pin e o resto do `import` são os de sempre. Pasta inexistente, ou que é um arquivo, falha, mesmo com os motores em dia; o arquivo de um motor reusado não é lido. A pasta igual ao home de um motor que tem o artefato ali é recusada, como no `--de-arquivo`. Motor atestado é recusado sem o `<artefato>.sigstore.json` na pasta; arquivo ausente na pasta, assinatura de outra chave e chave diferente da gravada no `trust.json` são recusados por motor, com o motivo, sem impedir os outros. Com `--dry-run` o plano confere os arquivos da pasta (`conferido`) dos motores que seriam instalados ou atualizados na pasta de conferência do cache do kit, sem instalar nem gravar o `trust.json`.

**Portas de CI, entrada padrão e parâmetros do MCP.** Aditivos; sem a flag, o argumento ou o parâmetro novo o comportamento é o de antes:
- `--falhar-se-desatualizado`, no `ensure <motor>... --dry-run` e no `ensure --instalados --dry-run`, faz o exit ser 1 se algum motor teria plano diferente de `reusar` (`atualizar`, `instalar`, `manter`, ou recusado); o plano sai igual, em texto e em `--json`. Fora de `--dry-run`, com `--de` e nos outros verbos a flag é recusada.
- No `engine-kit mcp`, `engine_plan` ganha `version` (com `engine`: o plano de uma versão exata, o `ensure <motor> --version x --dry-run`) e `de` (o caminho de um manifesto de plugin: o `ensure --de <manifesto> --dry-run`, com `acao` por motor: instalaria, atualizaria, reusado, mantido ou pulado). `de` não combina com `engine`, `instalados` nem `version`, `version` só vale com `engine`, texto vazio e valor que começa com `-` são recusados, e `de` só lê arquivo comum de até 1 MiB. Continua sem instalar nem baixar artefato; sem os dois parâmetros a resposta é a de antes.
- `doctor --exit-por-erro` restringe o exit 1 do diagnóstico e do `doctor --fix --dry-run` aos estados `ERRO`, `ILEGÍVEL` e `ADULTERADO` (este com `--verify`): `AUSENTE`, `DESATUALIZADO` e sobras saem com 0, e o plano e o `--json` saem iguais. No `--fix` de verdade a flag não muda nada: a falha de uma ação segue com exit 1. Sem a flag o exit é o de sempre.
- `import -` lê o documento do `export` da entrada padrão (`engine-kit export | engine-kit import -`); a validação e o resultado são os de `import <arquivo>`.
- `list --json` traz `pin` em cada motor (a versão fixada, ou `null`) e, só no motor cuja versão oferecida o histórico marca como volta (e que não está fixado), `quarantined` com essa versão numa lista; o texto marca só essa linha com `(vX em quarentena)` no fim; sem volta gravada a saída é a de antes, e o `listCommand` não muda. Com o `trust.json` ilegível o `--json` sai com exit 1 e o motivo em stderr, sem imprimir motores, em vez de inventar `pin: null`; o texto, que não lê o pin, segue funcionando.
- No `engine-kit mcp`, `engine_doctor` aceita `engine` (só esse motor) e `verify` (confere a integridade dos arquivos instalados, o `ADULTERADO` do `doctor --verify`), `engine_list` aceita `apps` (os apps do manifest) e a tool nova `engine_export` devolve o documento do `export` (o mesmo que o `import -` lê) sem gravar arquivo. Sem argumentos as duas primeiras devolvem o que devolviam.

**Planos do `doctor --fix`, do `stop`, do `unpin` e do `trust --restaurar`.** Aditivos: sem `--dry-run` e sem o argumento `plano` do MCP o comportamento é o de antes, e nenhum plano baixa, instala, apaga, desliga, solta nem religa, e a consulta ao registry regrava só o cache do descritor dele. Com `ENGINE_KIT_UPDATE_DELAY_HORAS` ligado, o `doctor --fix --dry-run` de um motor desatualizado também consulta no GitHub a data da release, como o comando de verdade, e grava em `~/.engine-kit` a cópia da data e o log dessa busca.
- `doctor --fix --dry-run` mostra o que o `--fix` faria, pela mesma decisão que ele aplica: por motor, `instalar` (ausente), `atualizar` (velho ou fora do pin), `reparar` (`ADULTERADO` com `--verify`, ou instalação ilegível) ou `pular` (versão em quarentena, ou desatualizado com `ENGINE_KIT_NO_AUTO_UPDATE`), cada um com o motivo, e as sobras que ele apagaria (as de instalação interrompida e o cache de conferência vencido). Motor em dia, `self-managed`, fixado, sem build ou sem release ficam fora. Em texto sai `PLANO <motor>: instalaria (...)` e `PLANO sobras: apagaria <caminho>`; com `--json` o stdout é só `{ sobras, motores }` (motor em `ERRO` vai ao stderr). Exit 0 quando o `--fix` não faria nada, 1 quando faria ou há motor em `ERRO`; só pular por quarentena ou por auto-update desligado é exit 0, como o `--fix` de verdade, salvo o `ADULTERADO` em quarentena, que ele conta como falha (`falha: true` no plano). Consulta o manifest do registry (e, com a carência ligada, a data da release no GitHub): nenhum artefato é baixado e o daemon vivo não é derrubado nem religado. `--dry-run` sem `--fix` é recusado (exit 1); `--json` com `--fix` só vale junto de `--dry-run`.
- No `engine-kit mcp`, `engine_doctor` aceita `plano: true` e devolve `{ ok, engines, plano: { sobras, motores } }` (sem rede, sem gravar); sem `plano` a saída é a de antes.
- `stop <motor> --dry-run`, `unpin <motor>|--todos --dry-run` e `trust --restaurar --dry-run` seguem o formato do `rollback --dry-run` (`PLANO <motor>: ...` em texto; em `--json`, `state: "PLANO"`, `plan` e `detail`; o `unpin --todos` devolve `{ ok, engines }`). O do `stop` é `desligar` ou `nada-vivo`, com as recusas do `stop` (`kind=cli`, sem `shutdownPath`, motor fora do manifest); o do `unpin` é `soltar` (com `was`, a versão que estava fixada) ou `sem-pin`, com o aviso de quem divide a instalação; o do `trust --restaurar` é `restaurar` (`file`, `backup` e os motores em `restored`) e valida a cópia `.bak` como o verbo de verdade. `unpin --json` só vale com `--dry-run`, e `trust --dry-run` só com `--restaurar`.

**Quarentena e completion.** Aditivos; sem histórico de volta, ou sem o verbo novo, o comportamento é o de antes.
- Quando o `history` marca como volta (`via: rollback`) a versão que o registry ainda oferece ao motor instalado, o `doctor` (também o `doctor --json` e a tool `engine_doctor`) acrescenta a `warns` `vX em quarentena: não subiu aqui; sai com versão nova ou --version X`; o `info` mostra a linha `quarentena: vX` e, em `--json`, `quarantined: { version }`; o plano do `ensure --dry-run` traz o mesmo aviso e `quarantined` (as tools `engine_info` e `engine_plan` herdam). O aviso não muda estado, `needsWork` nem exit code do doctor; o plano do `ensure --dry-run` diz `manter`, o mesmo que o `ensure` real faz (`quarantined`, sem `available`). Motor fixado e `--version` não recebem o aviso.
- `engine-kit completion <bash|zsh|powershell>` só imprime o script no stdout (exit 0): os verbos e as flags de cada verbo vêm do próprio CLI e os motores, do manifest embarcado; não usa a rede nem grava nada. Shell ausente ou desconhecido e argumento sobrando recusam com o uso (exit 1). Bash: `eval "$(engine-kit completion bash)"` no `~/.bashrc`; zsh: o mesmo com `zsh`, depois do `compinit`; PowerShell: `engine-kit completion powershell | Out-String | Invoke-Expression` no `$PROFILE`.

**Versões e plano do fetch.** Aditivos. `versions <motor|app>` (e a tool `engine_versions` do `engine-kit mcp`, só leitura, sem rede) lista a versão do registry (marcada `registry`: o registry expõe só a versão atual de cada motor, e o texto diz isso), a instalada (`installed`) e a fixada (`pinned`), com a release de cada uma; a mesma versão junta as marcas. O `fetch <motor|app> --dry-run` resolve o descritor como o `fetch` e imprime `PLANO <motor>: baixaria vX: <artefato> (<n> bytes | tamanho não informado) em <destino>; nada é baixado nem gravado` (em `--json`, `state: "PLANO"`, `plan: "baixar"` e `files: [{ name, path, size }]`); o tamanho só aparece quando o descritor traz `install.size` (bytes), e a pasta de destino nem é criada.

**Catálogo do registry e plano do fetch no MCP.** Aditivos; sem a flag ou a tool nova o comportamento é o de antes:
- `list --registry [--registry-url <url>] [--apps] [--json]` lê o catálogo que o registry publica agora e marca cada motor (e, com `--apps`, cada app) contra o manifest embarcado: `novo` (o kit ainda não traz: só se instala depois de atualizar o kit, `npx engine-kit@latest`), `difere` (outra versão que a embarcada, que vem em `embarcada`) ou `igual`. No `--json`, `{ ok, registry, platform, engines, apps? }` com `marca` e `embarcada` em cada linha; o descritor que o `resolve` recusa vem com `recusado` e o `pending-release` com `status`, sem derrubar as outras linhas. Usa a rede e só lê (o cache do descritor não é tocado): registry fora, HTTP de erro ou corpo que não é manifest é erro com exit 1 (em `--json`, `{ ok: false, reason }`), nunca a lista embarcada passando por catálogo. `--registry-url` só vale com `--registry`.
- No `engine-kit mcp`, `engine_fetch_plan` (`engine` obrigatório, `version` e `dest` opcionais) devolve o plano do `fetch --dry-run` de um motor ou app, com as mesmas recusas do fetch real e o `detail` em texto. Usa a rede só para consultar o registry e atualizar o cache do descritor; não baixa o artefato, não cria a pasta de destino nem a de conferência, e não espera a fila das conferências de release.

**Endereço do daemon.** `engine-kit url <motor>` imprime a `url`, a `version` e o `pid` que o motor anuncia (`discover`, de `kit/client.mjs`), depois de conferir que ele responde.
O `shutdownToken` do anúncio nunca sai. Motor parado, sem anúncio ou com o anúncio apontando para um endereço morto: erro com a causa e o comando (`engine-kit ensure <motor>`), exit 1.
Vale para os motores que anunciam `url` no `runtime.json` (a casa de embeddings e o motor de grafo).

O `provision` grava dentro da pasta instalada o sha256 de cada arquivo extraído (`.engine-kit-files.json`). O `doctor --verify` confere a pasta contra esse registro, sob demanda
(não é o caminho comum): arquivo alterado ou ausente vira o estado `ADULTERADO` e o `--fix` reinstala a mesma versão. Arquivo novo não conta (a verificação confere só os arquivos do registro; a pasta é substituída inteira a cada troca, então nenhum estado do motor mora ali) e instalação anterior ao registro aparece como `SEM-REGISTRO`, nunca como adulterada. O registro mora ao lado dos arquivos: ele pega alteração parcial, não quem refaz a pasta inteira.

O mesmo diagnóstico é uma API, sem subprocesso e sem lançar:

```js
import { diagnoseEngines, engineView } from "engine-kit/kit/diagnose.mjs";
const r = await diagnoseEngines({ local: true, verify: true });   // { ok: true, rows } ou { ok: false, reason }
const json = await Promise.all(r.rows.map(engineView));          // igual ao `doctor --json`
```

### Verbos como API

Os verbos de leitura também são funções importáveis, sem subprocesso e sem parsear texto. Todas devolvem `{ ok:false, reason }` em vez de lançar; a exceção é `satisfiesRange`, que lança em faixa desconhecida.

```js
import { historyCommand, checkCommand, trustCommand, pathCommand, urlCommand, reportCommand, satisfiesRange } from "engine-kit/kit/inspect.mjs";
historyCommand("mcp-gateway");          // { ok:true, entries:[{ ts, engine, from, to, via }] }
await checkCommand("plugin.json");      // { ok, manifest, engines:[{ name, range, installed, state, satisfied, detail }] }
await pathCommand("mcp-gateway");       // { ok:true, name, path, pointer } ou { ok:false, reason }
await urlCommand("mcp-gateway");        // { ok:true, name, url, version, pid } (nunca o token)
satisfiesRange("1.9.0", "^1.2.0");      // true
```

O mesmo conjunto é servido por `engine-kit mcp` a quem fala MCP (Copilot, Claude Code, Cursor): uma linha JSON-RPC por mensagem no stdio, sem nenhuma tool que instale, fixe ou reverta, e quem falha volta com `isError:true` e o motivo.

`engine-kit list` lê só o manifest embarcado. `ensure` recusa antes de resolver ou baixar o motor cujo `platforms` não inclui esta máquina (`any` serve a todas). Um motor nativo cujo artefato muda por plataforma declara `install.byPlatform["<plataforma>-<arch>"] = { asset, entry }`: o kit sobrepõe esses campos ao `install` nessa máquina e as outras plataformas seguem com o `install` base (o motor de grafo traz `motor-de-grafo-linux-x64.tgz` e `bin/motor-de-grafo` para o Linux; a plataforma só entra em `platforms` quando a release com o asset dela está publicada).

Desatualizado → atualiza. Ausente → baixa. **Atualizado → reusa**. Fixado (`engine-kit pin`) → `FIXADO`, fica na
versão fixada; instalado diferente do pin → `FORA DO PIN`, e o `--fix` instala a versão fixada. O diagnóstico não baixa nada,
porque reusar é o caminho comum e precisa ser barato. Antes de trocar um daemon vivo, o doctor pede
o `shutdownPath` que o registry declara: no Windows, arquivo em uso não pode ser sobrescrito.

`engine-kit doctor --proveniencia` confere o atestado npm da versão do kit em uso: prova que o tarball publicado saiu do workflow `publish.yml` deste repositório, não que os arquivos instalados batem com ele.

`ENGINE_KIT_UPDATE_DELAY_HORAS=24` (default `0`, sem espera): `ensure` e `doctor` só trocam a versão instalada 24 h depois da release no GitHub; sem conseguir a data, fica a instalada. Vale também para `ensure --de` e `--faixa` sem `--version` (o motor mantido pode seguir fora da faixa até a carência vencer). `--version`, pin e primeira instalação não esperam; `ensureEngine` (a lib) e motor com updater próprio também não. `doctor --local` e as tools MCP não consultam o GitHub: usam a data já em disco e, sem ela, mantêm a instalada.

As buscas de `doctor --proveniencia`, da carência e do `lock` escrevem cada evento em `~/.engine-kit/busca.log` e no stderr e mostram uma notificação do Windows (a de conclusão e a de falha ficam até serem dispensadas; `ENGINE_KIT_NO_NOTIFY=1` desliga), com prazo por tentativa, tentativas limitadas e a cópia em disco antes da rede quando o dado não muda.

## Receitas

Cinco usos prontos do kit, só com comandos que existem (o `tests/test-readme-receitas.mjs` confere cada verbo e cada flag contra o `cli.mjs`).

### Hook de início de sessão

```sh
ENGINE_KIT_NO_AUTO_UPDATE=1 engine-kit doctor --local --json
```

Imprime uma lista JSON, uma linha por motor do manifest do pacote: `name`, `state`, `detail`, `warns`, `pin` e, nos motores que não são self-managed, `life` e `pointer`. O `--local` não consulta o registry de motores e o `ENGINE_KIT_NO_AUTO_UPDATE=1` impede que o hook atualize o kit. Leia o `state`: `OK`, `FIXADO`, `SELF-MANAGED`, `SEM-BUILD` e `SEM-RELEASE` não pedem ação; `AUSENTE`, `DESATUALIZADO`, `FORA DO PIN`, `ILEGÍVEL` e `ERRO` pedem (`ADULTERADO`, com `--verify`). O exit é 1 sempre que algum motor pede ação, inclusive `AUSENTE`, que numa máquina que não usa todos os motores é o normal: num hook, filtre o `state` dos motores que importam em vez de olhar o exit, ou passe `--exit-por-erro`: o exit 1 passa a valer só para `ERRO`, `ILEGÍVEL` e `ADULTERADO`, e `AUSENTE`, `DESATUALIZADO` e sobras saem com 0. A conciliação é `engine-kit doctor --fix`, na mão de quem decide; `engine-kit doctor --fix --dry-run` mostra antes o que ele faria, sem tocar em nada.

### Porta de CI

```sh
engine-kit check meu-plugin/plugin.json --json
engine-kit ensure --instalados --dry-run --falhar-se-desatualizado
engine-kit ensure vxk skill-engine --dry-run --falhar-se-desatualizado
```

O `check` sai com exit 1 quando um motor da faixa `engines` do plugin está ausente ou fora da faixa, e o `--json` traz o motivo de cada um. O `ensure --dry-run` sai 0 como sempre; com `--falhar-se-desatualizado` (só vale com `--dry-run`, com um ou vários motores ou com `--instalados`) sai com exit 1 se algum motor teria plano diferente de `reusar`: atualizaria, instalaria, manteria ou recusaria. Nada é baixado nem gravado.

### Provisionar no postinstall ou na primeira execução

```json
{ "scripts": { "postinstall": "engine-kit ensure vxk" } }
```

`engine-kit ensure vxk` é idempotente: com o motor em dia só reusa, sem baixar; senão instala ou atualiza conferindo sha256 e Ed25519. Falha (rede fora, artefato adulterado, plataforma sem build) é exit 1 com o motivo, e o `postinstall` falha junto: não há instalação calada pela metade. Na primeira execução do seu programa o comando é o mesmo; `ENGINE_KIT_NO_AUTO_UPDATE=1` mantém a versão instalada. Para congelar tudo o que ficou instalado, `engine-kit pin --instalados`; `engine-kit unpin --todos` solta de volta.

### Levar o ambiente para outra máquina

```sh
engine-kit export | ssh <outra-maquina> engine-kit import -
engine-kit export ambiente.json
engine-kit import ambiente.json --dry-run
engine-kit import ambiente.json
```

O `export` imprime (ou grava) nome, versão instalada e pin de cada motor, sem chave, caminho nem usuário; o `import` (`-` lê a entrada padrão) instala a versão registrada de cada motor com a conferência de sempre e refixa o que estava fixado; `--dry-run` mostra só o plano. Sem rede na outra ponta, leve os artefatos e as assinaturas:

```sh
engine-kit fetch vxk skill-engine --com-assinaturas --dest espelho
engine-kit fetch --de-export ambiente.json --com-assinaturas --dest espelho
engine-kit fetch --instalados --com-assinaturas --dest espelho
engine-kit ensure vxk --de-arquivo espelho/<artefato.tgz>
engine-kit ensure vxk --de-arquivo espelho/<artefato.tgz> --dry-run
engine-kit import ambiente.json --de-pasta espelho
```

O `fetch` grava ao lado de cada `.tgz` o `.sha256` e o `.sig` da release, já conferidos; `fetch --de-export` baixa tudo o que o documento do `export` registrou e `fetch --instalados` espelha o que está instalado aqui, numa chamada; o `--de-arquivo` instala do disco com sha256, Ed25519 e versão obrigatórios (com `--dry-run`, só confere e mostra o plano) e `import ambiente.json --de-pasta espelho` restaura de uma vez todos os motores do documento a partir da pasta do `fetch --de-export`, sem rede.

### Completion no shell

```sh
eval "$(engine-kit completion bash)"
```

Colocada no `~/.bashrc`, a linha dá completion aos verbos, às flags de cada verbo e aos motores do pacote (`zsh` e `powershell` no lugar de `bash` para os outros shells); o comando só imprime o script, sem rede e sem gravar nada.

## Como consumir

```js
import { ensureEngine } from "engine-kit";

const r = await ensureEngine("embed-house", {
  // O kit NUNCA adivinha a saúde do motor: quem conhece o protocolo é o consumidor.
  healthCheck: async (rt) => {
    const res = await fetch(`http://127.0.0.1:${rt.port}/health`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return null;
    const h = await res.json();
    return h.dim === 384 ? h : null;   // handshake: dimensão/modelo compatíveis
  },
});

if (!r.available) {
  // Degrade SINALIZADO — nunca silencioso.
  log(`embed-house indisponível: ${r.reason}`);
} else {
  usar(r.runtime.port);
}
```

Declare a dependência no manifesto do seu plugin (`npx engine-kit check <manifesto>` confere a faixa contra o que está instalado; `npx engine-kit ensure --de <manifesto>` instala o que falta):

```jsonc
{
  "name": "meu-plugin",
  "engines": { "embed-house": ">=1.0.0" }
}
```

### Adaptadores prontos

O `mcp-gateway` e o `neural-link` têm adaptador em `consumers/` que já sabe o handshake do motor — o consumidor
não precisa escrever `healthCheck` nem descobrir onde mora o token (os outros motores usam `ensureEngine` com o `healthCheck`
do consumidor, como no exemplo acima). Os dois fixam a chave do primeiro contato do manifest embarcado:

```js
import { ensureGateway } from "engine-registry/consumers/mcp-gateway.mjs";

const gw = await ensureGateway({ log });
if (!gw.available) { log(`gateway indisponível: ${gw.reason}`); return; }  // degrade SINALIZADO

// gw.url    -> http://127.0.0.1:7337/mcp
// gw.token  -> bearer (lido do cofre com ACL do dono); null vem com gw.tokenReason (o /mcp pode responder 401)
// gw.version -> versão instalada; gw.staleCache -> true quando o descritor veio de cache vencido (registry inacessível)
// A chave do primeiro contato (trustedKeys) é a do manifest embarcado; `refresh` e `registryUrl` passam adiante.
// gw.backends -> ["files", "memory", ...]
// gw.instructions -> { available: true, path, content } com o pacote de instruções do motor para o agente,
//                    ou { available: false, reason } (o gateway continua disponível)
```

## Garantias do kit

- **Integridade fail-closed** — o sidecar `.sha256` é obrigatório; ausente, malformado ou
  divergente = **aborta sem instalar**.
- **Autenticidade fail-closed** — quando o registry declara `install.publicKey`, o artefato só é
  extraído se a **assinatura Ed25519** conferir. Isso cobre o que o SHA256 **não** cobre: quem
  troca o artefato no release **regenera o `.sha256` junto** e passaria pela integridade. A
  assinatura amarra o artefato a quem detém a chave privada — que nunca sai da máquina do dono.
- **Um provisionamento por vez** — lock atômico (`wx`): consumidores concorrentes não brigam;
  os demais esperam o vencedor. Quem provisiona renova o mtime do lock a cada 40 s; só o lock sem
  renovação há 120 s (dono morto) é reclamado, então um download longo não perde o lock.
- **Download em fluxo, prazo por inatividade** — o artefato desce direto para `<asset>.<uuid>.part` (nunca
  inteiro em memória), com o sha256 calculado durante o download; a assinatura Ed25519 confere sobre
  esse digest. O prazo é `idleTimeoutMs` (60 s sem receber nenhum byte, `downloadTimeoutMs` é o nome
  antigo): um download lento que continua recebendo não expira. `engine-kit fetch` também confere o
  `.tgz` com hash em fluxo.
- **Nome do asset** — o `fetchArtifact` e o `fetch` só aceitam, em `install.asset`, um nome que começa por letra ou dígito e tem só letras, dígitos, `_ . + -` (sem espaço, `@`, `~`, acento, nem `_ - .` na frente), e recusam nome de dispositivo do Windows. Vale para qualquer registry próprio (`registryUrl`); nenhum asset do `manifest.json` público é afetado.
- **Caminhos do descritor** — `install.extractTo`, `install.entry` e `runtime.runtimeFile` precisam ser texto e ficar dentro do home do motor (o kit renomeia, apaga, lança e lê o anúncio ali), sem barra final nem segmento que termina em espaço ou ponto; `extractTo` igual ao home só vale no motor `self-managed` (`.`, que o kit não instala). O `home` fica dentro do home do usuário (nunca o próprio home dele, nem um caminho relativo); no motor do manifest embarcado, `home`, `extractTo` (padrão `bin`) e `runtime.runtimeFile` (o anúncio que o religar apaga; ausente vale ausente) têm de ser os do embarcado, em qualquer registry, e o valor declarado diferente é recusado com o motor, o declarado e o embarcado (o motor fora do embarcado só tem o confinamento deste item). Além disso, `shutdownPath`, `updatePath` e `healthPath` só valem como caminho do servidor local (`/…`, sem `//`, `@`, espaço nem `\`), para o token do anúncio não mudar de host nem de porta. Vale para qualquer registry próprio (`registryUrl`): a recusa traz o motivo e nada é baixado, apagado nem lançado; nenhum motor do `manifest.json` público é afetado.
- **Reúso por semver same-major `>=`** — dois consumidores com pins diferentes convergem no maior,
  sem loop de download. Major diferente = incompatível (o protocolo é atado ao major).
- **Troca atômica** — download em `.part` (apagado se qualquer passo falhar) → rename; extração em staging → swap. No Windows, o
  `ensureEngine` derruba o daemon antes pelo `shutdownPath` do descritor (`onBeforeReplace` troca o gancho, `false` desliga; arquivo em uso não pode ser sobrescrito).
- **Nunca lança** — toda falha vira `{ ok:false, reason }` / `{ available:false, reason }`. Quem
  decide como degradar é o consumidor.
- **Singleton do motor** — a corrida é resolvida **dentro** do motor (port-lock/bind); o kit só
  sobe e espera o auto-anúncio.

## Assinatura dos motores

Contrato **`ed25519-sha256-raw`** (o mesmo que o `vox-engine` já pratica em produção — a migração
dele não exige reassinar nada):

- assina-se o **SHA-256** do artefato (*hash-then-sign*), não o artefato direto;
- o `.sig` é a assinatura Ed25519 **crua: 64 bytes binários**, nunca base64;
- a chave **pública** (32 bytes hex) é **pinada** no `manifest.json`, em `install.publicKey`;
- a chave **privada** fica em `~/.engine-signing/<motor>_ed25519_private.key` e **nunca entra em
  CI** — é isso que impede um CI comprometido de forjar um release.

**Uma chave por motor**, não uma chave do publisher: um vazamento obriga a republicar aquele
motor, não a casa inteira.

Backup da pasta de chaves, cifrado com uma frase-senha (scrypt + AES-256-GCM) e gravado igual em duas mídias offline:

```sh
node tools/backup-keys.mjs backup --to E:\ --to F:\        # pede a frase-senha sem eco; relê e decifra as duas cópias
node tools/backup-keys.mjs check E:\engine-signing-<data>.ekb   # decifra e compara com ~/.engine-signing
node tools/backup-keys.mjs restore E:\engine-signing-<data>.ekb --to <pasta nova>
```

A frase-senha nunca vai em argumento, variável de ambiente ou log (`--passphrase-stdin` lê da entrada padrão).

`backup` e `check` que conferem gravam o sha256 de cada chave em `~/.engine-signing.backup.json`. Chave sem esse registro,
ou trocada depois dele, aparece como lembrete no `engine-kit doctor` e no `publish-base.ps1` antes de assinar; o lembrete
não trava a publicação.

Política do `provision`, sem meio-termo silencioso:

| Situação no registry | O que acontece |
|---|---|
| `publicKey` declarada | assinatura **obrigatória**; inválida/ausente = ABORT |
| `signatureRequired: true` sem `publicKey` | manifesto **inconsistente** = ABORT |
| `signatureAlgorithm` desconhecido | ABORT (nunca aceite silencioso) |
| nem chave nem exigência (motor ainda não migrado) | instala, mas o log **sinaliza** que a autenticidade não foi verificada |

### Raiz de confiança — por que a chave no manifest não bastava

A `publicKey` vinha do **mesmo `manifest.json`** que o kit baixa. Quem controla o repositório troca
o artefato, o `.sig` **e** a chave — e o fail-closed aprova os três, porque todos vêm da mesma
origem. É uma tranca com a chave pendurada na porta. Uma review corroborada apontou; está fechado
assim:

| Camada | Como funciona | Fecha o quê |
|---|---|---|
| **TOFU** (padrão, automático) | a chave do 1º contato é gravada em `~/.engine-kit/trust.json` depois que a assinatura (ou o atestado) confere; qualquer troca depois = **ABORT** | repo comprometido **depois** da adoção — o caso realista |
| **Pin do consumidor** | `ensureEngine(nome, { trustedKeys: { "<motor>": "<hex>" } })`; divergência = **ABORT** já no 1º contato | não depende do registry em momento nenhum (padrão do `vox-engine`) |
| **Chave no pacote** (`npx engine-kit ensure`/`fetch`/`pin`, mesmo com `--registry-url`; `ensureEngine`, `provision` e `fetchArtifact` no registry público) | o comando e a lib fixam a chave do `manifest.json` embarcado no pacote do npm; motor que o pacote não conhece, ou manifest embarcado ilegível, é recusado sem `trustedKeys`. Só a lib em registry próprio (`registryUrl`) segue em TOFU | registry comprometido **antes** do 1º contato: trocar a chave exige publicar um engine-kit novo, e a publicação deixa proveniência pública |

**Rotação de chave.** O dono troca a chave de um motor assinando a nova com a anterior: `node kit/update-manifest.mjs <motor> --public-key <nova> --rotate-from <arquivo da chave privada antiga>`
grava `install.rotation = { from, signature }` no manifest (`signature` é Ed25519 sobre `engine-kit:rotate:<motor>:<chave nova>`). O kit aceita a chave nova só quando a chave gravada
no `trust.json` (ou a fixada pelo consumidor em `trustedKeys`) é a `from` e a assinatura confere; então regrava o `trust.json` com a nova e a anterior deixa de valer. Troca sem essa
assinatura continua ABORT. A rotação é um salto a partir da chave que a máquina já conhece: quem ainda está duas chaves atrás precisa atualizar o kit (`npx engine-kit@latest`).
Sem a chave anterior (perdida ou vazada), a saída segue sendo explícita: apagar a entrada em `~/.engine-kit/trust.json`. Um `trust.json` que existe e
não se lê falha fechado: `ensure`, `pin`, `unpin`, `ensureEngine` e o doctor recusam explicando e não regravam o arquivo,
para não apagar as chaves de primeiro contato e os pins dos outros motores. Cada gravação bem-sucedida também copia o conteúdo novo para `trust.json.bak`, antes do rename (se a cópia
falha, nada é trocado e o erro sobe); a mensagem de `trust.json` ilegível manda restaurar a partir do `.bak` e só então oferece apagar.

**O que isto NÃO cobre, dito na cara:** comprometimento **anterior** ao primeiro contato (o TOFU
grava a chave do atacante), downgrade/replay e expiração. Fechar isso exige transparência pública
(**Sigstore/cosign**, **TUF**, *npm provenance*) — decisão de produto do dono, registrada e não
esquecida. Para 4 motores de um autor só, TOFU + pin cobre o vetor realista a custo operacional
zero; log de transparência cobre o resto a um custo bem maior.

## Estrutura

```
manifest.json    # o registry: descritor de cada motor (release, asset, entry, runtime, chave)
schema.json      # contrato do manifest (JSON Schema)
kit/
  index.mjs        # ensureEngine = resolve → provision → lifecycle
  resolve.mjs      # descobre o motor no registry (cache 6h, degrada p/ cache obsoleto)
  provision.mjs    # baixa/atualiza: SHA256 + assinatura fail-closed, lock e swap atômico
  lifecycle.mjs    # garante o processo vivo (daemon) ou entrega o binário (cli)
  register.mjs     # registerNeuralLink: roda o install() do neural-link instalado (ensure neural-link --register)
  trust.mjs        # trust.json por motor: chave do 1º contato, maior versão vista (anti-rollback) e o pin
  cli.mjs          # comando `engine-kit` (bin do pacote): ensure, fetch, pin, unpin, rollback, stop, doctor, list, history, check, trust e url
  inspect.mjs      # verbos de leitura: history, check (faixas de versão), trust, url e o relatório do doctor --report
  ensure.mjs       # ensure (inclusive `--de <manifesto>`), pin, unpin, rollback e stop: resolve → provision com a chave do manifest embarcado no pacote
  religar.mjs      # o ensure religa o daemon vivo que ele derrubou para trocar a instalação (boot.log, prazo, restarted)
  fetch.mjs        # fetch: baixa e confere motor ou app sem instalar
  doctor.mjs       # concilia a máquina inteira (OK, DESATUALIZADO, AUSENTE, FIXADO...); --fix aplica
  update.mjs       # o kit se atualiza (relança na última versão do npm); ENGINE_KIT_NO_AUTO_UPDATE=1 desliga
  signature.mjs    # contrato ed25519-sha256-raw — assinar e verificar na MESMA fonte
  keystore.mjs     # onde moram as chaves privadas (~/.engine-signing)
  gen-key.mjs      # gera o par de UM motor (com auto-prova)
  sign.mjs         # assina um artefato e prova a assinatura na hora
  update-manifest.mjs # patch do manifest parseado (nunca regex em JSON); --app para apps
  verify-release.mjs  # baixa a release publicada e prova o caminho do consumidor; --app para apps, --all para o catálogo inteiro
  verify-all.mjs      # o laço do --all: um motor ou app por vez, a falha de um não esconde os outros
  mcp.mjs             # `engine-kit mcp`: servidor MCP (stdio) sobre os verbos de leitura de inspect.mjs e o plano do ensure; não instala, não fixa e não reverte
  pre-voo.mjs         # pré-voo do publish-base `-Checar`: sha256, assinatura e versão do .tgz antes de criar a release
  publish-args.mjs    # preâmbulo comum de update-manifest e verify-release: argumentos, alvo e manifest.json
  app-release.mjs     # URLs e verificação de TODOS os assets de um app (manifest.apps)
  publish-base.ps1    # publicação de motor: identidade do gh → assina → release → manifest → prova
consumers/
  mcp-gateway.mjs  # adaptador pronto: handshake + token + shutdown do agregador MCP
  neural-link.mjs  # adaptador do neural-link: versão fixada pelo manifest e chave do primeiro contato
site/               # vitrine de produto dos motores (estática); processo em docs/PAGES.md
tools/              # ferramentas de autor: pages-branch (publica site/ na gh-pages), publish-manifest (manifest e README na main), checar-publicacao (o checklist do CONTRATO-MOTOR §6; --todos), contrato-vivo (o daemon vivo contra o contrato aberto), actions-minutes, ponte-marketplace, backup-keys, schema-check, regras-escopo e os geradores da vitrine
tests/
  smoke.mjs          # contratos do kit: node tests/smoke.mjs
  test-*.mjs         # contratos hermeticos (assinatura, trust, tar, apps, cache, doctor, gateway)
  e2e-*.mjs          # instalacao real de um motor do zero: node tests/e2e-install.mjs
```

## Verificar

```sh
node tests/smoke.mjs                     # contratos, offline
node tests/smoke.mjs --network           # resolvendo do registry remoto
node tests/test-signature.mjs            # contrato de assinatura (hermético)
node tests/test-signature.mjs --network  # + interop com uma release REAL do vox-engine
node tests/test-apps.mjs                 # catálogo de apps (hermético)
node tests/e2e-install.mjs               # baixa e sobe o mcp-gateway num HOME isolado (prova real)
node tests/e2e-install.mjs --local       # idem, mas usando o manifest.json que você vai publicar
node tests/e2e-install.mjs <motor> --local   # qualquer motor do manifest: resolve + provision num HOME isolado (só o mcp-gateway sobe daemon)
```

Para auditar o catálogo inteiro de uma vez, um motor ou app por vez (a falha de um não esconde os outros):

```sh
node kit/verify-release.mjs --all [--json] [--manifest <caminho>]  # baixa cada release publicada e confere sha256 + assinatura; exit 1 se alguma falha; --json imprime uma linha { ok, total, entradas:[{ tipo, nome, versao, estado, motivo? }] }
node tools/checar-publicacao.mjs --todos [--rede] [--json]       # o checklist do CONTRATO-MOTOR §6 de cada motor; exit 1 se algum item falha
```

Para provar o daemon vivo da casa de embeddings ou do motor de grafo contra o contrato aberto (só rotas sem efeito colateral; não sobe nem derruba o motor):

```sh
node tools/contrato-vivo.mjs <casa-de-embeddings|motor-de-grafo> [--json]   # exit 0 = conforme; 1 = resposta fora do contrato; 2 = motor não está vivo
printf %s "$TOKEN" | node tools/contrato-vivo.mjs motor-de-grafo --url http://127.0.0.1:8190 --token-stdin   # prova um endereço dado (grafo em modo equipe, HOME isolado); o token vem só pela entrada padrão
```

Para ver quais repositórios e workflows consomem os minutos do GitHub Actions da conta logada no `gh` (só leitura; os maiores
consumidores vêm marcados, assim como jobs que nem iniciaram por cobrança):

```sh
node tools/actions-minutes.mjs [--month AAAA-MM] [--days 3] [--top 5] [--json]
```

Para conferir o critério de remoção da ponte (CONTRATO-MOTOR §7), a busca de código do `gh` lista onde a URL antiga (`<dono>/copilot-marketplace/releases` e `<dono>/neural-link-runtime`) ainda aparece
nos repositórios do dono; o próprio `engine-registry`, que documenta a ponte, fica fora (`--exclude <repo>` tira outros):

```sh
node tools/ponte-marketplace.mjs [--owner <login>] [--exclude <repo>] [--json]   # exit 0 = nada falta migrar; 1 = falta; 2 = não deu para consultar
```

O `gh` roda sem `GH_TOKEN`/`GITHUB_TOKEN` (vale a conta do keyring). Busca incompleta ou truncada é exit 2, nunca "vazio". O exit 0 prova a ausência no índice do GitHub (só a branch padrão, sem arquivos grandes, com atraso de indexação), não nos clones locais.

## Publicar um motor

Veja o passo a passo completo em [`CONTRATO-MOTOR.md`](./CONTRATO-MOTOR.md). Em resumo:

```sh
node kit/gen-key.mjs <motor>          # uma vez por motor: gera a chave e imprime a pública
# ... o motor builda o próprio artefato ...
pwsh kit/publish-base.ps1 -Engine <motor> -Version <x.y.z> -Asset <artefato.tgz> -DryRun
pwsh kit/publish-base.ps1 -Engine <motor> -Version <x.y.z> -Asset <artefato.tgz>
pwsh kit/publish-base.ps1 -Engine <motor> -Version <x.y.z> -Asset <artefato.tgz> -Checar   # pré-voo opcional: prova sha256, assinatura e versão do .tgz antes de criar a release
```

Com `-Checar` (ou `node kit/pre-voo.mjs <asset>... --engine <motor> --version <x.y.z> --public-key <hex>`), o script confere o sidecar `.sha256`, a assinatura Ed25519 e a versão do `package.json` dentro do `.tgz` com as mesmas funções do `provision` e do `verify-release`, antes de criar a tag. Reprovou, nada foi publicado. Sem a flag o fluxo é o de sempre, e a prova final do consumidor continua obrigatória.

O `publish-base.ps1` confere a identidade do `gh` (o app Copilot injeta o token de uma conta de
trabalho nos processos filhos e o `gh` publica pela conta errada), assina, publica no registry,
atualiza o `manifest.json` **parseado** e a linha do README num worktree da `main`, **prova** (baixa a
release publicada e valida `sha256` + assinatura pelo caminho de um consumidor) e só então envia o commit
para a `main` e mescla na `develop`, sem passo manual. Se a mescla conflitar só no `manifest.json` ou no
README (linhas vizinhas mudadas nos dois ramos), o arquivo da `develop` recebe a mesma mudança que a `main` recebeu.

Antes de publicar, `node tools/checar-publicacao.mjs <motor> [--rede] [--json]` executa o checklist do [§6 do contrato](./CONTRATO-MOTOR.md): confere a chave de assinatura local, a entrada no manifest (schema), a
página de produto (o gate de `tests/test-pages-gate.mjs`) e a assinatura declarada, e lista os itens manuais pendentes. Com `--rede` confere também a release publicada (`kit/verify-release.mjs`), a página no ar e a
ponte. Exit 0 = nenhum item automático falhou; 1 = algum falhou ou não pôde ser checado (`NAO-CHECADO`, nunca contado como OK); 2 = uso errado ou contrato ilegível. Sem `--rede`, os itens de rede aparecem como `NAO-RODADO`.

O artefato deve ser **self-contained** (traz o próprio `node_modules` trimado): o motor precisa
subir numa máquina limpa, sem depender do consumidor.

## Aplicativos

`manifest.apps` é o catálogo de **aplicativos distribuídos**: produtos que o usuário baixa e
instala, com instalador, interface e atualização próprios. O `engine-kit` **não** os provisiona —
`resolve`/`provision` leem só `manifest.engines`. A entrada declara versão, tag e os assets por
plataforma, e a release mora aqui, no registry público, com download **sem login**.

| App | Versão | Plataformas | O que faz |
|---|---|---|---|
| `agent-launcher` | 1.3.36 | `win32-x64` | Abre Claude Code, Codex, Copilot CLI, VS Code e o Copilot app nos seus projetos por qualquer host de modelos. Leva só o launcher; cada ferramenta se instala pelo cartão dela. |
| `smart-design` | 0.3.5 | `win32-x64` | Serviço local que o agente de código chama por MCP para desenhar telas com sistema de design, renderizá-las e conferi-las em pixels antes de entregar. |

Um app só entra nesta tabela e em `manifest.apps` **depois** de a release pública existir e passar
em `node kit/verify-release.mjs --app <nome>` (download anônimo de todos os assets, `.sha256` e
`.sig`). Aplicativo integrador (como o WhatsApp Bridge, tag `whatsapp-bridge-vX.Y.Z`) vai em
`apps`; motor compartilhado com GUI e instalador próprios (como o Cerne) vai em `engines` com
`status: "self-managed"`.

### Contrato da entrada

- `release.assets[].name` aceita `{version}`; `checksum` e `signature` aceitam `{asset}` e
  `{version}`. Nome literal, sem placeholder, também vale. Prefira templates
  (`whatsapp-bridge-setup-{version}-win32-x64.exe`, `{asset}.sha256`): uma versão nova muda só
  `version`, sem reescrever os assets.
- `signature` ausente = `{asset}.sig`. Com `release.publicKey` declarada, **todo** asset precisa
  de `.sig` válido; `signatureRequired: true` sem `publicKey` é recusado.
- O schema é estrito: campo desconhecido na entrada, na release ou num asset é recusado.
- Uma chave por produto, como nos motores: `node kit/gen-key.mjs <app>` (a privada fica em
  `~/.engine-signing/<app>_ed25519_private.key` e nunca entra em CI).

### Publicar um app

O `publish-base.ps1` é dos motores (um `.tgz`, notas que falam do `engine-kit`). Um app publica
com **o próprio script**, que builda, assina cada asset com `node kit/sign.mjs <asset> --engine
<app>` e cria a release `<app>-vX.Y.Z` neste repositório. Do kit, o app usa só a parte do
manifest e a prova:

```sh
# 1ª vez: registre a entrada à mão em manifest.apps (o script ATUALIZA, não inventa descritor)
node kit/update-manifest.mjs --app <app> --version <x.y.z> --public-key <hex> \
     [--asset "<template>=<plataforma>" ...]
node kit/verify-release.mjs --app <app>   # baixa todos os assets sem login e confere
```


## Licença

MIT. Copyright (c) 2026 Allan Santos.
