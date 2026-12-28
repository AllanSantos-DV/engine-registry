// test-shutdown-confirma-o-motor.mjs — o shutdownToken só vai a quem responde como o motor.
//
// O que precisa ser verdade:
//   • o anúncio de um daemon que morreu sem limpar o runtime.json pode apontar um pid reaproveitado (vivo) e uma porta agora ocupada por outro listener local:
//     o `shutdown` confere o `healthPath` antes de enviar o token, e quem não responde 200, 401 nem 503 recebe NADA (nem o POST), com a razão visível;
//   • o motor de verdade (200 no /health) segue sendo derrubado com o token, e o TRAVADO (pid vivo, /health sem resposta no prazo da sonda) também;
//   • o motor que só responde o /health a quem se autentica (401) está no ar: é derrubado com o token e o estado de vida dele é VIVO.
// Hermético: HOME, APPDATA, LOCALAPPDATA, TEMP e ENGINE_KIT_HOME numa pasta temporária; listeners em 127.0.0.1:0; todo processo lançado morre por PID.
//
//   node tests/test-shutdown-confirma-o-motor.mjs
import "./_tmp.mjs";
import "./_casa-isolada.mjs";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RUNTIME, SOBE } from "./_daemon-falso.mjs";
import { esperarAnuncio } from "./_anuncio.mjs";

const { shutdown } = await import("../kit/lifecycle.mjs");
const { lifeOf } = await import("../kit/diagnose.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${String(detail).slice(0, 300)}` : ""}`); };
const RUN = mkdtempSync(join(tmpdir(), "ee-shutdown-"));
const escuta = (handler) => new Promise((ok) => { const s = createServer(handler); s.listen(0, "127.0.0.1", () => ok(s)); });
const motor = (nome) => ({ name: nome, kind: "daemon", homeDir: join(RUN, "homes", nome), runtime: RUNTIME, install: { entry: "bin/m.mjs", extractTo: "bin" } });
const lancados = new Set();
process.on("exit", () => { for (const p of lancados) { try { process.kill(p); } catch { /* já saiu */ } } });

console.log("== o token não vai a um listener que não é o motor ==");
for (const status of [404, 403, 500]) {
  const pedidos = [];
  const alheio = await escuta((q, res) => { pedidos.push({ metodo: q.method, url: q.url, token: q.headers["x-shutdown-token"] }); res.writeHead(status).end(); });
  const e = motor(`alheio-${status}`);
  mkdirSync(join(e.homeDir, "run"), { recursive: true });
  writeFileSync(join(e.homeDir, "run", "daemon.json"), JSON.stringify({ port: alheio.address().port, pid: process.pid, shutdownToken: "TOKEN-FICTICIO" }));
  const r = await shutdown(e, { timeoutMs: 3000 });
  alheio.close();
  check(`/health respondeu HTTP ${status}: ok:false com a razão, sem enviar o token`, r.ok === false && /\/health/.test(r.reason) && new RegExp(`HTTP ${status}`).test(r.reason) && !/TOKEN-FICTICIO/.test(r.reason), JSON.stringify(r));
  check(`/health respondeu HTTP ${status}: o listener só viu o GET do /health, nenhum POST e nenhum token`, pedidos.length === 1 && pedidos[0].metodo === "GET" && pedidos[0].url === "/health" && !pedidos[0].token, JSON.stringify(pedidos));
}

console.log("\n== o motor de verdade e o TRAVADO continuam sendo derrubados ==");
const daemon = async (nome, fonte) => {
  const e = motor(nome);
  mkdirSync(join(e.homeDir, "bin"), { recursive: true });
  writeFileSync(join(e.homeDir, "bin", "package.json"), JSON.stringify({ name: nome, version: "1.0.0" }));
  writeFileSync(join(e.homeDir, "bin", "m.mjs"), fonte);
  const p = spawn(process.execPath, [join(e.homeDir, "bin", "m.mjs")], { cwd: join(e.homeDir, "bin"), windowsHide: true, stdio: "ignore" });
  lancados.add(p.pid);
  await esperarAnuncio(e.homeDir, (a) => a.pid === p.pid);
  return { e, pid: p.pid };
};
{
  const { e, pid } = await daemon("motor", SOBE);
  const r = await shutdown(e, { timeoutMs: 5000 });
  check("o /health responde 200: o token chega, o motor sai e o shutdown devolve stopped:true", r.ok === true && r.stopped === true, JSON.stringify(r));
  check("o processo saiu", (() => { try { process.kill(pid, 0); return false; } catch { return true; } })());
}
{
  const lento = SOBE.replace("if (req.url === '/health') { res.writeHead(200).end('ok'); return; }", "if (req.url === '/health') { setTimeout(() => res.writeHead(200).end('ok'), 6000); return; }");
  const { e } = await daemon("travado", lento);
  const r = await shutdown(e, { timeoutMs: 5000 });
  check("o /health sem resposta no prazo da sonda (TRAVADO): o token é enviado e o motor cai", r.ok === true && r.stopped === true, JSON.stringify(r));
}

{
  const protegido = SOBE.replace("if (req.url === '/health') { res.writeHead(200).end('ok'); return; }", "if (req.url === '/health') { res.writeHead(401).end(); return; }");
  const { e, pid } = await daemon("protegido", protegido);
  const vida = await lifeOf(e);
  check("o /health exige autenticação (401): o estado de vida é VIVO", vida.state === "VIVO", JSON.stringify(vida));
  const r = await shutdown(e, { timeoutMs: 5000 });
  check("o /health exige autenticação (401): o token é enviado e o motor cai", r.ok === true && r.stopped === true, JSON.stringify(r));
  check("o motor protegido saiu", (() => { try { process.kill(pid, 0); return false; } catch { return true; } })());
}

console.log(failures === 0 ? "\n== TUDO VERDE ==" : `\n== ${failures} FALHA(S) ==`);
process.exit(failures === 0 ? 0 : 1);
