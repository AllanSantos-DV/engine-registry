# mcp-gateway 0.17.20 publicado no registry (2026-12-15)

## Processo (o mesmo da 0.17.19)

1. Clone limpo do repo do gateway no commit `0d21eba` (tag `mcp-gateway-v0.17.20`), `npm ci`, `npm run build:prod`, `node pack-release.mjs . out`. Árvore limpa (`git status --porcelain` vazio), então o carimbo de build não sai sujo; o `.tgz` do working tree não foi usado.
2. `kit/publish-base.ps1 -Engine mcp-gateway -Version 0.17.20 -Asset <tgz> -SourceRepo AllanSantos-DV/mcp-gateway -Checar`: assina (Ed25519 hash-then-sign, chave do motor), pré-voo, cria a release, espelha no repo do código, leva manifest/README/vitrine à main com prova antes do push e mescla na develop.
3. Prova independente: `gh release download` e `sha256sum` do asset = `8088e37f…ba64` = sidecar = build; `kit/verify-release.mjs mcp-gateway` (manifest da develop atualizado): sha256 OK, versão no .tgz v0.17.20 OK, assinatura ed25519-sha256-raw OK, adulterado recusado.

## Pesquisas aplicadas

- `2026-12-14-verify-release-download-por-inatividade-e-retomada.md`: o download de 2,7 MB cabe no prazo; nenhuma retomada foi necessária.
- `2026-10-23-manifest-gateway-0.14.0-e-tar.md`: manifest só guarda a versão; o sha vem do sidecar; o tar usado é o do Windows.
- `2026-11-11-conflito-do-readme-na-mescla-do-publish.md`: main e develop terminaram no mesmo commit `4e35cb7`, sem conflito.
- `2026-11-12-backlog-tecnico-g2-o-p-e-verify-release.md`: a prova negativa (adulterado recusado) segue ativa.
