# Git dos testes sem o gitconfig global

`tests/_tmp.mjs` aponta `GIT_CONFIG_GLOBAL` para um arquivo da rodada, que não existe. O git trata a variável como
substituta de `~/.gitconfig` ([git-config, seção ENVIRONMENT](https://git-scm.com/docs/git-config#ENVIRONMENT)), então
`core.hooksPath` e demais ajustes pessoais não valem nos repositórios descartáveis dos testes. O gitconfig de sistema
continua lido.

## Medição (Windows, máquina compartilhada, uma suíte por vez)

| Caso | Antes | Depois |
|---|---|---|
| `test-pages-branch` sozinho | não terminou: `exit 124` aos 610 s | `exit 0` em 364 s, 55 OK |

Na suíte completa em `8c4fea1`, o mesmo teste estourou o prazo de 900 s do passo.

## Sem causa provada

`test-publish-manifest` falhou uma vez em três rodadas com o isolamento: `git push` para um repositório local respondeu
`fatal: Could not read from remote repository`. As outras duas rodadas com o isolamento e uma sem ele saíram com
`exit 0`.
