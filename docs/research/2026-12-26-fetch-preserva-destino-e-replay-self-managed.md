# `fetch` que preserva o destino e anti-replay de versão para motor self-managed (2026-12-26)

## Tarefa 1: o `fetch` perdia um arquivo do usuário

### Prova do defeito (teste vermelho antes do código)

`tests/test-fetch-preserva-destino.mjs`, com a pasta de destino já trazendo `<asset>`, `<asset>.sha256` e `<asset>.sig` do usuário e um download que falha. Antes da correção, 4 casos reprovavam:

| Caso | O que acontecia |
|---|---|
| artefato assinado de versão antiga sob o nome da nova (com e sem `--com-assinaturas`) | `fetchArtifact` renomeava o `.part` por cima do arquivo do usuário, e o `rmSync(f.path)` da versão divergente apagava o resultado: a pasta ficava sem o `.tgz` |
| `.sig` do destino é uma pasta, com `--com-assinaturas` | o artefato já tinha sido substituído antes de a gravação dos sidecars falhar, e o `rmSync` o apagava |
| fetch de app com o destino do segundo asset ocupado por uma pasta | `verifyAppRelease` renomeava os assets um a um: o primeiro era trocado, o segundo falhava, e o `.part` ficava na pasta |

Os casos de sha256 errado, assinatura de outra chave e queda de rede já preservavam o destino (o `.part` era apagado antes do rename); ficam no teste como controle.

### Correção

`kit/fetch.mjs`: `emStage(destDir, quem, produzir)` roda a conferência inteira numa pasta `.engine-kit-fetch-<uuid>` dentro do `--dest` (mesmo volume, rename atômico) e só então entrega os arquivos:

- o que já existia sai do caminho (para o staging) e volta se algum rename falhar; destino que é pasta é recusado antes de qualquer rename, nunca movido;
- em falha o staging é apagado, e `destDir` fica byte a byte como estava; se a devolução do que existia antes falhar, o staging fica e a razão diz onde;
- em sucesso o comportamento é o de sempre (arquivo preexistente substituído pelo conferido), e os caminhos devolvidos são os finais.

Vale para o motor (artefato, versão do artefato e sidecars) e para o app (`verifyAppRelease` grava no staging, sem mudança em `kit/app-release.mjs`). `fetchArtifact` não mudou (o runtime não paga nada): o `destDir` que ele recebe passa a ser o staging. A recusa de destino dentro do home do motor roda antes, no `destDir` real, para a mensagem e o plano do `--dry-run` continuarem idênticos. `salvarSidecars` grava direto (sem `.part` por arquivo): ele só opera dentro do staging.

Sobra possível: se o processo morrer no meio, a pasta `.engine-kit-fetch-<uuid>` fica em `--dest` (como ficava o `.part`).

## Tarefa 2: anti-replay de versão para `vox-engine-installer.zip` e `cerne-setup-v{version}.exe`

### Fontes lidas e medições (acesso em 2026-12-26)

- `manifest.json` do repositório: assets `vox-engine-installer.zip` (vox-engine 0.33.8) e `cerne-setup-v{version}.exe` (cerne 0.4.18), ambos `signatureRequired`, `status: self-managed`.
- Releases públicas `AllanSantos-DV/engine-registry`, via `gh release view` e `https://github.com/AllanSantos-DV/engine-registry/releases/download/<tag>/<asset>` (artefatos baixados para uma pasta de amostra descartável, nunca executados):
  - `vox-engine-v0.33.8` e `vox-engine-v0.33.3`: o zip (775129 B e 765430 B) traz `Instalar.cmd`, `install.ps1`, `README.md`, `uninstall.ps1` e `vox_engine-<versão>-py3-none-any.whl`. Nem `install.ps1` nem o README trazem a versão em texto; o nome do wheel traz (`vox_engine-0.33.8-...`, `vox_engine-0.33.3-...`), e dentro do wheel `vox_engine-<versão>.dist-info/METADATA`.
  - `cerne-v0.4.18` e `cerne-v0.4.17`: o `.exe` tem 324809986 B (Inno Setup, PE32, 11 seções). O recurso de versão fica na seção `.rsrc` (offset 811520, 33280 B), nos primeiros 850 KB do arquivo; `ProductVersion` = `0.4.18` (e `0.4.17` na anterior), `FileVersion` vazio, versão fixa `0.0.0.0`. O valor vem completado com espaços (a primeira leitura devolvia `0.4.18` mais 40 espaços; o teste agora reproduz isso).

