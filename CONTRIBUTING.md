# Contribuindo

- Trabalhe na `develop`, numa branch própria por mudança. A `main` recebe só fast-forward da `develop`; tag só na `main`.
- Uma mudança por commit. Organização e correção nunca no mesmo commit.
- `npm test` precisa terminar em `== TUDO VERDE ==` antes de mesclar. A suíte é silenciosa: sem áudio, sem janela, sem tocar o daemon vivo.
- Versão de produto no `manifest.json` muda junto com a linha dele no `README.md`, no mesmo commit; o manifest só aponta release assinada já publicada.
- Código do kit: toda chamada de `child_process` leva `windowsHide: true`; verificação de hash e de assinatura falha fechada; o orçamento do consumidor (`node kit/budget.mjs`) não cresce sem tirar outra coisa.
- Comentários mínimos, só onde o motivo não é óbvio; documentação em docstring.
- Estado atual do projeto: `docs/STATE.md`. Marcos: `docs/MILESTONES.md`.
