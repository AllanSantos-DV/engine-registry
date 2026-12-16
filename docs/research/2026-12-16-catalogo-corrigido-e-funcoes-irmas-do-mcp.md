# Catálogo corrigido, portão `catalogo` e três tools irmãs do MCP (2026-12-16)

## O que o dono não via

O `manifest.json` e a tabela do README listavam `vox-engine` 0.33.4 enquanto a release publicada no GitHub era `vox-engine-v0.33.8`. Quem lê o catálogo (o `engine-kit`, a vitrine) não via a versão nova. Medido em 2026-12-16 com `gh release list` contra o manifest da `develop`.

Correção: manifest e README em 0.33.8 (assinaturas e hashes conferidos por `node kit/verify-release.mjs vox-engine`). Depois da correção, `versionProblems` sobre os 13 produtos do manifest e a lista de releases publicadas devolve zero problemas.

## O portão que impede a repetição

`tools/versoes-do-catalogo.mjs` (lógica extraída de `tests/test-manifest-versions.mjs`, que agora a importa) e o item `catalogo` em `tools/checar-publicacao.mjs`: reprova quando o manifest lista versão diferente da última release publicada do produto e cita as duas versões; se as releases não puderam ser listadas, o item é `NAO-CHECADO` e reprova, nunca `OK`. Dois testes novos em `tests/test-checar-publicacao.mjs`, vistos falhando antes do código. Rodado ao vivo (`checar-publicacao --todos --rede`): `catalogo` OK em todos os produtos; as falhas `ponte` (5 arquivos em 3 repositórios de outros projetos ainda apontam para a URL antiga do marketplace) e `chave` (chave privada do vox-engine ausente nesta máquina) são de outros itens do portão.

## Lente de funções irmãs

Revisor sem o pedido nem a conversa, só código e documentação (haiku, effort high). Quatro candidatos:

1. `engine_plan` para todos os instalados (aditiva): reusa `instaladosAtualizaveis` e `ensureCommand({ dryRun })`.
2. `engine_import_plan` (aditiva): reusa `importCommand({ dryRun })` e `lerDocumento`.
3. `engine_verify_release` (aditiva): reusa o script `verify-release`.
4. `pin`/`rollback --dry-run` no MCP: descartada pelo dono, contradiz a regra escrita em `kit/mcp.mjs` (nenhuma tool de pin ou rollback).

Nenhuma é substitutiva: as três primeiras só acrescentam um jeito novo e deixam o uso anterior intacto, então foram construídas direto.

## O que foi construído (kit 0.2.22)

- `engine_plan` ganhou `instalados` (booleano); `engine` e `instalados` são opcionais, exatamente um é exigido, os dois juntos e `engine` vazio são recusados. O envelope do modo `instalados` é `{ ok, engines: [{ name, ...plano, detail }] }`, como o `--json` do CLI.
- `engine_import_plan { arquivo }`: o plano do `import --dry-run`; `-` (entrada padrão) é recusado porque o servidor MCP fala pela entrada padrão.
- `engine_verify_release { engine }`: executa `kit/verify-release.mjs <motor>` num processo filho (`windowsHide`, teto de 10 min) e devolve a última linha da saída; falha vira `isError` com o motivo do script, nunca sucesso fingido. Baixa o artefato para `verify/` do `ENGINE_KIT_HOME`, nunca para a instalação, e o `doctor --fix` limpa essa pasta.
- Testes: `tests/test-mcp-irmas.mjs` (25 casos, todos vistos falhando antes da implementação) e os três testes antigos que afirmavam a lista de onze tools foram atualizados para treze.

## Orçamento do ferramental

Antes: 143461/143500. Depois: 147087; teto 143500 → 147200 em `kit/budget.mjs`, com a nota do delta (+3626 B medidos, quase tudo é texto de descrição das tools). Runtime 38941/39000 e cliente 10685/10700 não mudaram: o caminho do `import "engine-kit"` é o mesmo.

## Testes de tempo do religar daemon

