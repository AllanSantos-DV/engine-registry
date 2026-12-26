# Contrato de um motor no `engine-registry`

O que o repositório de **cada motor** precisa fazer para entrar aqui — e ser instalado com
integridade e autenticidade pelo `engine-kit`. Este documento é o insumo das sessões de
alinhamento: uma sessão por motor, seguindo este checklist.

> **Regra da casa:** o `engine-registry` (público) é o **canônico de consumo** — é o único que o
> `manifest.json` aponta e o único cuja falha de publicação aborta o release. O repositório
> privado do motor guarda **fonte, CI e histórico**, e pode receber um espelho da release. Dois
> canônicos seriam duas verdades, e a divergência apareceria para o usuário como *"atualizei e
> voltou a versão velha"*.

---

## 1. Uma vez por motor: a chave

```sh
node kit/gen-key.mjs <motor>
```

- grava a privada em `~/.engine-signing/<motor>_ed25519_private.key` (**nunca** versionar, **nunca**
  subir para CI);
- imprime a **pública** para colar no `manifest.json`, em `install.publicKey`;
- recusa sobrescrever uma chave existente: trocá-la invalidaria todas as releases já assinadas
  daquele motor nos consumidores que já a pinaram.

**Uma chave por motor.** Um vazamento obriga a republicar aquele motor, não a casa inteira.

## 2. O artefato

O motor builda o próprio artefato — o `publish-base.ps1` **não** builda nada. Um wheel Python, um
bundle esbuild e um `.tgz` multi-plataforma não têm nada em comum: "parametrizar" o build seria
reescrever cada build dentro do script.

Requisitos do artefato:

- **self-contained**: sobe numa máquina limpa, sem depender do consumidor (traz o próprio
  `node_modules` trimado, ou o runtime que precisar);
- o conteúdo vai na **raiz** do `.tgz` (o kit renomeia o staging inteiro para `<home>/<extractTo>`);
- a pasta de instalação `<home>/<extractTo>` (padrão `bin`) é **substituída inteira** a cada troca de versão e a cada reparo (`doctor --fix`): o motor não grava estado nem dados ali; estado e dados ficam no próprio home, fora do `bin` (por exemplo `<home>/data` e `<home>/run`);
- traz um `package.json` com o **mesmo `version`** que vai para o `manifest.json`.

> **Armadilha real:** o `provision` compara a versão do `package.json` **de dentro** do artefato
> com o pin do registry. Se o manifest disser `0.1.1` e o artefato disser `0.1.0`, o pin nunca é
> satisfeito e a máquina **reinstala o motor em toda chamada**. Bump de versão exige rebuild.

> **Armadilha do tar no Windows:** num terminal Git Bash, o GNU tar do Git vem antes no `PATH` e
> lê `C:\...` como host remoto (`Cannot connect to C: resolve failed`). Empacote com o tar nativo
> (`C:\Windows\System32\tar.exe`, bsdtar), chamando-o pelo caminho absoluto ou pondo `System32`
> antes no `PATH`. Na extração o kit já faz isso sozinho (`kit/provision.mjs`).

## 3. Publicar

```sh
pwsh kit/publish-base.ps1 -Engine <motor> -Version <x.y.z> -Asset <artefato.tgz> -DryRun
pwsh kit/publish-base.ps1 -Engine <motor> -Version <x.y.z> -Asset <artefato.tgz> `
     -SourceRepo AllanSantos-DV/<repo-privado>
