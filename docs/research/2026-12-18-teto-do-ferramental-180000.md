# Teto do ferramental de 178000 para 180000 (2026-12-18)

Duas decisões do dono, medidas com `node kit/budget.mjs`: o ferramental foi de 177979 a 179137 bytes de código (+1.16 KB). O runtime subiu de 54000 para 54740 por uma terceira decisão, descrita na seção Runtime.

Depois dela o ferramental ficou em 179992 de 180000 (as duas recusas da seção Origem local, mais a âncora no `leftovers`), sem novo teto.

| Mudança | Arquivos | Bytes |
|---|---|---|
| A varredura de sobras do `doctor --fix` só apaga os nomes exatos que o kit grava (`stage-<semver>`, `<asset>.<uuid>.part`, `<bin>.old-<pid>`) e recusa o home que o registry declara diferente do manifest embarcado | `kit/diagnose.mjs`, `kit/doctor.mjs` | +981 |
| `ensure --de-arquivo` e `import --de-pasta` com caminho inexistente falham alto, também no reuso e no `--dry-run` | `kit/ensure.mjs`, `kit/de-arquivo.mjs`, `kit/cli.mjs`, `kit/export-import.mjs` | +177 |

Os bytes são a lógica das recusas e as mensagens que o usuário lê. É ferramental de autor: o caminho do consumidor (`import "engine-kit"`) não mudou.

No runtime, `kit/provision.mjs` ganhou 33 bytes (53939 para 53972): apaga o artefato `<home>/<asset>` nos dois caminhos de falha (swap e erro final). Antes, a varredura do `doctor --fix` limpava esse arquivo; com os nomes exatos, o kit precisa não deixá-lo.

## Runtime (2026-12-19)

Medido com `node kit/budget.mjs`: 53972 para 54733 bytes de código (+761), teto 54000 para 54740 (folga de 7 bytes, a dezena acima do medido).

| Mudança | Arquivos | Bytes |
|---|---|---|
| `desvioDoEmbarcado` e a recusa no `descritorRecusado`: `home` e `extractTo` (padrão `bin`) de motor do manifest embarcado têm de ser os embarcados | `kit/provision.mjs` | +842 |
| `expandHome` passou de `kit/resolve.mjs` para `kit/provision.mjs` (o `resolve` a reexporta), para o `provision` não importar do `resolve` e fechar um ciclo | `kit/resolve.mjs` | -81 |

Por que o runtime: o descritor vem do registry (`--registry-url` de terceiro ou registry comprometido) e podia declarar outro `home` (por exemplo `~/Projetos`) e outro `extractTo` (por exemplo `app`); o swap do `provision` move a pasta do usuário para `<bin>.old-<pid>` e a apaga. A recusa precisa valer em `resolve`, `provision`, `lifecycle` e `shutdown`, todos no fecho de `kit/index.mjs`, antes de qualquer rename. O motor fora do manifest embarcado segue só com o confinamento de antes; o embarcado com descritor igual segue instalando.

A conta de `ceil(teto / 1000)` do `tests/test-cifra-do-cliente.mjs` passa de 54 para 55: a vitrine, o `docs/PAGES.md`, o roteiro, a spec e a legenda do vídeo dizem 54 KB e não foram tocados (o vídeo é narrado). Ficou aberto para o dono.

## Origem local (2026-12-19)

Ferramental, 179137 para 179992 (+855): `--de-arquivo` exige arquivo e `--de-pasta` exige pasta (`kit/ensure.mjs`); a origem que é o próprio `<home>/<asset>` do motor é recusada, também no `--dry-run` e no `import --de-pasta` (o `provision` grava o artefato ali e o apaga ao fim, com sucesso ou falha); a varredura de sobras nunca lista a pasta de instalação nem a da entrada (`kit/diagnose.mjs`). Compactado no mesmo arquivo para caber sob o teto de 180000.
