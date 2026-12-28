// tests/_cadeia.mjs — o corredor do `npm test`: roda os passos em série e para no primeiro que falha, sempre com nome e motivo.
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** NTSTATUS com que o Windows encerra um processo; o que não está aqui sai só em hexadecimal. */
const DO_WINDOWS = {
  0xc0000142: "o Windows não iniciou o processo (STATUS_DLL_INIT_FAILED)",
  0xc000013a: "interrompido por Ctrl+C ou fechamento do console",
  0xc000012d: "limite de memória confirmada atingido",
  0xc0000017: "memória insuficiente",
  0xc0000005: "violação de acesso",
  0xc00000fd: "estouro de pilha",
};

/** O motivo legível de um passo que não saiu com zero, a partir do retorno do `spawnSync`. */
export function motivoDaSaida({ status, signal, error }) {
  if (error?.code === "ETIMEDOUT") return "passou do prazo e foi encerrado";
  if (error) return `não rodou (${error.code ?? error.message})`;
  if (signal) return `encerrado pelo sinal ${signal}`;
  if (status >= 0x80000000) {
    const hex = `0x${status.toString(16).toUpperCase()}`.replace("0X", "0x");
    return `saiu com ${hex}: ${DO_WINDOWS[status] ?? "erro do Windows"}`;
  }
  return `saiu com código ${status}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const prazo = Number(process.env.ENGINE_KIT_PRAZO_DO_TESTE_MS) || 15 * 60_000;
  const passos = process.argv.slice(2);
  for (const [i, passo] of passos.entries()) {
    console.log(`\n>> ${i + 1}/${passos.length} ${passo}`);
    const r = spawnSync(process.execPath, [passo], { stdio: "inherit", windowsHide: true, timeout: prazo, env: { ...process.env, ENGINE_KIT_NO_NOTIFY: "1" } });
    if (r.status !== 0 || r.error) {
      console.log(`\n FALHA ${passo}: ${motivoDaSaida(r)}`);
      process.exit(1);
    }
  }
}
