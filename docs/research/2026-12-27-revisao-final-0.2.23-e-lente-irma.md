# Revisão final da 0.2.23 e lente de funcionalidades irmãs (2026-12-27)

Três leituras independentes (haiku, sem o pedido) sobre `main..develop`. Fontes externas citadas pelos revisores: Fulcio `docs/oid-info.md` (extensão Build Trigger `1.3.6.1.4.1.57264.1.20`), documentação do GitHub sobre `pull_request_target`, pnpm `minimumReleaseAge`, Renovate `minimumReleaseAge`, `gh attestation verify`, CycloneDX 1.6, mise (acessadas em 2026-12-27).

## Achados corrigidos

- `kit/index.mjs`: a volta que também não sobe devolvia só a razão da versão anterior e perdia `rolledBack`. Agora devolve a versão que falhou. Teste: `tests/test-rollback-automatico.mjs`.
- `kit/resolve.mjs`: resposta 2xx que não é manifest (`null`, `{}`, `engines` que não é lista) lançava TypeError ou ficava 6 h no cache. Agora a resposta é recusada antes do cache e o `resolve` devolve `{ok:false}`. Teste: `tests/test-resolve-manifest-invalido.mjs`.

## Achados sem mudança no código, com a razão

- Token do `shutdown` com `/health` sem resposta em 2 s: de propósito, o motor travado precisa ser derrubável; a docstring diz isso.
- `updatePath` reusa qualquer versão instalada: comportamento anterior à 0.2.23.
- `.old-<pid>` de pid morto é sobra: política documentada; a volta que falha guarda como `.guardada`, que o sweep não casa.
- `refresh` com a rede caída usa o cache de até 6 h com `offline:true`: é o contrato do TTL; `staleCache` só marca o cache vencido.
- Instalação com `package.json` ilegível some de `--instalados`: o `doctor` a marca ILEGÍVEL e `doctor --fix` ou `ensure <motor>` reparam.
- `fetcherDeArquivo` roteia por sufixo `.sha256`/`.sig`: nenhum motor do manifest usa outro template; falha fechada.
- Fetch de app em memória: ver `2026-12-27-app-release-em-memoria-e-cli-nao-religavel.md`.

## Revisão do diff final (`b397fbd..714225a`)

Corrigidos:

- `kit/resolve.mjs`: `{"engines":[null]}` passava pela conferência, ia para o cache e fazia o `resolve` lançar; um texto no lugar do motor também passava (achado da releitura do diff da correção); `{}` com cache bom descartava o cache e dizia que o motor não existe; um cache já inválido no disco era lido como manifest. Cache e rede passam agora pela mesma conferência. Teste: `tests/test-resolve-manifest-invalido.mjs`.
- `kit/sigstore.mjs`: o comentário de `conferirUsos` dizia que `keyUsage`/`extKeyUsage` ausente passa; o código recusa.

Sem mudança, com a razão:

- O lock da conferência do `--de-arquivo` é retomado por idade mesmo com o dono vivo: é a mesma política do `provision.lock` e é o que protege contra pid reaproveitado. A conferência é dry-run e não instala nem grava `trust.json`.
- `engine-kit/cache/<versão>` fica vazia depois do dry-run: nenhum arquivo sobra, e a versão seguinte do kit a apaga.

## Pré-condições para ligar o atestado Sigstore em produção (código inativo hoje)

1. A política de identidade (`kit/sigstore.mjs`, `identidadeDe`) precisa exigir a extensão Build Trigger (`.20`) numa lista de gatilhos aceitos e o runner (`.11`); sem isso um workflow `pull_request_target` que faz checkout do PR produz certificado aceito.
2. `checkTrust` (`kit/trust.mjs`) não valida o formato da `publicKey` do registry e o caminho do atestado grava essa chave sem assinatura Ed25519 conferida; validar o formato e não gravar sem prova. `tests/test-provision-atestado.mjs` codifica a gravação atual e muda junto.
3. `verifyDigest` (`kit/signature.mjs`) lança com `signature` que não é buffer; mover o `Buffer.from` para dentro do `try`.
4. `dropStaleLock` (`kit/trust.mjs`) faz stat e unlink em duas etapas; lock com token (pid e nonce) conferido antes do unlink.

## Funcionalidades irmãs (lente haiku, só código e docs)

Todas aditivas; nenhuma foi construída nesta entrega.

