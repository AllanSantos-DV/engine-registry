# ADR: confiança do registry pelo esquema D (assinatura sem chave e aprovação do kit)

Decidido pelo dono em 16/12 (pendência f33bf1): esquema D de `docs/research/2026-11-09-confianca-do-registry-sem-custodia-de-chave.md`, seção 5.

## Contexto

As nove chaves Ed25519 dos motores moram no PC do dono, e o token do GitHub dispensa a chave pelos três caminhos da seção 1 da pesquisa (commit na `main` com tag, autoatualização do kit, consumidores que instalam o kit direto do GitHub). Perder a máquina perde as chaves. O esquema D tira a custódia de chave do dono e põe a raiz de confiança num serviço que o GitHub não alcança.

## Decisão

1. **Motores assinados sem chave.** Um workflow hospedado da `main` atesta o digest de cada asset (atestado de procedência do GitHub, Sigstore público: certificado curto da Fulcio, entrada no Rekor). O kit confere cadeia, entrada no log e a identidade fixada no pacote.
2. **A política de identidades viaja dentro do kit.** Mudá-la exige um kit novo, e o kit só sai com aprovação 2FA do dono no npm.
3. **Kit em estágio.** O `publish.yml` publica com `npm stage publish`; a release só vai ao ar quando o dono aprova no npmjs.com.
4. **Atraso da autoatualização dos motores.** A autoatualização só instala release de motor com atestado no Rekor há pelo menos 6 horas (`ENGINE_KIT_UPDATE_DELAY_HORAS`, `0` desliga). `ensure --version` explícito não espera. Releases de motor não vão a estágio (decisão (c): sem um clique por release de motor).
5. **Convivência.** Motor com política de atestado exige o atestado; motor sem ela continua pela chave Ed25519 como hoje, até migrar. Falha de atestado é recusa (fail-closed), sem fallback para a chave.

## Fases (cada uma fecha com teste escrito antes e no máximo duas rodadas de revisão)

| Fase | Entrega | Prova |
|---|---|---|
| F1 | Verificador de bundle Sigstore só com `node:crypto` (`kit/sigstore.mjs`): cadeia da Fulcio até a raiz embutida, validade do certificado na hora do log, SET do Rekor, assinatura DSSE, identidade (emissor OIDC, repositório, workflow, ref) e digest do sujeito | Bundle real de procedência do npm (`engine-kit@0.2.22`) como fixture, mais mutações que devem falhar |
| F2 | Política `attestation` no manifest e conferência no `provision` (fail-closed) | Teste de instalação com bundle válido e com cada mutação recusada |
| F3 | Atraso da autoatualização pelo horário do Rekor | Teste com relógio injetado |
| F4 | Workflow `atestar-motores.yml` (Linux hospedado), busca do bundle pela API de atestados e `verify-release` conferindo o atestado | Teste com a API injetada; `verify-release` real contra a release atestada |
| F5 | `publish.yml` em estágio, ligado pela variável de repositório `NPM_STAGE` | Teste estático do workflow |
| F6 | README: fluxo de verificação para o usuário e como operar a aprovação | `test-readme-receitas` |

## Fora deste repositório (encaminhado ao orquestrador)

- `mcp-gateway` e `visual` dependem de `github:<conta>/engine-registry`; `security-check` e `vscode` dependem da tag `engine-kit-v0.1.1`. Trocar pelo pacote do npm fecha o caminho 3.
- Cadastrar o publicador confiável como só-estágio e ligar releases imutáveis são ajustes de conta do dono (npmjs.com e GitHub).

## Reuso

`kit/signature.mjs` (SHA-256 e Ed25519), `firstContactKeys` e `checkTrust` do `provision`, `verify-release`, `kit/budget.mjs`, fixtures e registro falso de `tests/_registro-falso.mjs`, `publish.yml`.

## Riscos

| Risco | Tratamento |
|---|---|
| Raiz de confiança do Sigstore gira | Raiz embutida com data; teste falha quando vence; atualização com novo kit |
| Teto do runtime (38976 de 39000) | Teto sobe com justificativa medida; verificador sem dependências |
| Janela do token roubado depende de alguém ver o alerta | Dita no README; atraso de 6 h e log público |
