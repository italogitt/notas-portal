import { BASE_URL, TIMEOUT } from "../config.js";
import { FalhaMonitor } from "../erros.js";
import { registrarSegredo } from "../segredos.js";

// ---------- Comunicação com o portal ----------

const cookies = new Map();

function guardarCookies(response) {
  for (const cookie of response.headers.getSetCookie()) {
    const parteUtil = cookie.split(";")[0];
    const posicaoIgual = parteUtil.indexOf("=");
    const nome = parteUtil.slice(0, posicaoIgual);
    const valor = parteUtil.slice(posicaoIgual + 1);
    cookies.set(nome, valor);
    registrarSegredo(valor);
  }
}

function montarCookieHeader() {
  return [...cookies].map(([nome, valor]) => `${nome}=${valor}`).join("; ");
}

// Faz a chamada e já lê o corpo; transforma falhas de rede em FalhaMonitor.
export async function requisitar(caminho, opcoes = {}) {
  const headers = { ...opcoes.headers };

  if (cookies.size > 0) {
    headers.Cookie = montarCookieHeader();
  }

  try {
    const response = await fetch(`${BASE_URL}${caminho}`, {
      ...opcoes,
      headers,
      signal: AbortSignal.timeout(TIMEOUT),
    });
    guardarCookies(response);
    const texto = await response.text();
    return { status: response.status, ok: response.ok, texto };
  } catch (erro) {
    if (erro.name === "TimeoutError") {
      throw new FalhaMonitor(
        "tempo esgotado",
        `O portal não respondeu em ${TIMEOUT / 1000} segundos.`,
      );
    }

    throw new FalhaMonitor(
      "portal fora do ar",
      `Não foi possível conectar ao portal (${erro.cause?.code ?? erro.message}).`,
    );
  }
}

export function exigirStatusOk(resposta) {
  if (!resposta.ok) {
    throw new FalhaMonitor(
      "status HTTP inesperado",
      `O portal respondeu com status ${resposta.status}.`,
    );
  }
}

export function lerJson(resposta) {
  try {
    return JSON.parse(resposta.texto);
  } catch {
    const pareceHtml = resposta.texto.trimStart().startsWith("<");
    throw new FalhaMonitor(
      "resposta não é JSON",
      pareceHtml
        ? "O portal devolveu uma página HTML em vez de dados."
        : `O portal devolveu ${resposta.texto.length} caracteres que não são JSON.`,
    );
  }
}

export function exigirCookie(nome) {
  if (!cookies.has(nome)) {
    throw new FalhaMonitor(
      "formato inesperado",
      `O portal não criou o cookie ${nome}.`,
    );
  }
}

export function resumirMensagensDoPortal(mensagens) {
  if (!Array.isArray(mensagens) || mensagens.length === 0) return "";

  return mensagens
    .map((item) =>
      typeof item === "string"
        ? item
        : (item?.detail ?? item?.message ?? item?.Message ?? JSON.stringify(item)),
    )
    // O portal manda textos longos; a primeira linha já diz o motivo.
    .map((texto) => String(texto).split(/\r?\n/)[0].trim())
    .join(" | ")
    .slice(0, 300);
}
