# A pasta de instalação (`bin`) e o estado dos motores (2026-12-26)

Pergunta: algum dos motores do manifest grava estado ou dados dentro da pasta que o kit substitui inteira a cada troca (`<home>/<extractTo>`, padrão `bin`)? O contrato diz que não (`CONTRATO-MOTOR.md`, seção 2); esta nota mede se a máquina real confere.

## Como foi medido

Script de LEITURA `C:\Users\allan\Desktop\Projetos\er-bin-estado.mjs` (fora do repo): lê só nomes de arquivo e pasta, datas, o `.engine-kit-files.json` de cada pasta de instalação e, onde existe, o `MANIFEST.sha256` do próprio artefato. Não abre o conteúdo de nenhum outro arquivo e não escreve nada. O manifest lido é o embarcado (`manifest.json`), no `win32-x64`.

- Com registro do kit (`.engine-kit-files.json`): extras = arquivos presentes no `bin` que não estão no registro; pastas novas no topo = pasta de topo só com extras.
- Sem registro (instalação anterior à gravação dele): não há comparação possível. Indícios apenas: arquivo com extensão de estado (`.db`, `.sqlite`, `.log`, `.jsonl`, `.lock`, `.pid`, `.wal`, `.shm`) ou pasta de topo de estado (`data`, `cache`, `logs`, `run`, `tmp`, `state`, `models`, `sessions`), fora de `node_modules`, e, no artefato que traz `MANIFEST.sha256`, os arquivos presentes que ele não lista.

## Resultado

| motor | pasta lida | registro do kit | arquivos extras | pastas novas no topo | estado do motor fora do `bin` (topo do home) |
|---|---|---|---|---|---|
| embed-house | `~/.embed-house/bin` (2500 arquivos) | não | 0 indício (nenhum nome de estado) | nenhuma (topo: só código e `node_modules`) | `models`, `run`, `proof-run`, `proof2-run`, `vcheck` |
| vox-engine | não lido | self-managed: o kit não instala | n/a | n/a | n/a |
| mcp-gateway | `~/.mcp-gateway/bin` (10 arquivos) | não | 0 indício | nenhuma | `config.json`, `*.jsonl`, `daemon.log`, `chaves-de-cliente.json`, `maintenance` e outros no home |
| neural-link | `~/.copilot/neural-link/runtimes/neural-link` (38) | não | 0 indício | nenhuma | `logs`, `debug`, `weights`, `.config-cache.json` |
| vxk | `~/.vxk/bin` (207) | não | 0 indício | nenhuma | `run`, `jobs`, `cli.json`, `doctor.json`, `temas`, `skill-backups` |
| cerne | não lido | self-managed: o kit não instala | n/a | n/a | n/a |
| skill-engine | `~/.skill-engine/runtimes/skill-engine` (47) | não | 0 indício | nenhuma | `config.json`, `state.json`, `hooks`, `locks`, `quarantine`, `scans`, `audit.log` |
| client-harness | `~/.client-harness/runtimes/client-harness` (73) | não | 0 indício | nenhuma | `run`, `config.json`, `events.jsonl`, `daemon.log`, `token`, `patterns` |
| casa-de-embeddings | `~/.casa-de-embeddings/bin` (576) | sim, 576 entradas | **0** (576 presentes = 576 no registro) | **nenhuma** | `run`, `logs`, `versions`, `config.json`, `gpu-health.json` |
| motor-de-grafo | `~/.motor-de-grafo/bin` (434) | não; o artefato traz `MANIFEST.sha256` com 433 entradas | **0** (os 433 listados mais o próprio `MANIFEST.sha256`) | **nenhuma** | `data`, `logs`, `run`, `tmp`, `natives`, `tools` |
| motor-de-grafo-linux-x64 | não lido | sem build para `win32-x64` (mesmo home do motor-de-grafo) | n/a | n/a | n/a |

## Conclusão

Nenhum motor grava estado ou dados dentro do `bin`. A evidência é firme em `casa-de-embeddings` (registro do kit) e em `motor-de-grafo` (manifest do artefato): zero arquivo extra. Nos outros cinco motores instalados só há indício, porque a instalação anterior ao registro não deixa o `.engine-kit-files.json` para comparar: nenhum arquivo ou pasta de topo com nome de estado, e o topo do `bin` é só código; todo o estado conhecido deles (`run`, `config`, logs, bancos, modelos) está no home, fora do `bin`.

Quando esses motores forem reinstalados pelo kit (troca de versão ou `doctor --fix`), o registro passa a existir e a medição deixa de ser indício; basta rodar o script de novo. Nenhum achado a abrir no projeto de outro motor.

Fontes (caminhos lidos, somente leitura, em 2026-12-26): `C:\Users\allan\Desktop\Projetos\engine-registry\manifest.json`; `.engine-kit-files.json` e a listagem de arquivos de `C:\Users\allan\.casa-de-embeddings\bin`; listagem e `MANIFEST.sha256` de `C:\Users\allan\.motor-de-grafo\bin`; listagem das pastas de instalação `C:\Users\allan\.embed-house\bin`, `C:\Users\allan\.mcp-gateway\bin`, `C:\Users\allan\.copilot\neural-link\runtimes\neural-link`, `C:\Users\allan\.vxk\bin`, `C:\Users\allan\.skill-engine\runtimes\skill-engine`, `C:\Users\allan\.client-harness\runtimes\client-harness`; nomes de topo de cada home.
