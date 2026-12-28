# As seis funções aditivas da 0.2.23 (2026-12-27)

A demanda, o ganho e as fontes de cada candidata estão em `2026-12-27-revisao-final-0.2.23-e-lente-irma.md`. Aqui ficam as decisões de construção.

## Busca de rede visível (`kit/busca.mjs`)

- Cada evento (início, progresso, conclusão, falha) é uma linha no stderr e em `~/.engine-kit/busca.log`, com o próximo passo, e um toast.
- O toast sai pelo `ToastNotificationManager` do WinRT com o AppUserModelID do Windows PowerShell, registrado em todo Windows: o kit não instala
  atalho nem app. Conclusão e falha usam `scenario="reminder"`, que mantém o aviso na tela e exige um botão.
  Fontes (acesso em 2026-12-27):
  [createToastNotifier](https://learn.microsoft.com/en-us/uwp/api/windows.ui.notifications.toastnotificationmanager.createtoastnotifier?view=winrt-28000),
  [elemento toast](https://learn.microsoft.com/en-us/uwp/schemas/tiles/toastschema/element-toast),
  [conteúdo de app notifications](https://learn.microsoft.com/en-us/windows/apps/develop/notifications/app-notifications/app-notifications-content).
- Prazo por tentativa, três tentativas, e dado imutável já em disco não volta à rede. Falha é `degradado` quando o motor instalado segue rodando e
  `critico` quando nada cobre a falta.
- `doctor --local` e as tools MCP prometem "sem rede": a carência, ali, só lê a cópia em disco.

## `lock`: a assinatura cobre o hash, não a versão

A primeira versão gravava o sha256 do sidecar `.sha256` depois de conferir o `.sig`. Um par `.sha256`/`.sig` de outra release do mesmo publicador
passava (`tests/test-lock.mjs`, caso "release antiga assinada no endereço da nova"). Agora o sha256 vem do que o `ensure` conferiu ao instalar
(`~/.engine-kit/artefatos/`, gravado fora do runtime do consumidor); sem registro, o `lock` baixa o artefato pelo `fetch`, que confere sha256,
assinatura e a versão pelos bytes.

## Atestado offline

A política continua a do manifest embarcado; o que muda é de onde vem o bundle. Offline não se enxerga um atestado apagado no GitHub depois do
`fetch`.

## Limites que ficam

- `check --lock` confere versão e arquivos instalados; o artefato não é guardado depois da extração, então o sha256 dele não é reconferido.
- Os hashes do lock dependem da plataforma quando o artefato difere entre elas.
- A carência vale para `ensure` e `doctor`; `ensureEngine` (a lib) e motor com updater próprio não esperam.

## Revisão independente sobre 5f04060 e o destino de cada achado

| Achado | Destino |
|---|---|
| nome de asset de app gravado sem validação | corrigido: `verifyAppRelease` usa `fetchRefusal` antes de baixar (tests/test-apps.mjs) |
| `check --lock` ia à rede pelo self-update | corrigido: roda antes do `selfUpdate` (tests/test-lock.mjs) |
| `lock` travava instalação sem registro como verdade | corrigido: confere contra o artefato assinado e só então grava o registro (tests/test-lock.mjs) |
| `cmpVer` ordenava pré-release acima da final | corrigido (tests/test-maxversion-volta.mjs) |
| texto do servidor com quebra de linha no log | corrigido (tests/test-busca-visivel.mjs) |
| `check --lock` ignora arquivo criado depois | é o contrato de `verifyInstall` (motores gravam cache na pasta); o texto do README e da ajuda passou a dizer |
| carência vale para `ensure --de` e `--faixa` | decisão mantida; README e ajuda passaram a dizer |
| token enviado quando o `/health` não responde | decisão registrada no docstring de `shutdown`: é o motor travado que precisa ser derrubado |
| resposta inválida presa no cache da proveniência | não procede: `buscarVisivel` só grava resposta que passou em `validar` |
| asset de app inteiro em memória | já registrado em 2026-12-27-app-release-em-memoria-e-cli-nao-religavel.md |
| troca de `process.env` em `planoDeArquivo` | latente: o único chamador em laço é sequencial |