```

O script faz, em ordem e com *fail-loud* em cada passo:

1. **zera `GH_TOKEN`/`GITHUB_TOKEN`/`GIT_CONFIG_PARAMETERS`** e confere `gh api user` contra o dono
   do registry — o app Copilot injeta o token de uma conta de trabalho em todo processo filho, e
   sem isso o `gh` publica pela conta errada;
2. assina cada artefato e **prova a assinatura na hora** (valida o legítimo, recusa o adulterado);
   com `-Checar` (opcional), roda também o **pré-voo** (`kit/pre-voo.mjs`): sidecar `.sha256`, assinatura e versão do `package.json`
   de dentro do `.tgz` conferidos com as mesmas funções da prova do passo 6, **antes** de criar a tag. Reprovou, nada foi publicado;
3. cria a release no registry (recusa se a tag já existir — artefato assinado não se sobrescreve);
4. espelha no repo privado, se `-SourceRepo` (falha aqui **avisa**, não aborta: não é o canônico);
5. num worktree temporário a partir da `main` (`tools/publish-manifest.mjs`), atualiza o `manifest.json`
   **parseado** (nunca regex em JSON) e a linha do motor no README;
6. **prova o caminho real**: baixa a release publicada e valida `sha256` + assinatura como um
   consumidor faria. *"Publiquei"* não é prova — asset faltando, `.sig` esquecido e tag errada só
   aparecem quando alguém tenta instalar, em produção;
7. com a prova verde, commita e envia o manifest e o README para a `main` (é dela que os consumidores
   leem) e mescla a `main` na `develop` (conflito só no manifest ou no README: a `develop` recebe a mesma mudança).
   Prova vermelha não envia nada; a cópia de trabalho local não é tocada.

## 4. Onde o motor instala — e como o consumidor ACHA

Esta seção existe porque a ausência dela custou caro: um consumidor escreveu o caminho do
executável **de cabeça**, errou por um segmento, e o mesmo palpite foi copiado para três
conectores em duas linguagens. O motor ficava "não instalado" com o binário no disco, e o
consumidor entrava em laço de reinstalação que nunca resolvia.

**Layout de instalação (Windows, por-usuário):**

```
%LOCALAPPDATA%\<motor>\           ← raiz  (a ÚNICA parte que o consumidor pode assumir)
    venv\Scripts\<motor>.exe      ← o CLI              ⚠ tem 'venv'
    venv\Scripts\python.exe       ← o interpretador do motor
    logs\daemon.log
    run\daemon-<hash>.pid
    cli.json                      ← o PONTEIRO publicado pelo motor
