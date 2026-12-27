// tests/_fetch-de-mapa.mjs — pré-carga (`node --import`) que troca o `fetch` global por um mapa de URL para bytes, para rodar um script do kit sem rede.
//
// O mapa é um JSON `{ "<url>": "<bytes em base64>" }` apontado por FETCH_DE_MAPA; URL fora do mapa responde HTTP 404.
import { readFileSync } from "node:fs";

const mapa = JSON.parse(readFileSync(process.env.FETCH_DE_MAPA, "utf8"));
globalThis.fetch = async (url) => {
  const b64 = mapa[String(url)];
  return b64 === undefined ? new Response(null, { status: 404 }) : new Response(Buffer.from(b64, "base64"));
};
