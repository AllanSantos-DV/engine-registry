# Backlog

Melhorias encontradas durante outro trabalho e deixadas para depois.

## Técnico

Nenhum item aberto.
## Aguardando decisão do dono

Cada item muda o uso do produto. O candidato (k) traz ganho, esforço (pequeno, médio ou grande, sem prazo), reuso e recomendação.

Nenhum item aguarda o dono.

## Decidido

- **Decidido (owner, 16/12): D.** Esquema de confiança do registry: motores assinados sem chave (atestado Sigstore) e kit publicado só com a aprovação 2FA do dono no npm; atraso de 6 h na autoatualização dos motores. Pendência f33bf1. Plano em fases em `docs/ADR-confianca-keyless-esquema-d.md`; fontes em `docs/research/2026-11-09-confianca-do-registry-sem-custodia-de-chave.md`. Fora deste repositório: trocar a dependência `github:` dos consumidores pelo pacote do npm; ajustes de conta do dono (publicador só-estágio no npmjs.com, releases imutáveis).

Seis funções irmãs: **decididas e construídas** (decisão do dono, 2026-11-18: construir as irmãs), na develop, cada uma com teste escrito antes que falha sem o código. Detalhe, decisões e fontes em `docs/research/2026-11-18-seis-funcoes-irmas.md`. Teto do runtime 36800 → 37500 e do ferramental 62100 → 69800, com entrada datada em `kit/budget.mjs`.