```

**Como o consumidor acha o CLI — nesta ordem:**

1. variável de ambiente de override (`<MOTOR>_CLI`), se existir e apontar para arquivo real;
2. **`<raiz>/cli.json`** — o motor grava ali o caminho do próprio executável, derivado do
   `sys.executable` do venv dele. Não é palpite: é o motor declarando onde está;
3. só então o layout acima, como plano B para o **primeiro contato** (antes de o motor ter
   rodado alguma vez, o ponteiro ainda não existe);
4. `PATH` por último — e sabendo que normalmente **não resolve**: ninguém ativa o venv do motor.
   Procurar no `PATH` primeiro ainda arrisca pegar um binário homônimo de outro projeto.

**Regras para quem escreve um consumidor:**

- **Não escreva o caminho de memória.** A resposta está no código do motor
  (`bootstrap.daemon_paths()`, `sdk/python/vox_lifecycle.py`) e no `cli.json`. Se você está
  digitando `Scripts` sem olhar, você está adivinhando.
- **Não duplique a descoberta em N conectores.** Cada cópia é um lugar a mais para o palpite
  errado sobrar quando o layout mudar. Um erro copiado três vezes leva três releases para sair.
- **Ausência do motor é ESTADO, não exceção**: devolva "não instalado" e deixe o bootstrap
  decidir. Levantar aqui transforma primeiro-uso em erro.

**Regra para quem publica o motor:** o motor **declara** onde se instalou (escreve o
`cli.json` no arranque do daemon e em qualquer invocação do CLI, com escrita atômica). Publicar
um ponteiro para arquivo inexistente é pior que não publicar — o consumidor confiaria nele.

### Motor com atualizador próprio

Um motor pode trazer o próprio updater (o servidor do grafo atualiza por `POST /api/v1/server/update`) e mesmo assim ser instalado pelo `engine-kit ensure`. Dois atualizadores sobre a mesma pasta se desfazem: o kit baixaria a versão do registry por cima da que o motor acabou de buscar, e o motor buscaria de novo. A regra que impede isso é uma só: **cada pasta instalada tem um dono por vez**.

- O motor declara o caminho em `runtime.updatePath`. Sem ele, o dono é sempre o kit.
- **Pasta ausente:** o kit instala (sha256 e Ed25519, como qualquer motor). Daí em diante a pasta é do updater do motor.
- **Pasta presente:** `ensure`, `ensureEngine` e `doctor --fix` não baixam nem trocam nada, nem para uma versão mais nova nem para uma mais velha que a do registry. O `ensure` devolve `available` com a versão que o registry anuncia, o `ensureEngine` devolve `engine.updateAvailable`, e o `doctor` mostra OK (`o motor atualiza pelo próprio updater`).
- **O dono pede de propósito:** `ensure --version x.y.z` e `pin` instalam exatamente essa versão (o kit derruba o motor pelo `shutdownPath`, troca a pasta e o updater continua dali), e `doctor --fix` reinstala uma instalação ilegível.
- **O que o updater do motor promete:** verifica a mesma assinatura Ed25519 da `install.publicKey` do manifest (um updater que aceita artefato sem a chave do registry abre o que o kit fecha), troca a pasta inteira (`bin/`) e mantém o `package.json` do home com a versão instalada, porque é dele que o kit lê o que está em disco.
- **O que o kit deixa de fazer:** a conferência de hashes (`doctor --verify`) pula esse motor, porque o updater legitimamente muda os arquivos extraídos.

### Casa de embeddings e motor de grafo

`casa-de-embeddings` e `motor-de-grafo` são motores `kind: cli` no sentido do vxk: o kit entrega o executável (`bin/<motor>.exe`) e o desliga pelo `shutdownPath`; quem sobe o daemon é o cliente compartilhado (`kit/client.mjs`, `ensureHome`), que espera o anúncio. O anúncio é `run/daemon.json` dentro do home e traz `url`, `port`, `pid`, `version` e `shutdownToken` (`x-casa-token` na casa, `x-shutdown-token` no motor de grafo). Os dois já têm release assinada e saíram de `pending-release`. Uma entrada nova que ainda não tem release fica `status: pending-release` até a primeira: o `ensure` recusa dizendo isso, o `doctor` mostra SEM-RELEASE sem pedir ação e o README e a vitrine só a anunciam depois.

Um produto usa os dois sem peça local:

```js
import { ensureHome, casaClient, grafoClient, CASA, GRAFO } from "engine-kit/kit/client.mjs";
const casa = await ensureHome(CASA);          // { ok:false, reason } diz o que faltou e o comando que resolve
// o executável que sobe e morre volta na hora, com o código de saída e o fim de <home>/run/boot.log (a saída dele vai para esse arquivo)
const v = await casaClient(casa).embed(["texto"], { priority: "interactive" });
const grafo = await ensureHome(GRAFO);
const g = grafoClient(grafo);
await g.ready("C:/projeto");                  // status → ingest → espera até ready
const s = await g.symbols("C:/projeto", { query: "ensure" });
```

O cliente cumpre os contratos abertos publicados: `POST /embed` e `POST /similarity` (formato do TEI) e `POST /rerank` (Cohere e Jina) da casa, e `POST /api/v1/graph/<status|ingest|symbols|search|callers|callees|references>` do servidor do grafo (path-autoritativo; o servidor deriva o projeto do `path`). Uma resposta fora do contrato (quantidade de vetores errada, índice de rerank fora do intervalo, cosseno fora de [-1, 1]) é recusada, nunca repassada. Os esquemas e os exemplos da casa estão em `tests/contratos/casa` e os do grafo em `tests/contratos/grafo` (um esquema de pedido, um de resposta e os exemplos válidos e inválidos de cada rota); o teste do grafo usa um servidor falso com a forma documentada em `docs/REST.md` do servidor, e `node tools/contrato-vivo.mjs <motor>` prova o daemon vivo contra esses esquemas.

## 5. Disciplina de release

Release não é ferramenta de depuração. Publicar para "ver se agora vai" gasta número de versão,
polui o histórico e obriga todo consumidor a decidir se atualiza — para descobrir o bug seguinte.

- **Reproduza o defeito localmente antes de versionar.** Se você não sabe qual linha falha, não
  há o que publicar.
- **Valide pelo caminho REAL do consumidor**, não pela peça isolada. Testar `find_vox()` sozinho
  não prova que o worker sobe; foi assim que três releases seguidas saíram sem resolver.
- **Uma release deve carregar a correção E o teste que a trava.** Sem o teste, o mesmo erro
  volta em silêncio na próxima refatoração.
- Sinal de alerta: duas releases do mesmo motor no mesmo dia com poucos minutos de intervalo.
  Isso não é entrega incremental, é depuração em produção.

## 6. Checklist por motor

`node tools/checar-publicacao.mjs <motor> [--rede] [--json]` executa as linhas automatizáveis e lista as manuais pendentes. Cobre a chave de assinatura (existe e deriva a `publicKey` do manifest), a
entrada no manifest (schema e `install.entry`), `pagesUrl`/`pagesPendente` (o gate de `tests/test-pages-gate.mjs`) e a assinatura declarada (`publicKey`, `signatureAlgorithm`, `signatureRequired:true`,
`repo` engine-registry). Com `--rede` cobre também a release publicada e conferida (`kit/verify-release.mjs`), a página no ar e a ponte. Item que não conseguiu checar é `NAO-CHECADO` e reprova (exit 1);
sem `--rede` os itens de rede ficam `NAO-RODADO`, visíveis. A lista vem das linhas abaixo: linha que o script cobre e que sair daqui quebra o script (`tests/test-checar-publicacao.mjs` trava isso).

```
[ ] chave gerada em ~/.engine-signing/<motor>_ed25519_private.key
[ ] entrada do motor existe no manifest.json (kind, home, install.entry, platforms)
[ ] pagesUrl (página de produto com vídeo, nascida no repo do motor) ou pagesPendente com o motivo — tests/test-pages-gate.mjs
[ ] build produz artefato self-contained, com package.json na versão certa
[ ] publish-base.ps1 rodado em -DryRun sem erro
[ ] release publicada no engine-registry com .tgz + .sig + .sha256
[ ] manifest.json com publicKey, signatureAlgorithm, signatureRequired:true, repo=engine-registry
[ ] node kit/verify-release.mjs <motor>  → verde
[ ] node tests/e2e-install.mjs <motor> --local  → instala num HOME isolado (o mcp-gateway também sobe)
[ ] o motor PUBLICA o ponteiro do CLI (<raiz>/cli.json) no arranque — nada de o consumidor adivinhar
[ ] nenhum consumidor tem caminho de instalação escrito à mão (grep por "Scripts" nos conectores)
[ ] o defeito foi reproduzido pelo caminho REAL do consumidor, não só na peça isolada
[ ] a correção vai junto com o teste que a trava
[ ] consumidores apontados para o engine-registry (o repo antigo deixou de ser consultado)
[ ] grep nos repos dos consumidores pela URL antiga retorna ZERO   ← critério de remoção da ponte (`node tools/ponte-marketplace.mjs` confere pela busca do gh)
[ ] só então: release antiga marcada como deprecated / removida
```

## 7. Estado da migração

| Motor | `kind` | Fonte (privado) | Release canônica | Assinado | Ponte no canal antigo |
|---|---|---|---|---|---|
| `mcp-gateway` | daemon | `mcp-bridge` (branch `feat/mcp-gateway`) | `engine-registry` ✅ | ✅ | — (nunca esteve lá) |
| `embed-house` | daemon | `embed-house` | `engine-registry` ✅ | ✅ | `copilot-marketplace` |
| `neural-link` | **cli** | `neural-link` | `engine-registry` ✅ | ✅ | `neural-link-runtime` (redirecionado) |
| `vox-engine` | daemon (`pipe`), **self-managed** | `vox-engine` | `engine-registry` ✅ | ✅ | `copilot-marketplace` |
| `vxk` | **cli** (shim stdio; daemon único próprio, desligado pelo `ensure` via `runtime.shutdownPath`) | `visual-explainer` | `engine-registry` ✅ | ✅ | — (nunca esteve lá) |
| `cerne` | daemon, **self-managed** | `cerne` | `engine-registry` ✅ | ✅ | — (nunca esteve lá) |
| `skill-engine` | **cli** | `skill-engine` | `engine-registry` ✅ | ✅ | — (nunca esteve lá) |
| `client-harness` | **cli** (daemon único próprio, desligado pelo `ensure` via `runtime.shutdownPath`) | `harness-padroes-cliente` | `engine-registry` ✅ | ✅ | — (nunca esteve lá) |
| `casa-de-embeddings` | **cli** (daemon único por máquina, desligado pelo `shutdownPath`) | `casa-de-embeddings` | `engine-registry` ✅ | ✅ | — (nunca esteve lá) |
| `motor-de-grafo` | **cli** (daemon único, desligado pelo `shutdownPath`) | `motor-de-grafo` | `engine-registry` ✅ | ✅ | — (nunca esteve lá) |

Cada repo de motor tem o próprio `publish.ps1`, que **builda** o que é específico dele e **delega**
ao `kit/publish-base.ps1` a parte comum (identidade do `gh`, assinatura, release, manifest, prova).

### Consumidores repontados

| Consumidor | Motor | O que mudou |
|---|---|---|
| `modo-auto` + espelho no marketplace | embed-house | `provision.mjs` → registry |
| `copilot-voice` | vox-engine | `tools/sdk-drift.ps1` baixa o canônico do registry — **gate verde, provado nesta máquina** |
| `Action`, `cerne` | vox-engine | `vox_sdk.py` vendorizado → registry |

### O que ficou de propósito

- **`copilot-voice` / `voice-chat`: o SDK vendorizado NÃO foi tocado.** Essas cópias são
  **byte-idênticas** ao canônico publicado (é o que o gate anti-drift verifica). Editá-las agora
  criaria drift contra o canônico atual e **quebraria o publish desses consumidores** — por 404 do
  gate, não por bug. Elas migram sozinhas na próxima release do vox, quando os flats publicados já
  carregarem a URL nova. Enquanto isso, continuam achando a release pela ponte.
- **Cópias em worktrees de feature** (`hermes-agent-*`, `cerne-feat-*`): são branches de trabalho,
  não distribuição. Migram no merge.
- **Escopo por projeto no dispatcher**: o campo `project` já é aceito, validado e propagado; o
  **filtro** por escopo é o próximo passo. A ordem é essa de propósito — ligar o filtro antes de
  alguém mandar o campo silenciaria todos os handlers de uma vez.
- **Skill Manager provisionando pelo kit**: hoje ele embute e faz o deploy do runtime. É extensão
  em produção; a troca entra junto com o ciclo do escopo.

### Sobre remover as releases do `copilot-marketplace`

**Não apague antes do critério bater.** O critério é binário:

> um `grep` nos repositórios dos consumidores pela URL antiga daquele motor retorna **zero**.

Hoje ainda retorna para `copilot-voice`/`voice-chat` (SDK vendorizado byte-idêntico ao canônico
publicado). Enquanto não zerar, a ponte fica — com aviso de depreciação no corpo da release.