1. Carência da autoatualização pela data do release no GitHub (`ENGINE_KIT_UPDATE_DELAY_HORAS`, padrão 0). Score 7. Parcial: a ADR de confiança prevê o atraso de 6 h (F3) só para motor atestado. Toca o runtime e exige teto novo.
2. Atestado Sigstore offline no `--de-arquivo`. Score 5. Latente: nenhum motor tem atestado.
3. Proveniência npm do próprio kit no `doctor`. Score 4. O README manda rodar `npm audit signatures`.
4. Inventário CycloneDX dos motores instalados (ferramental). Score 3.
5. Faixa de versão no `ensure`. Score 2; contraria decisão escrita no README.
6. Lock por projeto com sha256. Score 2; TOFU e Ed25519 já fecham a troca de artefato.

## Revisão independente de `origin/main..1869340` (haiku, esforço alto, sem o pedido)

Nenhum achado crítico. Disposição dos nove:

1. Token do gateway enviado antes de conferir a porta (`consumers/mcp-gateway.mjs`, `onBeforeReplace`): corrigido, `tests/test-gateway-drain.mjs`.
2. `shutdown` envia o token quando a sonda não responde: recusado. O motor travado tem de poder ser derrubado; o docstring passa a dizer a exceção junto da regra.
3. Volta para uma anterior de versão ilegível apagava o teto anti-rollback: corrigido em `kit/trust.mjs`, `tests/test-maxversion-volta.mjs`.
4. Resposta inválida do registry com cache fresco sem sinal: recusado, é o contrato do TTL (`offline:true`; `staleCache` só marca cache vencido).
5. `resolve` com `manifest` do chamador podia lançar: corrigido, `tests/test-resolve-manifest-invalido.mjs`.
6. Motor com `updatePath` avisava "ENGINE_KIT_NO_AUTO_UPDATE ligado" com a variável desligada: corrigido, `tests/test-updater-proprio.mjs`.
7. `verify-release` não confere o atestado Sigstore: recusado para esta versão. É a fase F4 do ADR de confiança, não construída, e nenhum motor do manifest declara atestado.
8. Verbos "sem rede" consultam o npm pela autoatualização: o README passa a dizer o que "sem rede" cobre.
9. Pré-voo chamado por um atalho de pasta saía 0 sem conferir: corrigido em `kit/pre-voo.mjs`, `tests/test-pre-voo.mjs`.

## Revisão independente de 1869340..cd11f80 (haiku, sem o pedido)

| # | Achado | Disposição |
|---|---|---|
| 1 | Gateway vivo em `starting` deixava de ser drenado | Corrigido: antes da troca vale a identidade, em qualquer estado. `test-gateway-drain` falhava antes. |
| 2 | Token lido depois da conferência da porta, com janela entre as duas | Corrigido: o token é lido antes; entre a conferência e o POST não há espera. Sem teste determinístico da janela. |
| 3 | `runtime.json` sem `port` conferia a porta configurada e sinalizava o pid | Corrigido: sem porta nada é enviado nem sinalizado. `test-gateway-drain` falhava antes. |
| 4 | `shutdown` envia o token a quem responde 200/503 no `/health`, ou não responde em 2 s | Aceito: exige pid do anúncio reaproveitado e outro processo na porta; o contrato do motor não tem identidade no `/health`, e o daemon travado precisa poder ser derrubado. |
| 5 | Pré-voo sai mudo se `import.meta.url` e `argv[1]` divergirem por outro motivo | Recusado: nenhum caso alcançável; drive em minúscula responde igual, atalho de pasta tem teste. |
| 6 | Manifest do chamador sem teste com o nome certo e campos tortos | Não lança (conferido); caso acrescentado a `test-resolve-manifest-invalido`. |
| 7 | Volta com versão anterior ilegível restaura a identidade de atestado anterior | Recusado: o `bin` restaurado é o anterior, então a identidade anterior é a que vale. |
| 8 | `engine-kit update` com o daemon parado | Recusado: a resposta já diz para rodar `engine-kit ensure`. |

## Revisão independente de cd11f80..d4a0b32 (haiku, sem o pedido)

| # | Achado | Disposição |
|---|---|---|
| 1 | A conferência antes do SIGTERM ainda exigia `ok`/`degraded`: gateway em `starting` que recusa o drain não era sinalizado | Corrigido: nas duas conferências vale a identidade. `test-gateway-drain` falhava antes. |
| 2 | `port` que não é número inteiro poderia montar outro destino para o token | Recusado: o `fetch` rejeita URL com credenciais, então o host não muda (conferido no Node 24); o resto só alcança porta local e exige gravar o `runtime.json`, onde já se lê o que o dono lê. |
| 3 | O pid do `runtime.json` não é amarrado ao processo que responde na porta (anterior a este trecho) | Aceito: exige anúncio velho com pid reaproveitado e outro gateway na mesma porta; o `/health` sem token não diz o pid. |
| 4 | O caso dos campos tortos não conferia a razão da recusa | Corrigido: o nome e a conferência dizem que a recusa é pelo `home`. |
