// test-busca-visivel.mjs — toda busca de rede das funções opcionais do kit é visível e termina.
//
// O que precisa ser verdade:
//   • início, nova tentativa, conclusão e falha escrevem uma linha de log com o motivo e o próximo passo, e geram notificação;
//   • conclusão e falha ficam na tela até o dono dispensar;
//   • cada tentativa tem prazo, as tentativas são limitadas, e resposta que não vai mudar (404) não se repete;
//   • recurso imutável já em disco é usado sem rede; o mutável usa a cópia em disco quando a rede falha (degradado);
//   • sem rede e sem cópia, o estado é `degradado` quando o motor do disco ainda roda e `critico` quando nada roda.
import "./_casa-isolada.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import { buscarVisivel, xmlDaNotificacao } from "../kit/busca.mjs";

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${cond ? "" : ` — ${detail}`}`); };

let pedidos = 0;
let modo = "ok";
const servidor = createServer((req, res) => {
  pedidos++;
  if (modo === "mudo") return;
  if (modo === "404") return res.writeHead(404).end("não há");
  if (modo === "500-depois-ok" && pedidos === 1) return res.writeHead(500).end("x");
  if (modo === "500") return res.writeHead(500).end("x");
  if (modo === "403") return res.writeHead(403, { "x-ratelimit-remaining": "0" }).end("limite");
  res.writeHead(200).end(modo === "lixo" ? "<html>" : JSON.stringify({ n: pedidos }));
});
await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${servidor.address().port}`;

const roda = async (rota, opts = {}) => {
  const logs = [], avisos = [];
  pedidos = 0;
  const r = await buscarVisivel(`${base}/${rota}`, {
    recurso: "data do release", proximoPasso: "rode de novo com rede", validar: (t) => JSON.parse(t), prazoMs: 2000, pausaMs: 1,
    log: (m) => logs.push(m), avisar: (a) => avisos.push(a), ...opts,
  });
  return { r, logs, avisos };
};
const eventos = (a) => a.map((x) => x.evento).join(",");

const bom = await roda("a");
check("sucesso devolve o dado validado, vindo da rede", bom.r.ok && bom.r.origem === "rede" && bom.r.dados.n === 1, JSON.stringify(bom.r));
check("início e conclusão notificam", eventos(bom.avisos) === "inicio,conclusao", eventos(bom.avisos));
check("uma linha de log por evento, com recurso e próximo passo", bom.logs.length === 2 && bom.logs.every((l) => l.includes("data do release") && l.includes("próximo passo:")), bom.logs.join(" | "));
check("só conclusão e falha ficam até dispensar", bom.avisos[0].fica === false && bom.avisos[1].fica === true, JSON.stringify(bom.avisos));

modo = "500-depois-ok";
const repetiu = await roda("b");
check("erro 500 é repetido e a nova tentativa vira progresso", repetiu.r.ok && eventos(repetiu.avisos) === "inicio,progresso,conclusao", `${eventos(repetiu.avisos)} ${JSON.stringify(repetiu.r)}`);

modo = "500";
const cai = await roda("c", { tentativas: 3 });
check("as tentativas são limitadas", pedidos === 3 && cai.r.ok === false, `${pedidos} ${JSON.stringify(cai.r)}`);
check("sem motor rodando e sem cópia: critico, com o motivo e o que fazer", cai.r.estado === "critico" && /HTTP 500/.test(cai.r.reason) && /rode de novo com rede/.test(cai.r.reason), JSON.stringify(cai.r));
check("a falha é o último evento e fica na tela", cai.avisos.at(-1).evento === "falha" && cai.avisos.at(-1).fica === true, JSON.stringify(cai.avisos.at(-1)));

const comMotor = await roda("c", { emUso: true });
check("com o motor do disco rodando a falha é degradado", comMotor.r.estado === "degradado", JSON.stringify(comMotor.r));

modo = "404";
await roda("d");
check("404 não é repetido", pedidos === 1, `${pedidos}`);

modo = "403";
const limite = await roda("e");
check("limite de requisições não é repetido e o motivo diz o limite", pedidos === 1 && /limite de requisições/.test(limite.r.reason), `${pedidos} ${limite.r.reason}`);

modo = "mudo";
const t0 = Date.now();
const mudo = await roda("f", { prazoMs: 200, tentativas: 2 });
check("servidor mudo termina no prazo de cada tentativa", mudo.r.ok === false && Date.now() - t0 < 5000 && pedidos === 2 && /sem resposta/.test(mudo.r.reason), `${Date.now() - t0} ms ${mudo.r.reason}`);

modo = "lixo";
const lixo = await roda("g");
check("resposta que não valida é falha, nunca dado", lixo.r.ok === false, JSON.stringify(lixo.r));

modo = "500";
const invalidoNaoGravado = await roda("g");
check("a resposta inválida não ficou em disco", invalidoNaoGravado.r.ok === false, JSON.stringify(invalidoNaoGravado.r));

modo = "ok";
await roda("h", { imutavel: true });
modo = "500";
const disco = await roda("h", { imutavel: true });
check("imutável em disco é usado sem rede", disco.r.ok && disco.r.origem === "disco" && pedidos === 0 && disco.avisos.length === 0, `${pedidos} ${JSON.stringify(disco.r)}`);

modo = "ok";
await roda("i");
modo = "500";
const velho = await roda("i");
check("mutável sem rede usa a cópia em disco, degradado e dito", velho.r.ok && velho.r.origem === "disco" && velho.r.estado === "degradado" && /HTTP 500/.test(velho.r.reason) && velho.avisos.at(-1).evento === "falha", JSON.stringify(velho.r));

const arquivo = readFileSync(join(process.env.ENGINE_KIT_HOME, "busca.log"), "utf8").trim().split("\n");
check("as linhas também ficam no busca.log do kit", arquivo.length > 10 && arquivo.every((l) => /^\d{4}-\d\d-\d\dT/.test(l)), `${arquivo.length}`);

const xml = xmlDaNotificacao({ titulo: "engine-kit", texto: `a <b> & "c"`, fica: true });
check("notificação que fica usa cenário com botão de dispensar e escapa o texto", /scenario="reminder"/.test(xml) && /activationType="system" arguments="dismiss"/.test(xml) && xml.includes("a &lt;b&gt; &amp; &quot;c&quot;"), xml);
check("notificação passageira não prende a tela", !/scenario=/.test(xmlDaNotificacao({ titulo: "t", texto: "x", fica: false })));

modo = "ok";
const sujo = await roda("sujo", { tentativas: 1, validar: () => { throw new Error("corpo\r\nlinha forjada\u001b[31m"); } });
check("texto vindo do servidor não quebra a linha do log nem leva caractere de controle", !sujo.r.ok && sujo.logs.length === 2 && sujo.logs.every((l) => !/[\x00-\x1f\x7f]/.test(l)), JSON.stringify(sujo.logs));
check("o motivo devolvido ao chamador também não leva caractere de controle", !/[\x00-\x1f\x7f]/.test(sujo.r.reason), JSON.stringify(sujo.r.reason));

servidor.closeAllConnections();
servidor.close();
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
