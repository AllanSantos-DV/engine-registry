# Teto do ferramental de 178000 para 180000 (2026-12-18)

Duas decisões do dono, medidas com `node kit/budget.mjs`: o ferramental foi de 177979 a 179137 bytes de código (+1.16 KB). O runtime teve uma terceira mudança, descrita na seção Runtime, paga compactando: o teto segue em 54000.

Depois dela o ferramental ficou em 179992 de 180000 (as duas recusas da seção Origem local, mais a âncora no `leftovers`), sem novo teto.

| Mudança | Arquivos | Bytes |
|---|---|---|
| A varredura de sobras do `doctor --fix` só apaga os nomes exatos que o kit grava (`stage-<semver>`, `<asset>.<uuid>.part`, `<bin>.old-<pid>`) e recusa o home que o registry declara diferente do manifest embarcado | `kit/diagnose.mjs`, `kit/doctor.mjs` | +981 |
| `ensure --de-arquivo` e `import --de-pasta` com caminho inexistente falham alto, também no reuso e no `--dry-run` | `kit/ensure.mjs`, `kit/de-arquivo.mjs`, `kit/cli.mjs`, `kit/export-import.mjs` | +177 |

Os bytes são a lógica das recusas e as mensagens que o usuário lê. É ferramental de autor: o caminho do consumidor (`import "engine-kit"`) não mudou.

No runtime, `kit/provision.mjs` ganhou 33 bytes (53939 para 53972): apaga o artefato `<home>/<asset>` nos dois caminhos de falha (swap e erro final). Antes, a varredura do `doctor --fix` limpava esse arquivo; com os nomes exatos, o kit precisa não deixá-lo.

## Runtime (2026-12-19)

Medido com `node kit/budget.mjs`: a âncora custou +761 bytes de código (53972 para 54733) e foi paga compactando o fecho de `kit/index.mjs`: 54733 para 53851 (-882), folga de 149 sob o teto, que ficou em 54000.

| Mudança | Arquivos | Bytes |
|---|---|---|
| `desvioDoEmbarcado` e a recusa no `descritorRecusado`: `home` e `extractTo` (padrão `bin`) de motor do manifest embarcado têm de ser os embarcados | `kit/provision.mjs` | +842 |
| `expandHome` passou de `kit/resolve.mjs` para `kit/provision.mjs` (o `resolve` a reexporta), para o `provision` não importar do `resolve` e fechar um ciclo | `kit/resolve.mjs` | -81 |
| Compactação sem mudar comportamento: tirado o espaço de dentro das chaves (`{ a, b }` para `{a, b}`, `{ return x; }` para `{return x;}`) e entre `)` e `{` | `kit/index.mjs`, `keystore.mjs`, `lifecycle.mjs`, `provision.mjs`, `resolve.mjs`, `signature.mjs`, `sigstore-raiz.mjs`, `sigstore.mjs`, `trust.mjs` | -882 |

Por arquivo, antes e depois: `index` 4691/4595, `keystore` 409/402, `lifecycle` 6617/6481, `provision` 19679/19368, `resolve` 3147/3085, `signature` 3202/3159, `sigstore-raiz` 1924/1920, `sigstore` 8655/8563, `trust` 6409/6278. O espaço removido está só entre tokens; a sequência de tokens e a AST de cada arquivo são idênticas às de antes, então o comportamento é o mesmo.

Por que o runtime: o descritor vem do registry (`--registry-url` de terceiro ou registry comprometido) e podia declarar outro `home` (por exemplo `~/Projetos`) e outro `extractTo` (por exemplo `app`); o swap do `provision` move a pasta do usuário para `<bin>.old-<pid>` e a apaga. A recusa precisa valer em `resolve`, `provision`, `lifecycle` e `shutdown`, todos no fecho de `kit/index.mjs`, antes de qualquer rename. O motor fora do manifest embarcado segue só com o confinamento de antes; o embarcado com descritor igual segue instalando.

Com o teto em 54000, a conta de `ceil(teto / 1000)` do `tests/test-cifra-do-cliente.mjs` segue em 54: a vitrine, o `docs/PAGES.md`, o roteiro, a spec e a legenda do vídeo dizem 54 KB e continuam verdadeiros (o vídeo é narrado e não foi refeito).

## Origem local (2026-12-19)

Ferramental, 179137 para 179992 (+855): `--de-arquivo` exige arquivo e `--de-pasta` exige pasta (`kit/ensure.mjs`); a origem que é o próprio `<home>/<asset>` do motor é recusada, também no `--dry-run` e no `import --de-pasta` (o `provision` grava o artefato ali e o apaga ao fim, com sucesso ou falha); a varredura de sobras nunca lista a pasta de instalação nem a da entrada (`kit/diagnose.mjs`). Compactado no mesmo arquivo para caber sob o teto de 180000.
