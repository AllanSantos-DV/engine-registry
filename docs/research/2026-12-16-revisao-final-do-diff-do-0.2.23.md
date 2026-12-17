# Revisão independente do diff final do 0.2.23 (16/12/2026)

Subagente haiku, esforço alto, sem contexto, leu `main..develop` no tip `ef70e50`. Disposição de cada achado:

| # | Achado | Disposição |
|---|---|---|
| 4 | O plano do `fetch --dry-run` divergia do `fetch` real em autenticidade (atestado omitido, chave fixada sem `publicKey`, chave do registry diferente da embarcada) e, nos apps, em versão e `signatureRequired` | Corrigido. `verifyAuthenticity` ganhou a opção `plano` (só as recusas sem rede e sem gravar a chave; `checkTrust` não grava com ela) e o plano a chama; o app recusa versão fora de semver e `signatureRequired` sem `publicKey` antes do plano e do download. Testes de paridade com o fetch real. A criação da pasta (`mkdirRefusal`) fica de fora de propósito: só se sabe criando. |
| 5 | `--dry-run` reescreve o cache do descritor, contra "sem baixar nem gravar nada" | Corrigido na redação (README, uso do CLI, JSDoc): sem baixar o artefato nem criar a pasta; o cache do descritor é atualizado. |
| 7 | `startsWith("..")` tratava a pasta `..x` dentro do home como fora dele | Corrigido com teste (`/^\.\.([\\/]|$)/`). |
| 6 | TOFU e rotação gravam o `trust.json` antes da prova do artefato | Mantido: é o modelo documentado (a chave é gravada no primeiro contato; a recusa do artefato não a desfaz). Com o registry público a chave já tem de ser a embarcada. |
| 1 | `ensure --de-arquivo` e `fetch --com-assinaturas` não cobrem motor atestado | Mantido, fail-closed e inativo em produção (nenhum motor do manifest declara `install.attestation`). É pré-requisito da F4. |
| 2 | Com `--registry-url` a política de atestado não vale, só a chave Ed25519 embarcada | Mantido: espelho é outro domínio de confiança, escolhido pelo consumidor, e a chave embarcada segue fixada. Pré-requisito da F4. |
| 3 | `verify-release` não confere o atestado | Mantido, inativo em produção. Pré-requisito da F4. |
