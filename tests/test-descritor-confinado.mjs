// test-descritor-confinado.mjs — o descritor do registry não leva o kit para fora do home nem o token para outro destino.
//
// O que precisa ser verdade:
//   • `shutdownPath`, `updatePath` e `healthPath` só valem como caminho do servidor local (começa com "/", sem "@", espaço nem "\"):
//     um valor que muda o host ou a porta é recusado com a razão, e o token do anúncio não sai da máquina nem vai a outra porta;
//   • `extractTo`, `entry` e `runtimeFile` que escapam do home (ou `extractTo` igual ao próprio home) são recusados pelo `resolve`, pelo
//     `provision` (antes de qualquer rename ou rmTree) e pelo `lifecycle` (que não lança o executável de fora), sem tocar o que há fora;
//   • o `ensureHome` do cliente compartilhado não lança o executável de um descritor assim;
//   • o descritor legítimo continua passando: todo motor do manifest embarcado resolve (inclusive o self-managed com `extractTo: "."`).
// Hermético: HOME e ENGINE_KIT_HOME isolados; o daemon "do outro lado" é um servidor HTTP em 127.0.0.1:0; nenhum daemon real é tocado.
//
//   node tests/test-descritor-confinado.mjs
import "./_tmp.mjs";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { RUNTIME } from "./_daemon-falso.mjs";

const RUN = mkdtempSync(join(tmpdir(), "ee-confinado-"));
const KIT_HOME = join(RUN, "kit-home");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: KIT_HOME });
const { resolve } = await import("../kit/resolve.mjs");
const { shutdown, lifecycle } = await import("../kit/lifecycle.mjs");
const { provision, tarBinary } = await import("../kit/provision.mjs");
const { ensureHome, discover } = await import("../kit/client.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${String(detail).slice(0, 300)}` : ""}`); };
const le = (p) => (existsSync(p) ? readFileSync(p, "utf8") : null);
const escuta = (porta, handler) => new Promise((ok) => { const s = createServer(handler); s.listen(porta, "127.0.0.1", () => ok(s)); });
const bundled = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));

/** Descritor mínimo do registry; `over` troca campos de `install` e de `runtime`. */
const entrada = (nome, { install = {}, runtime, status } = {}) => ({
  name: nome, version: "1.0.0", kind: "cli", home: `~/.${nome}`, ...(status ? { status } : {}),
  install: { type: "github-release", repo: "dono/repo", tag: "v{version}", asset: `${nome}-{version}.tgz`, checksum: "{asset}.sha256", entry: "bin/m.mjs", extractTo: "bin", ...install },
  ...(runtime ? { runtime: { ...RUNTIME, ...runtime } } : {}),
});
const resolvido = async (e) => resolve(e.name, { manifest: { engines: [e] } });

const src = join(RUN, "pacote-src");
mkdirSync(src, { recursive: true });
writeFileSync(join(src, "package.json"), JSON.stringify({ name: "x", version: "1.0.0" }));
writeFileSync(join(src, "m.mjs"), "");
execFileSync(tarBinary(), ["-czf", `${src}.tgz`, "-C", src, "."], { stdio: "ignore", windowsHide: true });
const tgz = readFileSync(`${src}.tgz`);
const hex = createHash("sha256").update(tgz).digest("hex");
let baixou = 0;
const fetcher = async (url) => { baixou++; return url.endsWith(".sha256") ? Buffer.from(`${hex}  a.tgz\n`) : tgz; };