A suíte completa reprovou três vezes em `tests/test-ensure-religa-daemon.mjs`, sempre em casos de tempo diferentes e só na rodada completa, com ~52 processos node de outras sessões na máquina. Passava isolado. Corrigido só no teste (prazos de 2000/2500 ms para 6000 ms, tolerância de 1500 para 4000 ms e piso do filho de 6000 ms no caso `piso-filho`); o código do kit não mudou. Rodada completa seguinte: 2434 OK, 0 FALHA, 107 `TUDO VERDE`, exit 0.

## Fontes

- Releases: `gh release list --repo AllanSantos-DV/engine-registry`, acessado em 2026-12-16.
- Pesquisas anteriores aplicadas: `2026-11-13-rotacao-rollback-diagnostico-verificacao-list-e-vitrine.md` (verificação da instalação e `list`), `2026-11-12-backlog-tecnico-g2-o-p-e-verify-release.md` (verify-release e a regra de leitura do MCP), `2026-11-25-lente-do-manifest-plataforma-funcoes-irmas.md` (formato da lente), `2026-10-23-manifest-gateway-0.14.0-e-tar.md` (manifest e processo filho no Windows).

## Revisão independente de main..develop e disposição (2026-12-16)

Revisor haiku, esforço alto, só o diff (315 linhas, docs fora), develop em a7f06e5. Veredito do revisor: REQUEST_CHANGES. Todos os achados foram corrigidos em c95228a, cada um com caso de teste visto verde:

| Achado | Disposição |
|---|---|
| `engine_verify_release` aprovava motor sem publicKey (script sai 0 com AVISO) | Corrigido: só `ok` com a linha `assinatura : … OK`; senão isError. Caso novo. |
| A conferência usa o manifest embutido no kit, não o do registry, e a resposta não dizia a versão | Corrigido: descrição diz "na versão que o manifest deste kit anuncia" e a resposta traz `versao`. Mesmo comportamento do `verify-release` do CLI. |
| `engine_import_plan` aceitava `/dev/stdin`, `/dev/zero`, FIFO | Corrigido: só arquivo comum até 1 MiB (`statSync`). Dois casos novos (pasta e arquivo grande). |
| Sem limite de concorrência no `engine_verify_release` (artefatos de centenas de MB, mesmo arquivo de conferência) | Corrigido: fila, uma conferência por vez. Caso novo mede pico de 1 com três chamadas. |
| Comentário dizia que a pasta `verify/` é descartada no próximo `doctor --fix` | Corrigido: o `doctor --fix` limpa pela idade. |
| Testes injetavam a conferência e não cobriam o mapeamento ok | Coberto: o caso do script sem assinatura exercita a decisão sobre a saída. O caso de motor fora do manifest continua rodando o script de verdade. |
| Guarda "nenhuma tool de escrita" excluía `engine_import_plan` pelo nome | Mantido: as checagens de comportamento de `test-mcp-irmas.mjs` provam que não instala nem fixa. |

Duplicados no tip: jscpd 4 sobre `kit/`, `tools/versoes-do-catalogo.mjs`, `tools/checar-publicacao.mjs` e `tests/test-mcp-irmas.mjs` (mínimo de 8 linhas e 60 tokens): 0 clones em 33 arquivos.

Suíte completa depois da última edição: 2464 OK, 0 FALHA, 108 TUDO VERDE, exit 0. Teto do ferramental 148200 (medido 148146).

## Instalação na máquina real (uma vez)

`npm pack` de c95228a e `npm install -g` do tgz sobre o engine-kit 0.2.21 global (backup da pasta anterior em `%TEMP%\ek-pack\backup-engine-kit-0.2.21`). Exercitado pelo binário instalado: `engine-kit mcp` responde `initialize` com 0.2.22 e lista 13 tools; `engine_plan {instalados:true}` devolve o plano dos motores instalados; `engine_import_plan` sobre o `export` real da máquina devolve o plano e recusa uma pasta ("não é um arquivo comum"); `engine_verify_release skill-engine` baixou, conferiu e devolveu `ok` com `versao 0.4.1`; `engine-kit list` normal. Nenhum daemon foi parado ou reiniciado.
