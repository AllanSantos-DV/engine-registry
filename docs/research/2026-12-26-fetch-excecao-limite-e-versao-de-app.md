# `fetch`: exceção vira recusa, leitor com limite, log com o caminho final e versão do app (2026-12-26)

Prova de cada item: `tests/test-fetch-excecao-limite-e-versao-de-app.mjs`, visto vermelho (21 falhas) antes do código e verde depois.

## Fontes lidas (acesso em 2026-12-26)

- `docs/research/2026-12-26-fetch-preserva-destino-e-replay-self-managed.md` e `docs/research/2026-11-12-backlog-decidido-stop-token-e-pasta-estavel.md`: o desenho do staging e do anti-replay de motor.
- Wheel: https://packaging.python.org/en/latest/specifications/binary-distribution-format/ diz que o conteúdo do wheel traz `{distribution}-{version}.dist-info/` com o `METADATA`, que a versão do nome do arquivo é a normalizada e que ela não pode conter `-`. A página não diz como o campo `Version:` do `METADATA` se liga ao nome da pasta; por isso a versão é lida do nome da pasta `.dist-info`, que se acha no diretório central sem inflar nada, e não do `METADATA`.
- https://nodejs.org/api/fs.html: a página lida só traz `fs.readSync(fd, buffer, offset, length[, position])`; a forma `readSync(fd, buffer, {position})` usada no `ler` não aparece no trecho lido (funciona no Node 24 desta máquina; `engines` do pacote pede >=18).
- Artefatos reais, baixados com `gh release download` (repositório `AllanSantos-DV/engine-registry`) para uma pasta descartável e nunca executados: `smart_design-0.3.5-py3-none-any.whl` (209679 B) e `agent-launcher-1.3.28-win32-x64.tgz` (3879857 B), mais `agent-launcher-1.3.29-win32-x64.tgz`.
  - O wheel traz `smart_design-0.3.5.dist-info/` no diretório central.
  - O `.tgz` do agent-launcher é do `npm pack`: o `package.json` fica em `package/package.json` (`@allansantos-dev/agent-launcher`, `version` 1.3.28), não na raiz como nos tarballs dos motores. O `installedVersion(dir)` sozinho devolveria `null` e o fetch recusaria a release certa.
  - Com o código novo, `versaoDivergente` confere a versão certa (null) e recusa a vizinha (0.3.4 pedido ao wheel 0.3.5; 1.3.29 pedido ao tgz 1.3.28) dizendo as duas versões.
  - Observação fora do escopo: o catálogo traz agent-launcher 1.3.28 mas há releases até a v1.3.36.

## Item 1: exceção dentro de `produzir`

`emStage` prometia "nunca lança", mas o `try` externo só tinha `finally`. Uma exceção em `produzir` (um `log` que lança, um download que devolve lixo e quebra `createHash.update`) saía como rejeição. Agora há um único `catch`: desfaz o que já foi renomeado (nada, se a exceção veio antes da entrega), devolve `{ok:false, reason}` com o nome do motor ou app e a razão da exceção, e o `finally` apaga o staging. A recusa de entrega e a exceção passam pelo mesmo caminho, com a mesma frase ("não consegui concluir em <destino>: <razão>"). Pelo mesmo caminho, uma exceção da conferência de versão (disco, `tar`) vira recusa, o que dispensou o `.catch` local do ramo de motor.
`versaoDivergente` continua lançando quando não consegue ler o artefato (o `pre-voo` e o `verify-release` não mudam).

## Item 2: `ler` alocava o tamanho escrito no arquivo

`ler(fd, pos, n)` alocava `n`, que vem do EOCD do zip (0xFFFFFFFF no zip64) ou do `SizeOfRawData` do PE. Agora aloca `min(n, tamanho - pos)`: nunca mais do que o arquivo tem. `pos` depois do fim dá tamanho negativo, o `Buffer.alloc` lança e a leitura cai no "versão ilegível" já existente (fail-closed). O teste espia `Buffer.alloc` e exige que a maior alocação não passe do tamanho do arquivo (zip64, diretório central além do fim, zip sem wheel, PE com tamanho absurdo); antes, 4294967295 e 65557 B.

## Item 3: o log citava o staging

`fetchArtifact` logava `verificado em <stage>/<asset>`, pasta que o `fetch` apaga. A linha agora diz só `verificado` (no runtime, -10 B) e o `emStage` loga, depois que os renames passaram, `gravado em <caminho final>` (motor e app). O log roda dentro da entrega: se lançar, a entrega é desfeita. Duas linhas dizem o que é verdade em cada momento; o CLI continua imprimindo o caminho final no `OK ... não instalado: <caminho>`.
Opção mais barata, não adotada: deixar o log do `emStage` de fora (cerca de 100 B de ferramental) e confiar no `OK` do CLI.

## Item 4: versão do app

O `fetch` de app conferia só sha256 e assinatura: uma release antiga assinada servida no endereço da nova passava (o mesmo buraco já fechado para motor). Agora, depois do `verifyAppRelease` e ainda no staging, cada asset passa por `versaoDivergente(asset, app)`:

- `.tgz`: `package.json` extraído, na raiz ou em `package/` (o prefixo do `npm pack`); o `package/` também vale para motor, onde o `provision` continua exigindo a raiz ao instalar.
- `.whl`: `<dist>-<versão>.dist-info/` no diretório central. A regra do zip ganhou a alternativa no mesmo regex do wheel aninhado do instalador do vox-engine.
- A versão pedida é a do manifest embarcado, ou a do `--version` quando dado; versão do manifest que não é semver é recusada (antes passava). Formatos que não são esses seguem como vieram.
- Limite assumido: versão SemVer com pré-release (`1.0.0-rc.1`) não confere com a normalização PEP 440 do wheel (`1.0.0rc1`) e é recusada; fail-closed.
- `verifyAppRelease` não mudou, então `verify-release --app` não confere a versão do artefato (segue como estava).

O fixture de `tests/test-fetch.mjs` (app `.tgz` com o texto "conteudo-do-app") passou a ser um tgz de verdade com versão 2.0.0, porque um `.tgz` que não é tarball agora é recusado.

## Orçamento (`node kit/budget.mjs`, bytes de código)

Ver o relatório de entrega: `kit/fetch.mjs` 9490 para 9711 (+221); `kit/app-release.mjs` sem mudança; `kit/provision.mjs` -10 (a linha do log).
