# Estado do engine-registry

Descrição do estado atual. Decisões datadas e motivos ficam em `docs/research/` e nos ADRs.

## O que é

Prateleira de motores (e de aplicativos) distribuídos: cada um tem release própria, chave de assinatura própria e versão
própria. O `manifest.json` da `main` aponta a release assinada de cada produto; o `engine-kit` (este pacote) lê o manifest,
baixa, confere SHA-256 e assinatura Ed25519 e instala.

## Estrutura

| Pasta ou arquivo | Papel |
|---|---|
| `manifest.json`, `schema.json` | Catálogo de motores (`engines`) e aplicativos (`apps`) e o schema que o valida |
| `kit/` | Código do `engine-kit`: CLI (`kit/cli.mjs`), biblioteca, assinatura, publicação (`publish-base.ps1`, `update-manifest.mjs`) |
| `consumers/` | Adaptadores por consumidor (gateway, neural-link) |
| `tools/` | Ferramentas de quem mantém o registry: `publish-manifest.mjs`, `checar-publicacao.mjs`, `pages-branch.mjs`, backup de chaves |
| `tests/` | Suíte do registry; `npm test` encadeia os arquivos |
| `site/` | Vitrine publicada no GitHub Pages |
| `docs/` | `CONTRATO-MOTOR.md` na raiz, `BACKLOG.md`, `PAGES.md`, ADRs, `research/` e `regras/` |

## Pontos de entrada

- `npx engine-kit <verbo>`: `ensure`, `doctor`, `pin`, `fetch`, `list` e demais (ver `README.md`).
- `kit/publish-base.ps1`: publica um motor ou aplicativo assinado e leva manifest e README à `main`.
- `node kit/verify-release.mjs <motor>`: baixa a release como um consumidor e confere hash, versão e assinatura.

## Como rodar e testar

- `npm test`: orçamento do kit, silêncio da suíte e cada `tests/test-*.mjs`; termina em `== TUDO VERDE ==` ou `== N FALHA(S) ==`.
- Um arquivo: `node tests/test-<nome>.mjs`.
- Testes não tocam o daemon vivo, não abrem janela e usam HOME isolado.

## Fluxo de publicação

1. O motor builda o artefato; `publish-base.ps1` assina, publica a release no registry e no espelho do repositório do motor.
2. `tools/publish-manifest.mjs` atualiza `manifest.json` e a linha do produto no `README.md` num único commit na `main` e mescla a `main` na `develop`.
3. O trabalho do registry acontece na `develop`; tag só na `main`, depois do fast-forward.

## Problemas conhecidos

- O runner do `npm test` não soma totais de verificações.
- Ver `docs/BACKLOG.md` para o que aguarda decisão do dono.