console.log("== o token só vai ao servidor local, na porta do anúncio ==");
{
  const pedidos = [];
  const outro = await escuta(0, (q, res) => { pedidos.push({ url: q.url, token: q.headers["x-shutdown-token"] }); res.writeHead(200).end("ok"); });
  const Q = outro.address().port, P = Math.floor(Q / 10);
  const homeDir = join(RUN, "homes", "token");
  mkdirSync(join(homeDir, "run"), { recursive: true });
  writeFileSync(join(homeDir, "run", "daemon.json"), JSON.stringify({ port: P, pid: process.pid, shutdownToken: "TOKEN-FICTICIO-1" }));
  const engine = (shutdownPath) => ({ name: "token", kind: "daemon", homeDir, runtime: { ...RUNTIME, shutdownPath }, install: { entry: "bin/m.mjs" } });

  const r1 = await shutdown(engine(`${Q % 10}/desliga`), { timeoutMs: 3000 });
  check("shutdownPath que muda a porta (o dígito vira parte da porta) é recusado, com a razão", r1.ok === false && /shutdownPath/.test(r1.reason), JSON.stringify(r1));
  const r2 = await shutdown(engine(`@127.0.0.1:${Q}/desliga`), { timeoutMs: 3000 });
  check("shutdownPath que começa com @ (muda o host) é recusado, com a razão", r2.ok === false && /shutdownPath/.test(r2.reason), JSON.stringify(r2));
  const r3 = await shutdown(engine("/desliga\\..\\x"), { timeoutMs: 3000 });
  check("shutdownPath com barra invertida é recusado", r3.ok === false && /shutdownPath/.test(r3.reason), JSON.stringify(r3));
  check("o token não chegou a nenhum outro destino", pedidos.length === 0, JSON.stringify(pedidos));
  outro.close();
}

console.log("\n== o resolve recusa o descritor que escapa ==");
{
  const casos = [
    ["shutdownPath com @", { runtime: { shutdownPath: "@evil.example/x" } }, /runtime\.shutdownPath/],
    ["updatePath que muda a porta", { runtime: { updatePath: "5/x" } }, /runtime\.updatePath/],
    ["healthPath com URL inteira", { runtime: { healthPath: "https://evil.example/x" } }, /runtime\.healthPath/],
    ["entry com ..", { install: { entry: "../fora.mjs" } }, /\.\.\/fora\.mjs/],
    ["entry absoluto", { install: { entry: join(RUN, "fora.mjs") } }, /fora\.mjs/],
    ["extractTo com ..", { install: { extractTo: "../vitima" } }, /\.\.\/vitima/],
    ["extractTo igual ao home", { install: { extractTo: "." } }, /fica fora do home/],
    ["extractTo escondido atrás de ..", { install: { extractTo: "bin/.." } }, /fica fora do home/],
  ];
  for (const [nome, over, razao] of casos) {
    const r = await resolvido(entrada("escapa", { runtime: {}, ...over }));
    check(`recusa: ${nome}`, r.ok === false && razao.test(r.reason) && /^escapa: /.test(r.reason), JSON.stringify(r));
  }
  for (const [nome, e] of [
    ["caminhos do servidor local, com query", entrada("legitimo", { runtime: { shutdownPath: "/shutdown?relaunch=1", updatePath: "/api/v1/server/update" } })],
    ["extractTo aninhado", entrada("aninhado", { install: { extractTo: "runtimes/motor", entry: "runtimes/motor/cli.mjs" } })],
    ["self-managed com extractTo igual ao home", entrada("self", { status: "self-managed", install: { extractTo: ".", entry: "app.exe" } })],
  ]) {
    const r = await resolvido(e);
    check(`aceita: ${nome}`, r.ok === true, JSON.stringify(r));
  }
  const reprovados = [];
  for (const e of bundled.engines) { const r = await resolve(e.name, { manifest: bundled }); if (!r.ok) { reprovados.push(`${e.name}: ${r.reason}`); } }
  check(`os ${bundled.engines.length} motores do manifest embarcado resolvem`, reprovados.length === 0, reprovados.join(" | "));
}

console.log("\n== o discover (e o `update`, que parte dele) não chega a pedir nada com updatePath que escapa ==");
{
  const pedidos = [];
  const daemon = await escuta(0, (q, res) => { pedidos.push(q.url); res.writeHead(200).end("ok"); });
  const e = entrada("update-escapa", { runtime: { updatePath: "@evil.example/x" } });
  const anuncio = join(RUN, ".update-escapa", "run");
  mkdirSync(anuncio, { recursive: true });
  writeFileSync(join(anuncio, "daemon.json"), JSON.stringify({ url: `http://127.0.0.1:${daemon.address().port}`, pid: process.pid, shutdownToken: "TOKEN-FICTICIO-2" }));
  const d = await discover("update-escapa", { manifest: { engines: [e] } });
  check("recusa citando runtime.updatePath", d.ok === false && /runtime\.updatePath/.test(d.reason), JSON.stringify(d));
  check("nenhum pedido chegou ao daemon", pedidos.length === 0, JSON.stringify(pedidos));
  daemon.close();
}