### O que fecha o replay

A assinatura (`ed25519-sha256-raw`) cobre o SHA-256 dos bytes do artefato, não o nome. Logo:

- **`.exe`, versão do nome:** não serve. O nome `cerne-setup-v0.4.18.exe` não entra na assinatura; um atacante que sirva o `.exe` antigo com o `.sha256` e o `.sig` antigos sob a URL nova passa na conferência e o nome continua "novo". Também não serve o `.sha256`/`.sig` virem do mesmo registry: o replay entrega os três de uma vez.
- **`.exe`, `ProductVersion` do PE:** serve, porque está dentro dos bytes assinados e se lê sem executar. Custo: ler o cabeçalho (4 KiB) e a seção `.rsrc` (33 KB no Inno Setup), nunca o arquivo inteiro (325 MB).
- **`.zip`, nome do wheel no diretório central:** serve, pela mesma razão; lê-se só o fim do arquivo (até 64 KiB mais o diretório central), sem extrair e sem inflar nada.

Decisão: o menor mecanismo que fecha o replay é ler a versão dos bytes do artefato, em JS puro, sem dependência nova: `versaoDoZip` (nome `<dist>-<versão>-<tags>.whl` no diretório central) e `versaoDoPe` (`ProductVersion` na seção `.rsrc`), usados por `versaoDivergente` ao lado da conferência do `.tgz`. Fail-closed: zip ou exe sem versão legível, ou de outra versão, é recusado e nada é gravado (o staging da Tarefa 1 garante que nem o arquivo do usuário é tocado). Outros formatos seguem como vieram.

`versaoDivergente` também é chamada por `kit/pre-voo.mjs` e `kit/verify-release.mjs`: o pré-voo do publicador e a prova pós-publicação passam a conferir a versão do zip e do exe, sem mudança nesses arquivos. Validação contra os artefatos reais: `vox-engine-installer.zip` de 0.33.8 e 0.33.3 e os primeiros 4 MiB dos `.exe` do cerne 0.4.18 e 0.4.17 conferem na versão certa e recusam a vizinha.

### Dependências do publicador (convenção, não contrato)

- vox-engine: o zip precisa continuar trazendo um wheel `<dist>-<versão>-<tags>.whl` com a versão do motor (vem do build do wheel; sem ele, o `fetch` recusa).
- cerne: o instalador precisa continuar gravando `ProductVersion` no recurso de versão do PE (hoje o `VersionInfoProductVersion`/`AppVersion` do Inno Setup). Se o build deixar de gravar, o `fetch` recusa e o pré-voo acusa antes da publicação. O ideal, se um dia valer o custo, é o publicador incluir um arquivo de versão assinado ou o manifest trazer o sha256 do artefato; hoje não é necessário.

### Fora do escopo (backlog)

O `fetch` de **app** (`agent-launcher` `.tgz`, `smart-design` `.whl`) segue sem conferir a versão do artefato: só sha256 e assinatura. Registrado em `docs/BACKLOG.md`.

## Orçamento (`node kit/budget.mjs`, bytes de código)

| | antes | depois |
|---|---|---|
| runtime (`kit/provision.mjs` não foi tocado por esta entrega) | 53851/54000 | 53903/54000 (a diferença é de outra frente em `provision.mjs`) |
| ferramental | 178128/180000 | 179809/180000 |

Custo em `kit/fetch.mjs`: 7837 para 9490 B de código (+1653 B líquidos). Medido por bloco: staging e entrega atômica (`emStage`) 973 B, leitura de versão (`ler`, `versaoDoZip`, `versaoDoPe`) 665 B, o resto é o ramo novo de `versaoDivergente` e a chamada dos dois blocos em `fetchCommand`, menos o que saiu. Para caber sem subir o teto: o `ko` de `signature.mjs` substituiu 18 literais `{ok: false, reason: ...}` (−300 B), `salvarSidecars` deixou de gravar por `.part` (ele só opera no staging), chaves de instrução única saíram dos `if` de retorno e a recusa de destino dentro do home foi içada, sem mudar comportamento.
