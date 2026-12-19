# Teto do ferramental de 178000 para 180000 (2026-12-18)

Duas decisões do dono, medidas com `node kit/budget.mjs`: o ferramental foi de 177979 a 179137 bytes de código (+1.16 KB). O runtime não ganhou teto: 54000 seguem, em 53972.

| Mudança | Arquivos | Bytes |
|---|---|---|
| A varredura de sobras do `doctor --fix` só apaga os nomes exatos que o kit grava (`stage-<semver>`, `<asset>.<uuid>.part`, `<bin>.old-<pid>`) e recusa o home que o registry declara diferente do manifest embarcado | `kit/diagnose.mjs`, `kit/doctor.mjs` | +981 |
| `ensure --de-arquivo` e `import --de-pasta` com caminho inexistente falham alto, também no reuso e no `--dry-run` | `kit/ensure.mjs`, `kit/de-arquivo.mjs`, `kit/cli.mjs`, `kit/export-import.mjs` | +177 |

Os bytes são a lógica das recusas e as mensagens que o usuário lê. É ferramental de autor: o caminho do consumidor (`import "engine-kit"`) não mudou.

No runtime, `kit/provision.mjs` ganhou 33 bytes (53939 para 53972): apaga o artefato `<home>/<asset>` nos dois caminhos de falha (swap e erro final). Antes, a varredura do `doctor --fix` limpava esse arquivo; com os nomes exatos, o kit precisa não deixá-lo.
