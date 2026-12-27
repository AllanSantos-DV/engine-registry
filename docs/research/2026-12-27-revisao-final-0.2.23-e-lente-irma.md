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
