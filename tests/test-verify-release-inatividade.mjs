// test-verify-release-inatividade.mjs — o download do `verify-release` tem prazo por INATIVIDADE, não total.
//
//   • servidor lento mas contínuo: o total passa do prazo de inatividade e o download conclui, íntegro;
//   • servidor que para no meio: aborta pela inatividade, com motivo, MiB recebidos e a próxima ação no log;
//   • o teto absoluto continua valendo mesmo com bytes chegando;
//   • HTTP de erro continua falhando.
// Hermético: servidor em 127.0.0.1.
//
//   node tests/test-verify-release-inatividade.mjs
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { setTimeout as pausa } from "node:timers/promises";
import { anonymousGet } from "../kit/app-release.mjs";

let failures = 0;
const check = (name, cond, detail = "") => {
  if (!cond) { failures++; }
  console.log(`${cond ? "  OK  " : " FALHA"} ${name}${detail ? ` — ${detail}` : ""}`);
};

const body = randomBytes(1024 * 1024);
const PEDACO = 64 * 1024;
const server = createServer(async (req, res) => {
  if (req.url === "/404") { res.statusCode = 404; res.end(); return; }
  if (req.url === "/cai" || req.url === "/cai-sem-range") {
    const ini = +(/bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1] ?? 0);
    if (ini && req.url === "/cai-sem-range") { res.writeHead(200, { "content-length": body.length }); res.end(body); return; }
    res.writeHead(ini ? 206 : 200, { "content-length": body.length - ini });
    res.write(body.subarray(ini, ini ? body.length : body.length / 2));
    if (ini) { res.end(); } else { setTimeout(() => res.destroy(), 50); }
    return;
  }
  res.writeHead(200, { "content-length": body.length });
  const ate = req.url === "/trava" ? body.length / 2 : body.length;
  for (let i = 0; i < ate; i += PEDACO) { res.write(body.subarray(i, i + PEDACO)); await pausa(req.url === "/lento" ? 50 : 5); }
  if (req.url === "/trava") { return; }
  res.end();
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${server.address().port}`;

const logs = [];
const t0 = Date.now();
const lento = await anonymousGet(`${base}/lento`, { idleMs: 500, progressMs: 200, log: (m) => logs.push(m) });
const dur = Date.now() - t0;
check("lento e contínuo: total maior que o prazo de inatividade e conclui", dur > 400 && lento.equals(body), `${dur} ms`);
check("registra o progresso durante o download", logs.some((m) => /baixando lento: .* de 1\.0 MiB/.test(m)), logs[0]);

logs.length = 0;
const trava = await anonymousGet(`${base}/trava`, { idleMs: 500, log: (m) => logs.push(m) }).then(() => null, (e) => e);
check("parado no meio: aborta pela inatividade", /sem receber nenhum byte/.test(trava?.message ?? ""), trava?.message);
check("a falha traz o que foi recebido e a próxima ação", /0\.5 MiB/.test(trava?.message ?? "") && /próxima ação/.test(trava?.message ?? ""), trava?.message);
check("a falha também vai para o log", logs.some((m) => /download interrompido/.test(m)));

const teto = await anonymousGet(`${base}/lento`, { idleMs: 5000, maxMs: 300 }).then(() => null, (e) => e);
check("o teto absoluto aborta mesmo com bytes chegando", /teto de/.test(teto?.message ?? ""), teto?.message);

const logsRetomada = [];
const retomado = await anonymousGet(`${base}/cai`, { log: (m) => logsRetomada.push(m) });
check("conexão que cai no meio é retomada com Range e o arquivo sai íntegro", retomado.equals(body), `${retomado.length} bytes`);
check("a retomada aparece no log", logsRetomada.some((m) => /retomando \(1\/10\)/.test(m)), logsRetomada[0]);
const semRange = await anonymousGet(`${base}/cai-sem-range`).then(() => null, (e) => e);
check("servidor que não retoma: falha alto, sem arquivo remendado", /não retomou/.test(semRange?.message ?? ""), semRange?.message);

const http = await anonymousGet(`${base}/404`).then(() => null, (e) => e);
check("HTTP 404 falha", /HTTP 404/.test(http?.message ?? ""), http?.message);

server.close();
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
