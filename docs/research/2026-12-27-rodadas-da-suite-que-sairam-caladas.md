# Duas rodadas da suíte que saíram com exit 1 sem verificação reprovada (2026-12-27)

Acessos em 2026-12-27.

## O que os logs mostram

| Rodada | Onde parou | O que o log traz |
|---|---|---|
| 1 | no meio de `test-trust`, depois de "origem registrada como 'pinned'" | nada: nem FALHOU, nem pilha, nem rodapé |
| 2 | `test-quarentena`, ao empacotar o artefato de teste | `execFileSync` do `tar.exe` do Windows com `status: 3221225794` (`0xC0000142`), sem saída |

As duas no mesmo commit; a rodada seguinte, sem mudança de código, passou inteira. `test-trust` passou três vezes sozinho.

## Causa

**Do arnês (provada pela leitura do `package.json`):** a cadeia era `node a.mjs && node b.mjs && …`. Um passo que morre sem imprimir
encerra a cadeia com exit 1 e nenhuma linha diz qual foi nem por quê. Isso está corrigido por `tests/_cadeia.mjs`, que anuncia cada passo
e transforma toda saída diferente de zero em `FALHA <arquivo>: <motivo>`, com o NTSTATUS explicado (`tests/test-cadeia.mjs`).

**Do que derrubou cada processo: não determinada.**

- `0xC0000142` é `STATUS_DLL_INIT_FAILED`: o Windows criou o processo e a inicialização de DLL falhou. A causa documentada em carga de muitos
  processos é o heap de desktop esgotado
  ([Service Fabric, erros de pacote de código](https://learn.microsoft.com/en-us/azure/service-fabric/service-fabric-diagnostics-code-package-errors)):
  20 MB por desktop na estação interativa e 768 KB nas não interativas
  ([SharedSection](https://learn.microsoft.com/en-us/previous-versions/troubleshoot/windows/win32/user-32-kernel-32-not-initialize)).
  Há também relato de comunidade de console herdado já fechado produzindo o mesmo código
  ([career-ops 3809](https://github.com/career-ops-hq/career-ops/issues/3809)).
- Nesta máquina a suíte roda em `WinSta0\Default`, com 20480 KB, e não houve evento de heap nem de recursos no log do Windows. Havia 580
  processos vivos. O heap esgotado não está confirmado.
- Uma morte muda com código 1 é o que o `TerminateProcess` de fora produz. Alguns testes encerram por PID guardado, que o Windows pode
  reaproveitar; nada nos logs liga isso à rodada 1.

## O que passa a acontecer na próxima vez

O log traz `>> n/total <arquivo>` antes de cada passo e a linha `FALHA` com o motivo depois. Com o nome do passo e o código, o heap de
desktop pode ser confirmado ou descartado no momento da falha (contagem de processos e evento `Win32k` 243).