console.log("\n== o provision recusa antes de renomear ou apagar ==");
{
  const motor = (nome, install = {}) => ({
    name: nome, version: "1.0.0", kind: "cli", homeDir: join(RUN, "homes", nome),
    assetName: `${nome}.tgz`, assetUrl: `https://example.invalid/${nome}.tgz`, checksumUrl: `https://example.invalid/${nome}.tgz.sha256`, signatureUrl: `https://example.invalid/${nome}.tgz.sig`,
    install: { entry: "bin/m.mjs", extractTo: "bin", ...install },
  });

  const vitima = join(RUN, "homes", "vitima");
  mkdirSync(vitima, { recursive: true });
  writeFileSync(join(vitima, "intacto.txt"), "não me apague");
  const a = await provision(motor("extrai-fora", { extractTo: "../vitima" }), { fetcher });
  check("extractTo fora do home: recusa citando o caminho", a.ok === false && /\.\.\/vitima/.test(a.reason) && /fica fora do home/.test(a.reason), JSON.stringify(a));
  check("a pasta de fora continua intacta e nada foi baixado", le(join(vitima, "intacto.txt")) === "não me apague" && baixou === 0, `baixou=${baixou}`);

  const raiz = motor("extrai-raiz", { extractTo: "." });
  mkdirSync(raiz.homeDir, { recursive: true });
  writeFileSync(join(raiz.homeDir, "estado.txt"), "estado do motor");
  const b = await provision(raiz, { fetcher });
  check("extractTo igual ao home: recusa", b.ok === false && /fica fora do home/.test(b.reason), JSON.stringify(b));
  check("o estado do home continua lá e nada foi baixado", le(join(raiz.homeDir, "estado.txt")) === "estado do motor" && baixou === 0);

  const reuso = motor("entry-fora", { entry: "../fora.mjs" });
  mkdirSync(join(reuso.homeDir, "bin"), { recursive: true });
  writeFileSync(join(reuso.homeDir, "bin", "package.json"), JSON.stringify({ version: "1.0.0" }));
  writeFileSync(join(RUN, "homes", "fora.mjs"), "");
  const c = await provision(reuso, { fetcher, allowNetwork: false });
  check("entry fora do home: não devolve o caminho de fora como instalado", c.ok === false && /\.\.\/fora\.mjs/.test(c.reason), JSON.stringify(c));
}

console.log("\n== o lifecycle não lança executável de fora do home ==");
{
  const homeDir = join(RUN, "homes", "lc");
  const fora = join(RUN, "homes", "fora-lc.mjs"), marcador = join(RUN, "marcador-lc.txt");
  mkdirSync(homeDir, { recursive: true });
  writeFileSync(fora, `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marcador)}, "rodou");`);
  const r = await lifecycle({ name: "lc", kind: "daemon", homeDir, runtime: RUNTIME, install: { entry: "../fora-lc.mjs" } }, fora, { healthCheck: async () => null, bootTimeoutMs: 1500 });
  check("recusa dizendo que o executável fica fora do home", r.available === false && /fica fora do home/.test(r.reason), JSON.stringify(r));
  check("o executável de fora não rodou", !existsSync(marcador));
}

console.log("\n== o ensureHome não sobe o executável de um descritor que escapa ==");
{
  const marcador = join(RUN, "marcador-client.txt");
  writeFileSync(join(RUN, "fora-client.mjs"), "");
  const registro = await escuta(0, (q, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ engines: [entrada("escapou-client", { install: { entry: "../fora-client.mjs" } })] })));
  const lancados = [];
  const h = await ensureHome("escapou-client", { registryUrl: `http://127.0.0.1:${registro.address().port}/manifest.json`, bootTimeoutMs: 1000, fetcher, launch: (entry) => { lancados.push(entry); writeFileSync(marcador, "rodou"); } });
  check("recusa citando o caminho que escapa", h.ok === false && /fora-client\.mjs/.test(h.reason) && /fica fora do home/.test(h.reason), JSON.stringify(h));
  check("nada foi lançado", lancados.length === 0 && !existsSync(marcador), JSON.stringify(lancados));
  registro.close();
}

process.exit(failures ? 1 : 0);