- **Decidida e construída (2026-11-18): histórico local de trocas de versão.** Cada troca grava uma linha JSON em `history.jsonl` (`ENGINE_KIT_HOME` ou `~/.engine-kit`): `ts`, `engine`, `from`, `to`, `via` (`ensure`, `auto-update`, `version`, `rollback`). Falha de escrita avisa em stderr e não derruba a instalação. Leitura: `engine-kit history [motor] [--json]`. Teste: `tests/test-historico.mjs`.
- **Decidida e construída (2026-11-18): `trust.json.bak`.** `updateEntry` copia o conteúdo novo e válido para o `.bak` antes do rename; se a cópia falha nada é trocado e o erro sobe. A mensagem de `trust.json` ilegível manda restaurar do `.bak` e só então oferece apagar. Teste: `tests/test-trust-bak.mjs`.
- **Decidida e construída (2026-11-18): `engine-kit check <manifesto-do-plugin.json> [--json]`.** Confere o bloco `engines` (`>=`, `>`, `<=`, `<`, `=`, `^x.y.z`) contra o instalado, sem rede; faixa não reconhecida é erro explícito; exit 1 se algum não satisfaz (motor `self-managed` é não verificável e conta como não satisfeito). Teste: `tests/test-check.mjs`.
- **Decidida e construída (2026-11-18): `engine-kit url <motor> [--json]`.** Endereço do daemon vivo (url, versão, pid) por `discover` de `kit/client.mjs`, sem tocar o `client.mjs`; nunca imprime o token; motor parado ou sem anúncio é erro com a causa e o comando. Teste: `tests/test-url.mjs`.
- **Decidida e construída (2026-11-18): `engine-kit doctor --report`.** Texto colável para suporte (kit, Node, plataforma, `ENGINE_KIT_NO_AUTO_UPDATE`, `ENGINE_KIT_HOME`, motores, sobras e hooks) sem token, chave privada nem caminho de chave. Teste, com token e chave fictícios plantados: `tests/test-doctor-report.mjs`.
- **Decidida e construída (2026-11-18): `tools/ponte-marketplace.mjs`.** Automatiza o critério de remoção da ponte (CONTRATO-MOTOR §7) pela busca de código do `gh`: lista onde a URL antiga ainda aparece nos repositórios do dono; exit 0 só quando vazio, 1 se falta migrar, 2 se não deu para consultar. Teste, com o `gh` injetado: `tests/test-ponte-marketplace.mjs`. A primeira consulta real achou 7 arquivos em 4 repositórios (`copilot-marketplace`, `copilot-voice`, `neural-link-runtime`, `neural-link`); parte é auto-referência dos repositórios do canal antigo, que o script lista de propósito em vez de esconder.
- **Decidida e construída (2026-12-16): `engine-kit versions <motor|app> [--json]` e `fetch <motor|app> --dry-run [--json]`.** `versions` lista a versão do registry (que expõe só a atual), a instalada e a fixada, com a release de cada uma, sem rede; vira a tool MCP `engine_versions`. O `fetch --dry-run` mostra versão, artefato, tamanho (`install.size`, se o descritor informar) e destino sem baixar nem gravar. Testes: `tests/test-versions.mjs`, `tests/test-fetch-dry-run.mjs`.
- **Decidida e construída (2026-12-16): recusas do `fetch --dry-run` e identidade do atestado.** O plano repete as recusas do `fetchArtifact` (asset que não é nome de arquivo, versão fora de semver, destino dentro do home) pela mesma função, `fetchRefusal` em `kit/provision.mjs`. O `provision` grava o atestado que conferiu (`repositorio`, `workflow`, `ref`, `integradoEm`) em `attestation` na entrada do motor no `trust.json`, e a instalação sem atestado a apaga; `info --json` mostra `attestation` e `info` em texto e `doctor --report` mostram a linha `atestado:` só no motor instalado que a tem. Teto do runtime 52800 → 53000. Testes: `tests/test-fetch-dry-run.mjs`, `tests/test-provision-atestado.mjs`, `tests/test-info.mjs`, `tests/test-doctor-report.mjs`.
- **Decidida e construída (2026-12-17): `ensure <motor> --de-arquivo <tgz> --dry-run` e `import <documento> --de-pasta <espelho>`.** O plano do `ensure` confere o artefato local (sha256, Ed25519, versão) pelo `fetchCommand` numa pasta temporária, com uma cópia do `trust.json` e um cache de conferência próprios, apagados no fim: a instalação, o histórico e o `trust.json` reais não mudam e nenhum daemon é religado; motor atestado segue recusado. O `import --de-pasta` restaura em lote, sem rede, da pasta do `fetch --de-export --com-assinaturas`: o `importCommand` segue dono da política de rebaixamento, pin e `maxVersion`, o asset sai do template com a versão do documento e o descritor é o do manifest embarcado. Código em `kit/de-arquivo.mjs` (ferramental, fora do runtime: 52976/53000, sem mudança). Testes: `tests/test-ensure-de-arquivo-dry-run.mjs`, `tests/test-import-de-pasta.mjs`.
- **Decidida e construída (2026-12-17): `engine-kit log <motor> [--json]` e o diagnóstico da subida do motor.** O `spawnEngine` do `lifecycle` deixa de subir o motor com `stdio: "ignore"`: usa o `launchDetached` (movido de `kit/client.mjs`, que o reexporta, para `kit/lifecycle.mjs`, porque o cliente importa o lifecycle) e grava a saída em `<home do motor>/run/boot.log`, o mesmo arquivo do `ensureHome` e do religar. Quando a subida falha ("não anunciou em Nms") a razão traz o fim do log (`fimDoLog`, movido de `kit/religar.mjs` para o lifecycle) com o token do anúncio e as sequências de 24+ caracteres omitidos, e diz qual arquivo ler; log vazio diz "(vazio)". O verbo `log` (`logCommand` em `kit/inspect.mjs`) só lê: mostra as últimas 40 linhas do `boot.log` (lê no máximo os últimos 64 KiB, porque o daemon vivo segue gravando nele) com a mesma redação, tem `--json` (`{ ok, name, file, exists, lines }`), diz "SEM LOG" com o caminho quando o kit ainda não subiu o motor e recusa motor fora do manifest. Entra no uso e no completion; fica fora do MCP (a tool seria só o mesmo resultado, sem o ganho de um agente que já lê o arquivo). Runtime 52976 → 52943 de 53000 (a cifra de 53 KB da vitrine segue): o que o diagnóstico acrescentou ao fecho de `kit/index.mjs` (+1.0 KB) foi pago movendo para linhas próprias os comentários que o kill-switch contava como código, tirando imports sem uso e juntando linhas curtas de `kit/lifecycle.mjs`, `kit/provision.mjs`, `kit/resolve.mjs`, `kit/signature.mjs`, `kit/sigstore.mjs`, `kit/trust.mjs` e `kit/index.mjs`, sem mudar comportamento. Teto do ferramental 171900 → 172900 (172797 medidos): o verbo e o uso em `kit/inspect.mjs` e `kit/cli.mjs`. Teste: `tests/test-log-da-subida.mjs`.
- **Decidida e construída (2026-12-17): a espera da subida termina quando o filho morre, e o fim do log do `ensureHome` sai sem segredo.** O `lifecycle` sai do laço assim que o `dead` do `launchDetached` aparece (sonda uma última vez antes, porque quem perde a corrida do singleton sai de propósito) e diz "saiu ao subir (código N | sinal S); fim de <boot.log>: ..." em vez de gastar o `bootTimeoutMs`; a frase vem de `saiuAoSubir`, exportada pelo lifecycle e usada também pelo `ensureHome` e pelo religar. O `ensureHome` monta o fim do log com o `fimDoLog` e o token do anúncio, como o religar. Runtime 52943 → 52961 de 53000 (a cifra de 53 KB da vitrine segue), cliente 10177 → 9986 de 10700. Testes: `tests/test-log-da-subida.mjs`, `tests/test-client.mjs`.
- **Decidida e construída (2026-12-17): achados da revisão independente do diff.** O descritor do registry passa pelo `descritorRecusado` (`kit/provision.mjs`) no `resolve`, no `provision`, no `lifecycle` e no `shutdown`: `shutdownPath`, `updatePath` e `healthPath` só valem como caminho do servidor local (`/…` sem `@`, espaço nem `\`), e o token do anúncio não muda de host nem de porta; `extractTo` (fora o motor self-managed) ou `entry` fora do home, ou `extractTo` igual ao home, são recusados antes de qualquer rename, rmTree ou spawn, com `foraDoHome` (que saiu do `religar` e é compartilhada). O `launchDetached` abre o `boot.log` em `a`: o log do daemon vivo não é mais truncado. O `fetchArtifact` grava em `<asset>.<uuid>.part` e o `salvarSidecars` em `<arquivo>.<pid>.part` (o `leftovers` do doctor reconhece o `.part` com sufixo); a extração que falha apaga o artefato e o staging pelo `abort`; o `checkTrust` compara a chave em hex sem distinguir maiúsculas. Testes: `tests/test-descritor-confinado.mjs`, `tests/test-revisao-independente.mjs`. Runtime 52961 → 53984 de 53000: o `kit/budget.mjs` falha em 984 bytes e o teto não foi elevado; ferramental 172694 → 172607 de 172900.
- **Resolvido (2026-11-18): o `provision.lock` não é mais reclamado no meio de um download longo.** O `provision` renova o mtime do lock a cada `lockStaleMs / 3` (`lockStaleMs`, 120 s por padrão, é injetável) e só o lock sem renovação é órfão. A extração do `tar` virou assíncrona (`extractTgz` com `execFile`), então o heartbeat segue durante ela. `tests/test-download-fluxo.mjs`: download de 3 s e extração de 2,5 s (tar falso) com `lockStaleMs` de 600 ms mantêm o lock fresco e o segundo consumidor não baixa nem extrai; lock morto ainda é reclamado; extração que falha dá o erro com o stderr do tar.
- **Resolvido (2026-11-18): `versaoDivergente` (`fetch` e `verify-release`) calcula o hash do marcador em fluxo.** `createReadStream` + `createHash` no lugar de `readFileSync` do `.tgz`; a função ficou assíncrona. `tests/test-download-fluxo.mjs`: `.tgz` de 32 MiB conferido com `readFileSync` espiado, zero chamadas no artefato.
- **Resolvido (2026-11-18): `tests/real-grafo-tipos.mjs` usava `tmpdir` sem importar `./_tmp.mjs`.** O `import "./_tmp.mjs"` já entrou no commit e002409; conferido por `tests/test-temp-limpo.mjs`, que fecha verde.
- **Resolvido (2026-11-19): narração, roteiro, áudios e vídeo da vitrine com dez motores e a casa-de-embeddings.** Falas, 25 mp3 (voz padrão do Vox Engine 0.33.7), vídeo de 123 s (deriva voz x tela máxima 29 ms), legendas, pôster e `.sha256` regerados; tela reenviada ao Smart Design com `sd_validate` `ok: true` em todos os checks (`docs/research/2026-11-18-vitrine-dez-motores.md`). O vídeo novo ainda sobe à release `site-media` por quem publica.
- **Resolvido (2026-11-18): mídia da tela `index` no Smart Design atualizada para a de `site/media/`.** Tela reenviada com `media_dir`, `sd_validate` com `ok: true` em todos os checks e comparação refeita contra a página anterior à migração com a mesma mídia: 0 a 0,0051% de pixels diferentes por viewport, dentro da tolerância (`docs/research/2026-11-18-vitrine-tokens/`).
- **Resolvido (2026-11-18): `engine-kit url` e o `discover` atendem anúncio só com `port`.** `mcp-gateway` e `embed-house` anunciam apenas `port`: o `discover` (`kit/client.mjs`) monta `http://127.0.0.1:<port>`; `url` no anúncio continua valendo, e porta que não é inteiro de 1 a 65535 é erro explícito (`porta inválida`), não "sem anúncio". Teto do cliente 9800 → 10000, com entrada datada em `kit/budget.mjs`. Teste: `tests/test-url.mjs`.
- **Resolvido (2026-11-18): `tools/ponte-marketplace.mjs` não lista mais a auto-referência.** Fica fora o README* da raiz e o que está sob `docs/` do próprio repositório apontado pela URL buscada (`copilot-marketplace` para `<dono>/copilot-marketplace/releases`, `neural-link-runtime` para `<dono>/neural-link-runtime`); o relatório diz quantos ignorou (`ignoredSelf` no `--json`). Código desses repositórios (ex.: `plugins/voice-chat/voice-update.mjs`) segue listado, e os demais repositórios não mudam. Teste: `tests/test-ponte-marketplace.mjs`.

- **Construído (2026-11-18): vida real no `doctor`.** `lifeOf` (`kit/diagnose.mjs`) não dá mais VIVO só porque o pid existe: confere o `healthPath` do registry no daemon (`probeHealth`, a mesma sondagem do `discover`; 200 e 503 são vivo, e o `client.mjs` passou a usá-la), pid vivo com o `/health` mudo é `TRAVADO` com a causa, e anúncio sem porta válida é `PID-VIVO`. Avisos visíveis que nunca mudam o estado nem o exit code: versão anunciada ≠ instalada e heartbeat atrasado (o mcp-gateway, que só escreve o runtime no boot, fica fora). `lifeOf`, `engineView` e `detailLines` ficaram assíncronos. Testes: `tests/test-diagnose.mjs` e `tests/test-doctor-report.mjs`. Teto do ferramental recalibrado em `kit/budget.mjs` (2026-11-18).
- **Construído (2026-11-18): última troca de cada motor no `doctor --report`.** O relatório traz, por motor, de → para, origem e data da última linha do `history.jsonl` (`historyCommand`); motor sem troca diz "nenhuma registrada" e histórico ilegível sai como `indisponível` com a causa. Sem token nem caminho de chave. Teste: `tests/test-doctor-report.mjs`.
- **Construído (2026-11-18): `tools/checar-publicacao.mjs <motor> [--rede] [--json]`.** Executa os itens automatizáveis do CONTRATO-MOTOR §6 (chave local que deriva a `publicKey`, entrada no manifest pelo schema, `pagesUrl`/`pagesPendente`, assinatura declarada; com `--rede`, release conferida pelo `kit/verify-release.mjs`, página no ar e ponte) e lista os manuais pendentes; a lista vem das linhas do §6. Exit 1 se algum automático falha ou não pôde ser checado (`NAO-CHECADO`); sem `--rede` os itens de rede ficam `NAO-RODADO`. O gate do Pages saiu de `tests/test-pages-gate.mjs` para `problemasDeDeclaracao` e `problemasDaPaginaNoAr` (`tools/product-page-order.mjs`), que o teste e a ferramenta compartilham. Teste: `tests/test-checar-publicacao.mjs`.

- Decidido (Jarvis, 18/11): `TRAVADO`/`PID-VIVO` do doctor não mudam o exit code, como ÓRFÃO — mantido.
- Decidido (Jarvis, 18/11): `check` com motor self-managed conta NAO-VERIFICAVEL (exit 1) — mantido.
- **Construído (2026-11-18, decidido pelo dono, pendência f13bcf): `engine-kit ensure --de <manifesto-do-plugin.json> [--registry-url <url>] [--json]`.** Lê o bloco `engines` pelo `checkCommand` (faixas de `satisfiesRange`, sem parser novo) e instala ou atualiza, pelo `ensureCommand`, cada motor `AUSENTE` ou `FORA-DA-FAIXA`; quem já satisfaz fica `reusado`, sem download. `self-managed` nunca é instalado: `pulado` com o motivo, conta `NAO-VERIFICAVEL`. `FAIXA-INVALIDA` é erro, exit 1, antes de instalar qualquer motor. Depois do `ensure` o check reconfere: última versão que não satisfaz a faixa (`=`, `^`) reprova como `FORA-DA-FAIXA` e pede `--version`. Exit 0 só com todos satisfeitos. Teste escrito antes, que falha sem o código: `tests/test-ensure-de.mjs`. Teto do ferramental 72000 → 73400, com entrada datada em `kit/budget.mjs` e a duplicação enxugada antes (`pinFor`, `embarcado`, `derrubarAntes`, `publish-args.mjs`).

- **Decidido (Jarvis, 16/11): lente de saída do engine-kit 0.2.15 segue as recomendações.** (1) `engine-kit probe <motor>` vai para o
  próximo ciclo, junto de `path` e do MCP só de leitura, quando a casa e o grafo tiverem release. (4) Os esquemas de contrato não entram
  no pacote: a fonte do contrato é o projeto de cada motor. (3) Registro de hashes fora da pasta instalada fica rejeitado. (2) O gate de
  contrato vivo da casa entra no passo da primeira release assinada dela; o pedido do esquema do `/embed` vai do Jarvis ao projeto da
  casa. Fonte: `docs/research/2026-11-16-lembrete-de-backup-das-chaves.md`, seção Lente de saída.
- **Decidido (Jarvis, 16/11): construir só o lembrete de backup das chaves no 0.2.15; `path` e o MCP só de leitura no próximo ciclo; os outros seis não são construídos e só reabrem se alguém pedir.** Lente de feature irmã do engine-kit 0.2.15, nove candidatos. Todos mudam o uso,
  menos o lembrete de backup (só o publicador). Candidatos: lembrete de backup das chaves antes de publicar (pequeno), `engine-kit path`
  sem rede (pequeno), servidor MCP só de leitura (pequeno a médio), `export`/`import` (pequeno a médio), varredura com selo datado na
  vitrine (pequeno a médio), hook de início de sessão com `doctor --local --json` (pequeno), registro do mcp-gateway nos clientes (médio,
  depende do token fora do cofre), reparo no logon (pequeno, é o monitor da lente 0.2.4) e `engine-kit install <app>` (médio, mesma
  política do `run`). Recomendação: construir o lembrete de backup já; `path` e o MCP só de leitura no próximo ciclo; os outros seis
  ficam para quando alguém pedir. Fonte: `docs/research/2026-11-16-lente-feature-irma-engine-kit-0.2.15.md`.
  **`export`/`import` construídos (25/11), de forma aditiva:** `engine-kit export [arquivo]` (nome, versão instalada e pin por motor, mais a versão do kit; nunca chave, assinatura, caminho, usuário nem máquina) e `engine-kit import <arquivo> [--dry-run]` (valida o formato inteiro antes de instalar, depois `ensure --version` da versão registrada, que confere sha256, Ed25519 e a chave do manifest embarcado, e `pin` se havia pin; um motor recusado não impede os outros). Teste: `tests/test-export-import.mjs`. Teto do ferramental recalibrado em `kit/budget.mjs` (2026-11-25).
- **Decidido (Jarvis, 12/11): `uninstall()` do neural-link segue a recomendação; trabalho do projeto neural-link.** **`uninstall()` no neural-link (projeto neural-link, `src/install.js`).** O `engine-kit ensure neural-link --unregister` já existe e
  chama o `uninstall()` do motor instalado, mas o neural-link só exporta `install()`: hoje o comando falha alto dizendo isso. O motor passa a exportar
  `uninstall({})`, que remove os `_dispatcher-<Evento>.json` e devolve `{ removed: [...] }`. Nada a mudar neste repositório.
- **Decidido (Jarvis, 12/11): (h) `DEFAULT_PIN` fica como está, a trava é proposital.** **(h) Neural-link novo fica preso em `DEFAULT_PIN`.** `ensureNeuralLink()` pede a versão mínima `DEFAULT_PIN` da mesma major; uma major nova do
  motor exige subir a constante e publicar o kit. O adaptador só aceita o contrato que conhece, e a major nova é decisão do dono do neural-link;
  `tests/test-neural-link-alignment.mjs` trava a constante contra o manifest.
- **Resolvido (Jarvis, 13/11): um botão de copiar por comando na vitrine e o `pre` do passo 2 sem cartão dentro de cartão.** O bloco antigo de `site/assets/site.js` saiu; o bloco `.copiar` passou a cobrir também o `pre` do passo "Instale pelo kit", com a mensagem "não consegui copiar" e alvo de 44 px (`site/assets/styles.css`); o `.passo pre` perdeu borda e fundo próprios. Teste que falha sem a correção: `tests/test-site-copiar.mjs` (exatamente um botão por `.cmd` e um no `pre`).
- **Decisão do dono: (3) retentativa com backoff em falha transitória de rede.** Muda o uso: o `ensure` deixa de abortar na primeira queda. Esforço pequeno, reusa o padrão de `renameRetry`; custa bytes do runtime, que está a ~40 B do teto (36700). Recomendação: só quando alguém pedir. **Construído (24/11, opt-in e desligado por padrão):** `ENGINE_KIT_RETRY` e `--retry <0-5>`; sem a opção a primeira falha continua abortando.
- **Decisão do dono: (4) espelho de registry e proxy.** Muda o uso: instalação por trás de proxy ou de espelho próprio; a assinatura é conferida em qualquer origem. Esforço médio. Recomendação: só quando alguém pedir. **Decidido (Jarvis, 13/11):** não construir agora, conforme a recomendação do próprio item; reabrir só se alguém pedir.
- **Decisão do dono: (5) callback de progresso de download (`onProgress`).** Muda o uso de quem embute a lib. Esforço pequeno; custa bytes do runtime (teto 36700). Recomendação: só quando alguém pedir. **Decidido (Jarvis, 13/11):** não construir agora, conforme a recomendação do próprio item; reabrir só se alguém pedir.
- **Decisão do dono: (7) adaptadores prontos para embed-house e vxk.** Não muda o uso do kit; mexe nos repositórios desses motores. Esforço pequeno. Recomendação: só quando alguém pedir. **Decidido (Jarvis, 13/11):** não construir agora, conforme a recomendação do próprio item; reabrir só se alguém pedir.
- **Decisão do dono: (8) canais estável e beta (`--channel`).** Muda o uso, o schema do manifest e a publicação. Esforço grande. Recomendação: não construir agora. **Decidido (Jarvis, 13/11):** não construir agora, conforme a recomendação do próprio item; reabrir só se alguém pedir.
- **Decisão do dono: (1) `engine-kit run <motor-cli>`.** Muda o uso: o usuário deixa de digitar o caminho do entrypoint, mas o kit passa a executar código do motor. Esforço pequeno, reusa `ensureCommand` e `entryPath`. Recomendação: depois de decidir a política de executar código do motor. Fonte: `docs/research/2026-11-12-lente-feature-irma-engine-kit-0.2.14.md`. **Decidido (Jarvis, 13/11):** não construir agora, conforme a recomendação do próprio item; reabrir só se alguém pedir.
- **Decisão do dono: (4) `engine-kit stop --all`.** Muda o uso; derrubar o client-harness pode deixar hooks sem resposta. Esforço pequeno, reusa `stopCommand`. Recomendação: só se pedirem. **Decidido (Jarvis, 13/11):** não construir agora, conforme a recomendação do próprio item; reabrir só se alguém pedir.
- **Decisão do dono: (5) `doctor --project`.** Muda o uso só se algum host ler o bloco `engines`. Esforço médio. Recomendação: só se pedirem. **Decidido (Jarvis, 13/11):** não construir agora, conforme a recomendação do próprio item; reabrir só se alguém pedir.
- **Decisão do dono: rollback na CLI (`ensure` e `doctor --fix`).** Hoje só o `ensureEngine` da lib volta para a versão anterior quando a nova não sobe. A CLI não sabe o que é "subir": exigiria executar o motor (`healthCheck`) a cada `ensure`, o mesmo limite do `run`; passar só `keepPrevious` deixaria a pasta anterior sem quem a use. Esforço médio. Recomendação: decidir junto com o `run`. **Decidido (Jarvis, 13/11):** não construir agora; reabrir só se alguém pedir.
- **Decisão do dono: `doctor --json` com as versões em campos estruturados.** Hoje a versão instalada e a do registry vêm só no texto do `detail`. Esforço pequeno, reusa `engineView`. **Decidido (Jarvis, 13/11):** não construir agora; reabrir só se alguém pedir.
- **Decisão do dono: `engine-kit info <motor>`.** Um verbo que junta descritor, versão instalada, pin, plataformas e release de um motor. Esforço pequeno, reusa `diagnoseEngines` e `listCommand`. **Construído (24/11):** `engine-kit info <motor>` (só lê, sem rede); o `list` não mudou.
- **Decisão do dono: `list` mostra o pin e os apps.** Hoje `list` só traz os motores e o instalado. Esforço pequeno, reusa `pinOf` e `manifest.apps`. **Decidido (Jarvis, 13/11):** não construir agora; reabrir só se alguém pedir. **Construído (25/11), de forma aditiva:** `list --apps` (os apps de `manifest.apps` com a plataforma e o pin de cada um, em campo novo do `--json`) e `info <app>`; as colunas padrão do `list` não mudaram, então o pin dos motores segue só no `info`, no `doctor` e no `trust`.

- **Decidido (dono, 13/11): rotação de chave assinada pela chave anterior, rollback automático, diagnóstico como API, verificação da instalação, `list` e link da release nos cards; construídos na develop, cada um com teste que falha sem o código.**
  (a) Rotação: `update-manifest --rotate-from <chave privada antiga>` grava `install.rotation = { from, signature }`; a máquina aceita a chave nova só se a gravada (ou a fixada em `trustedKeys`) for a `from` e a assinatura conferir; qualquer outra troca segue ABORT (`tests/test-rotacao-de-chave.mjs`). Contexto: `docs/research/2026-11-09-pin-por-motor-acoplamento-e-custodia-de-chaves.md`.
  (b) Rollback automático: `ensureEngine` guarda a pasta anterior do swap, volta para ela se a versão nova não sobe e devolve `engine.rolledBack = { version, reason }` (`tests/test-rollback-automatico.mjs`); repete a cada `ensure` enquanto o registry oferecer a versão que falha. Cobre só o `ensureEngine` da lib: o `ensureCommand` (CLI `engine-kit ensure`) e o `doctor --fix` não têm `healthCheck`, então não voltam sozinhos (ver a entrada "rollback na CLI" em Aguardando decisão do dono).
  (c) Diagnóstico como API: `diagnoseEngines` e `engineView` em `engine-kit/kit/diagnose.mjs`, sem lançar e iguais ao `doctor --json` (`tests/test-diagnose-api.mjs`).
  (d) Verificação da instalação: o `provision` grava `.engine-kit-files.json` (sha256 por arquivo); `doctor --verify` marca ADULTERADO e `--fix` reinstala a mesma versão; o registro mora na pasta instalada, então não pega quem refaz pasta e registro juntos (`tests/test-verificacao-da-instalacao.mjs`).
  (e) `engine-kit list [--json]` e `ensure` que recusa cedo fora de `platforms` (`tests/test-list-e-plataforma.mjs`).
  (f) Cards da vitrine apontam para a release exata do motor, alinhados pelo `tools/publish-manifest.mjs` (`tests/test-site.mjs`, `tests/test-publish-manifest.mjs`).
  (g) Candidatos técnicos da lente, construídos (Jarvis, 13/11), cada um com teste que falha sem o código: `doctor --fix` limpa o cache de conferência `verify/` pela idade (mais velho que `LOCK_STALE_MS`; um `fetch` em curso fica intacto) (`tests/test-doctor-verify-cache.mjs`); o motor sem build para a plataforma é recusado cedo na lib (`available:false`) e aparece como SEM-BUILD no doctor, sem pendência (`tests/test-sem-build.mjs`); cada comando da vitrine tem botão de copiar, e sem `navigator.clipboard` ele mostra "não consegui copiar" (`tests/test-site-copiar.mjs`).
  Tetos recalibrados com entrada datada em `kit/budget.mjs`: runtime 33800 → 36700 (vitrine "< 37 KB"), ferramental 54600 → 59500. Sem bump de versão: fica para o dono.

- **Resolvido (Jarvis, 12/11): sete itens construídos na develop, cada um com teste que falha sem o código** (`tests/test-backlog-tecnico.mjs`). (1) (g2) `--json` em `ensure`, `fetch`, `pin` e `stop`: um objeto JSON na forma das linhas do `doctor --json` (`name`, `ok`, `state`, `detail`, `warns`, `pin`, mais os campos do verbo), também na falha, sem log de progresso em stdout; recusado com `--register`/`--unregister`; `unpin` não o aceita. (2) (o) `ensureEngine` desliga o daemon pelo `shutdownPath` do descritor antes do swap; `onBeforeReplace` troca o gancho e `false` desliga. (3) (p) `ensureEngine` aceita `allowDowngrade`: com `version`, instala a exata. (4) `ensure <motor> --version <x>` instala a versão exata, como o `pin`. (5) a lib exporta `pin` junto de `unpin`. (6) `verify-release` confere a versão dentro do `.tgz` contra a anunciada. (7) o manifest declara o `shutdownPath` do mcp-gateway (`/admin/shutdown`, token `shutdownToken` no cabeçalho `x-shutdown-token`): o gateway já o implementa desde a 0.17.7, nada muda no projeto mcp-gateway, e o prazo padrão do `shutdown` subiu de 5 s para 90 s porque o gateway drena até cerca de 60 s.
- **Decidido (Jarvis, 12/11): seis itens construídos na develop, cada um com teste que falha sem o código** (`tests/test-backlog-decidido.mjs`).
  (f) `stopEngine` pede o desligamento sem `relaunch=1` (`shutdown` aceita `semRelaunch`), então o client-harness fica parado depois do `stop`;
  a atualização segue com o `shutdownPath` declarado. (i) o `doctor` avisa chave do registry ≠ chave embarcada quando não há `trust.json`
  (registry público). (j) a lib exporta `unpin` (`setPin` passou para `kit/trust.mjs`) e `unregisterNeuralLink`. (m) `ensureEngine`, com o
  registry fora e sem cache, devolve o motor que já responde ao handshake, descrito pelo manifest embarcado, com a versão lida do disco
  e `engine.registryReason`. (n) `readTokenAsync` lê o token do gateway sem bloquear e com limite de 5 s; `ensureGateway` e
  `onBeforeReplace` o usam e `readToken` síncrono segue exportado. (r) em registry próprio sem `trustedKeys`, `engine.trust` vale `"tofu"` e
  `engine.trustHint` ensina a fixar a chave. O `fetch` confere a versão do artefato numa pasta estável
  (`LOCALAPPDATA/engine-kit/verify/<motor>-<versão>`, hash só como chave de reuso) em vez de pasta aleatória no tmpdir.
  Tetos: runtime 32000 → 33600 (vitrine "< 34 KB"), ferramental 51600 → 51900, adaptador 6200 → 7500, com entrada datada em `kit/budget.mjs`.
- **Decidido (Jarvis, 12/11): (q) `publish.yml` fica sem a suíte, não construído.** O check de release do orquestrador roda os testes antes
  da tag, e a suíte inteira não cabe no runner hospedado.

- **Resolvido (Jarvis, 2026-11-12): defeitos com resposta óbvia, cada um com teste que falha sem a correção** (`tests/test-defeitos.mjs`).
  (a) `doctor --fix` conta o motor em ERRO como falha (exit 1) e não imprime "conciliado"; (b) `fetch` confere a versão dentro do artefato
  `.tgz` e remove o arquivo de release antiga assinada; (c) `ensureEngine` respeita `ENGINE_KIT_NO_AUTO_UPDATE` e devolve
  `engine.updateAvailable`; (d) `fetch`, `pin` e `stop` avisam registry fora do ar (`staleCache`); (e) `ensureNeuralLink` devolve
  `registerError` quando o `install()` falha; (g) o CLI recusa flag que o verbo não aceita, argumento solto e `--json` com `--fix`; (l) o
  README diz que o CLI, mesmo com `--registry-url`, usa a chave do pacote, e que só a lib em registry próprio segue em TOFU. Teto do runtime
  31000 → 32000, do ferramental 49200 → 51600 e do adaptador 6100 → 6200, com entrada datada em `kit/budget.mjs`.
  Da segunda lente, também com teste: o `doctor --fix` fixa a chave do pacote (`firstContactKeys`); o `ensure` com atualização desligada
  e o `pin` sem versão avisam cache vencido (`staleCache`) e o `ensure` devolve o ponteiro; o gateway repassa `updateAvailable`;
  recusa de app diz que é app e aponta o `fetch`; o USAGE lista `--registry-url`, `--local` e `--version` onde valem. O `doctor --fix`
  com chave embarcada fica sem teste e2e: o `provision` baixa do GitHub antes de checar a chave, então só há prova com rede.
- **Resolvido (Jarvis, 2026-11-12): CI hospedado só com checagem estática.** `test.yml` e `pages.yml` roteiam `runs-on` pela variável de repositório
  `CI_RUNNER` (vazia ou `hosted`: `ubuntu-latest`; `local`: runner persistente); as checagens com rede (`test:pages-live`, `test:versions-live`) rodam só na checagem local antes do push.
  Teste: `tests/test-workflows-hospedados.mjs`; contingência em `docs/billing-fallback.md`. O repositório ainda não tem runner local
  registrado: isso é do self-forge.
- **Resolvido (Jarvis, 2026-11-12): achados técnicos da segunda lente.** Adaptador do mcp-gateway não sinaliza pid cuja porta não responde como o gateway; `shutdown` sem pid só age com runtime fresco; o lock do `provision` confere a major e espera até `LOCK_STALE_MS`; `checkTrust` aborta se outro processo gravou outra chave e sinaliza `saved:false`; `updateEntry` repete o `rename`; docs de `version` corrigidos. Testes em `tests/test-tecnico.mjs`.
- **Resolvido (Jarvis, 2026-11-12): nove achados técnicos da lente construídos, cada um com teste que falha sem a correção.** (1) o cache do
  descritor é por `registryUrl` (`kit/resolve.mjs`; registry próprio não envenena o público); (2) `findAlive` trata `healthCheck` que lança
  como motor não saudável; (3) `mkdir` do home em `provision` devolve `{ok:false}`; (4) `trust.json` passa a ser gravado por `updateEntry`
  (lock de arquivo, tmp + rename; lock órfão reclamado por idade) nos três caminhos que gravavam; (5) `shutdown` sem pid confirma a saída pela
  porta; (6) a mensagem do `stopEngine` para motor `kind=cli` diz que não há processo; (7) `LOCK_STALE_MS` exportado e usado pelo doctor, e a
  recusa de destino dentro do home vive no `fetchArtifact` (a lib também); (8) docs de `index.mjs` e `consumers/neural-link.mjs` descrevem a versão como alvo do descritor (instalada da mesma major e igual ou maior é reusada; só o pin é exato); (9) testes novos em `tests/test-tecnico.mjs` e `tests/test-stop.mjs`. Teto do runtime 28100 → 31000 com entrada datada em
  `kit/budget.mjs`. Os testes de `doctor --fix` com ERRO, `fetch` com versão divergente do artefato, `ensureNeuralLink` com `install()` falho e
  `NO_AUTO_UPDATE` na lib não foram escritos: cada um fixaria um comportamento que os candidatos (a), (b), (c) e (e) do dono ainda vão decidir.
- **Resolvido (Jarvis, 2026-11-12): nove candidatos do 0.2.13 e da lente construídos.** (1) `engine-kit ensure neural-link --unregister`
  (`kit/register.mjs`, falha alto enquanto o motor não expõe `uninstall()`); (2) o `doctor` mostra o estado dos hooks do neural-link
  (`_dispatcher-*.json` no config global); (3) `doctor --json` traz `stoppable`; (4) `--register` lista os eventos gravados;
  (5) o `stop` avisa que está esperando um motor ocupado; (6) `stopEngine(name)` na lib, com o teto do runtime recalibrado
  (27000 → 28100, entrada datada em `kit/budget.mjs`); (7) a chave do pacote é default também em `provision` e `fetchArtifact`
  (`verifyAuthenticity`); (8) no registry público, a lib recusa motor que não está no manifest embarcado quando o consumidor não passa
  `trustedKeys`, e falha alto se esse manifest estiver ilegível (registry próprio e manifest entregue na mão seguem em TOFU); (9)
  `fetch --dest` dentro do home do motor é recusado, porque o `doctor --fix` apagaria o artefato como sobra. Itens 7 e 8 mudam o
  comportamento de quem chamava a lib direto: entram na nota da próxima versão. Testes: `tests/test-neural-link-register.mjs`,
  `tests/test-doctor-cli.mjs`, `tests/test-stop.mjs`, `tests/test-ensure-engine-first-contact.mjs`, `tests/test-fetch.mjs`.

- **Resolvido (Jarvis, 2026-11-12): backlog técnico zerado.** (1) `ensureEngine` da lib fixa a chave do manifest embarcado quando o
  consumidor não passa `trustedKeys` (só no registry público; `registryUrl` próprio segue em TOFU): `firstContactKeys` agora mora em
  `kit/trust.mjs`; teste `tests/test-ensure-engine-first-contact.mjs`. (2) `doctor --fix` remove `stage-<versão>`, o artefato
  (`.tgz`/`.part`) e `<bin>.old-<pid>`, nunca com `provision.lock` fresco, e o diagnóstico avisa quando existem; teste
  `tests/test-doctor-leftovers.mjs`. (3) `registerNeuralLink` mora em `kit/register.mjs`; a CLI não importa mais de `consumers/`.

- **Decidido (dono, pendência 929130, 2026-11-12): três verbos do ciclo de vida.** N3 construído: `engine-kit ensure neural-link --register`
  roda o `install()` do motor, e o padrão segue sem registrar (só dica). R2 construído: `engine-kit stop <motor>` desliga pelo
  `shutdownPath` declarado; remover motor fica para depois, porque o manifest não declara quais pastas do home são estado do usuário.
  S1 não construído: o kit não sobe daemon, quem sobe é o consumidor (o kit não adivinha a saúde do motor). Testes:
  `tests/test-stop.mjs`, `tests/test-neural-link-register.mjs`.

- **Resolvido (Jarvis, 2026-11-12): achados técnicos da lente de feature irmã.** (1) `ensureGateway` devolve `tokenReason`
  quando `token` é null; (2) `npx engine-kit doctor [--fix] [--engine <motor>]` existe e lista os fixados; (3) o adaptador
  repassa `trustedKeys` (a chave embarcada, só no registry público) e `refresh`, e devolve `version` e `staleCache`;
  (4) cada card de motor traz o comando (`ensure` ou `fetch`) e a vitrine ensina `pin`, `--version` e
  `ENGINE_KIT_NO_AUTO_UPDATE`; (5) o `ensure` de motor self-managed aponta a release do instalador e o `fetch`.
  Testes: `tests/test-gateway-adapter-fields.mjs`, `tests/test-doctor-cli.mjs`, `tests/test-ensure-self-managed.mjs`,
  `tests/test-site.mjs`. Detalhe em `docs/research/2026-11-12-backlog-zerado-doctor-pelo-bin-e-campos-do-adaptador.md`.

- **Decidido (Jarvis, 2026-11-12): CLI mostrar o pacote de instruções do agente: não construído, ganho baixo.** O adaptador do
  gateway já devolve `instructions`; na CLI o texto não muda a decisão de quem instala.

- **Decidido (Jarvis, 2026-11-12): atualizar o mcp-gateway vivo pela CLI é do projeto mcp-gateway.** O gateway só derruba por
  `POST /admin/drain` com bearer e corpo; o `shutdown` do kit usa só o declarado no manifest. Repassado ao projeto dono.

- **Resolvido (Jarvis, 2026-11-09): `trust.json` ilegível falha fechado.** `readTrust` lança quando o arquivo existe e não
  se lê; `ensure`, `pin`, `unpin`, `ensureEngine` e o doctor recusam explicando e não regravam o arquivo
  (`tests/test-pin.mjs`, `tests/test-trust.mjs`).

- **Decidido (dono, 2026-11-09): distribuição só online; pin por motor aprovado.** O bundle offline foi descartado e
  saiu do design. O pin por motor foi construído na develop (`docs/ADR-registry-repositorio-e-pin-por-motor.md`). O
  manifest assinado espera a custódia da chave do registry
  (`docs/research/2026-11-09-pin-por-motor-acoplamento-e-custodia-de-chaves.md`).

- **Decidido (Jarvis, 2026-11-09): tratado fora deste backlog.** Os candidatos de feature da lente do engine-kit
  0.2.4 (pin por motor, monitor agendado de integridade, manifest assinado) vão ao dono como decisão, e
  os ponteiros `cli.json` fora da instalação (skill-engine, client-harness) vão aos projetos donos dos motores. Detalhe e
  evidência em `docs/research/2026-11-09-candidatos-ao-dono-e-ponteiros-cli-json.md`.

- **Decidido (Jarvis, 27/10): canal npm aprovado pelo dono, implementado e publicado.** `npx engine-kit ensure <motor>`
  instala sem clonar o repositório, verificando sha256, assinatura Ed25519 e versão do artefato, com a chave do primeiro
  contato embarcada no pacote. Publicado no npm (https://www.npmjs.com/package/engine-kit) por publicação confiável
  (GitHub Actions com OIDC, `.github/workflows/publish.yml`) com proveniência. O kit e os motores se atualizam por
  padrão; `ENGINE_KIT_NO_AUTO_UPDATE=1` desliga. Candidatos da lente de feature irmã, fora de escopo:
  `docs/research/2026-10-27-lente-feature-irma-ensure.md`.

- **Decidido (Jarvis, 28/10): `ensure vxk` atualiza com o daemon vivo.** O vxk 0.19.0 passou a ter um daemon único por
  máquina; o manifest agora declara o `runtime` dele (`run/daemon.json`, `POST /shutdown` com `x-shutdown-token`) e o
  `engine-kit ensure vxk` o desliga antes de trocar a instalação, em vez de falhar com "arquivos em uso" no Windows
  (`tests/test-ensure-daemon.mjs`). A vitrine e o README passaram a dizer que o vxk entrega HTML, vídeo MP4 e PDF.

- **Decidido (dono, via Jarvis, 2026-11-12): construídos na develop.** `engine-kit fetch <motor|app>` (baixa e confere sem
  instalar), `ensureGateway` devolvendo `instructions`, o passo "Instale pelo kit" da vitrine ensinando
  `npx engine-kit ensure <motor>` e os cartões dos apps lidos de `manifest.apps`. Detalhe em
  `docs/research/2026-11-12-fetch-instrucoes-e-cards-de-apps.md`.

- **Construído (Jarvis, 2026-11-22): lente de 0.2.18, segunda rodada.** `engine-kit path <motor>`, `check --rede`, `trust --restaurar`, a recusa do
  `rollback` depois da volta automática, a pasta estável do `tools/contrato-vivo.mjs` e a exclusão de `kit/.token-guard` do pacote
  (`tests/test-verbos-irmaos.mjs`, `tests/test-pacote-limpo.mjs`, `tests/test-contrato-vivo.mjs`). Relatório completo da lente:
  `docs/research/2026-11-22-lente-feature-irma-engine-kit-0.2.18.md`.

- **Construído (2026-12-16): `maxVersion` volta com a volta automática.** O `recordSwap` com `via: "rollback"` regrava a maior vista como a versão para a qual o motor voltou
  (`noteVersion(..., volta)` em `kit/trust.mjs`), então uma correção de número menor que a versão que não subiu volta a ser aceita
  (`tests/test-maxversion-volta.mjs`). Cabe no teto do runtime sem recalibrar (38980 de 39000).

- **Construído (2026-11-22): quarentena da versão que não subiu**, nos commits `167376d` (o `ensureEngine` pula a versão que o histórico marca como volta) e `c02dab4`
  (a quarentena visível no doctor, no `info` e no plano do `ensure`), com `tests/test-ensure-quarentena.mjs` e `tests/test-quarentena-leitura.mjs`.

- **Construído (Jarvis, 2026-11-24): lente de 0.2.18, terceira rodada.** API documentada dos verbos de leitura (`engine-kit/kit/inspect.mjs`), `verify-release --all --json`, `engine-kit mcp` (MCP stdio só de leitura) e o pré-voo opt-in `publish-base.ps1 -Checar` (`kit/pre-voo.mjs`), todas aditivas, com testes e README. A quarentena da versão que não subiu segue aberta acima (substitutiva). Nota: `docs/research/2026-11-24-lente-do-0.2.18-terceira-rodada.md`.
- **Construído (2026-11-25): `fetch <motor>... --com-assinaturas`.** Grava ao lado do `.tgz` conferido o `<artefato>.sha256` e o `<artefato>.sig` da release, os que o kit conferiu (sha256 do sidecar = hash do artefato gravado; Ed25519 com a chave do manifest embarcado; `.part` e rename; falha apaga o que gravou), com vários motores numa chamada. A pasta resultante é a que `ensure <motor> --de-arquivo` aceita. Feito só no ferramental (`kit/fetch.mjs`, `kit/cli.mjs`): o fecho de runtime não mudou (38990/39000, a cifra de 39 KB da vitrine segue). Teste: `tests/test-fetch-com-assinaturas.mjs`. Teto do ferramental recalibrado em `kit/budget.mjs` (2026-11-25).

- **Aberto (2026-12-01): publish do agent-launcher não leva a linha do README.** As entradas `c01e443` (1.3.22) e `4e2f12a` (1.3.23) mudaram só o
  `manifest.json`, e a linha do README ficou em 1.3.21 até `af6e567`. A mensagem delas ("agent-launcher 1.3.23") não é a de `tools/publish-manifest.mjs`
  ("… no manifest, no README e na vitrine"), que alinha o README de aplicativo desde `c024068`: o publish do agent-launcher passa por outro caminho,
  no repositório dele. O `tests/test-readme-versions.mjs` pegou a deriva; falta o publish do próprio agent-launcher chamar `publish-manifest`.
