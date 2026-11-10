import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ARQUIVO_ESTADO = join(import.meta.dirname, "estado.json");

const BASE_URL = "https://portalacademico.ubec.edu.br/FrameHTML/RM/API";
const TIMEOUT = 15000;

const cookies = new Map();

function guardarCookies(response) {
  for (const cookie of response.headers.getSetCookie()) {
    const parteUtil = cookie.split(";")[0];
    const posicaoIgual = parteUtil.indexOf("=");
    const nome = parteUtil.slice(0, posicaoIgual);
    const valor = parteUtil.slice(posicaoIgual + 1);
    cookies.set(nome, valor);
  }
}

function montarCookieHeader() {
  return [...cookies].map(([nome, valor]) => `${nome}=${valor}`).join("; ");
}

// Passo 1: login
const loginResponse = await fetch(`${BASE_URL}/TOTVSEducacional/Login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    user: process.env.PORTAL_USER,
    password: process.env.PORTAL_PASSWORD,
    alias: "CorporeRM",
  }),
  signal: AbortSignal.timeout(TIMEOUT),
});

const loginBody = await loginResponse.json();
const token = loginBody.data?.value;

console.log("Status do login:", loginResponse.status);

if (!token) {
  console.error("O login não devolveu token. Mensagens:", loginBody.messages);
  process.exit(1);
}

guardarCookies(loginResponse);

// Passo 2: completar a entrada no portal
const autoLoginResponse = await fetch(
  `${BASE_URL}/user/AutoLoginPortal?key=${token}`,
  {
    headers: { Cookie: montarCookieHeader() },
    signal: AbortSignal.timeout(TIMEOUT),
  },
);

guardarCookies(autoLoginResponse);

console.log("Status do AutoLogin:", autoLoginResponse.status);
console.log("Cookies guardados:", [...cookies.keys()]);

// Passo 3: descobrir o período letivo atual
const contextoResponse = await fetch(`${BASE_URL}/TOTVSEducacional/Contexto`, {
  headers: { Cookie: montarCookieHeader() },
  signal: AbortSignal.timeout(TIMEOUT),
});

const contextoBody = await contextoResponse.json();
const contextos = contextoBody.data ?? [];

console.log("Status do Contexto:", contextoResponse.status);
console.log(
  "Períodos encontrados:",
  contextos.map((item) => item.CODPERLET),
);

if (contextos.length === 0) {
  console.error("Nenhum período encontrado. Mensagens:", contextoBody.messages);
  process.exit(1);
}

const contextoAtual = [...contextos].sort(
  (a, b) => new Date(b.DTINICIO) - new Date(a.DTINICIO),
)[0];

console.log("Período escolhido:", contextoAtual.CODPERLET);

// Passo 4: avisar ao portal qual período usar
const selecaoResponse = await fetch(
  `${BASE_URL}/TOTVSEducacional/Contexto/Selecao`,
  {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: montarCookieHeader(),
    },
    body: JSON.stringify({
      CodColigada: contextoAtual.CODCOLIGADA,
      CodFilial: contextoAtual.CODFILIAL,
      CodTipoCurso: contextoAtual.CODTIPOCURSO,
      IdContextoAluno: contextoAtual.IDCONTEXTOALUNO,
      IdHabilitacaoFilial: contextoAtual.IDHABILITACAOFILIAL,
      IdPerlet: contextoAtual.IDPERLET,
      RA: contextoAtual.RA,
      AcessoDadosAcademicos: contextoAtual.ACESSODADOSACADEMICOS === "S",
      AcessoDadosFinanceiros: contextoAtual.ACESSODADOSFINANCEIROS === "S",
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  },
);

guardarCookies(selecaoResponse);

console.log("Status da Seleção:", selecaoResponse.status);
console.log(
  "Tamanho do cookie de contexto:",
  cookies.get("EduContextoAlunoResponsavelAPI")?.length,
);

// Passo 5: buscar as notas
const notasResponse = await fetch(`${BASE_URL}/TOTVSEducacional/NotaEtapa`, {
  headers: { Cookie: montarCookieHeader() },
  signal: AbortSignal.timeout(TIMEOUT),
});

const notasTexto = await notasResponse.text();

console.log("Status das notas:", notasResponse.status);
console.log("Tamanho da resposta:", notasTexto.length);

function limparNota(valor) {
  return String(valor ?? "")
    .replace(/<[^>]*>/g, "")
    .trim();
}

function extrairNotas(itens) {
  const resultado = {};

  for (const item of itens) {
    const avaliacoes = {};

    for (const [coluna, valor] of Object.entries(item)) {
      if (/^\d+ - /.test(coluna)) {
        avaliacoes[coluna] = limparNota(valor);
      }
    }

    resultado[item.IDTURMADISC] = {
      disciplina: item.DISCIPLINA,
      avaliacoes,
    };
  }

  return resultado;
}

function lerEstadoAnterior() {
  if (!existsSync(ARQUIVO_ESTADO)) return null;
  return JSON.parse(readFileSync(ARQUIVO_ESTADO, "utf8"));
}

function compararNotas(anteriores, atuais) {
  const mudancas = [];

  for (const [id, atual] of Object.entries(atuais)) {
    for (const [coluna, nota] of Object.entries(atual.avaliacoes)) {
      const notaAnterior = anteriores[id]?.avaliacoes[coluna];

      if (notaAnterior !== nota) {
        mudancas.push({
          disciplina: atual.disciplina,
          coluna,
          antes: notaAnterior ?? null,
          depois: nota,
        });
      }
    }
  }

  return mudancas;
}

function montarMensagens(mudancas) {
  const linhas = ["📝 **Notas atualizadas no portal**"];
  const porDisciplina = Map.groupBy(mudancas, (mudanca) => mudanca.disciplina);

  for (const [disciplina, itens] of porDisciplina) {
    linhas.push("", `**${disciplina}**`);

    for (const { coluna, antes, depois } of itens) {
      linhas.push(`• ${coluna}: ${antes || "—"} → **${depois || "—"}**`);
    }
  }

  // O Discord aceita até 2000 caracteres por mensagem
  const mensagens = [""];

  for (const linha of linhas) {
    const atual = mensagens.at(-1);

    if (atual.length + linha.length + 1 > 1900) {
      mensagens.push(linha);
    } else {
      mensagens[mensagens.length - 1] = atual ? `${atual}\n${linha}` : linha;
    }
  }

  return mensagens;
}

async function enviarDiscord(texto) {
  const url = process.env.DISCORD_WEBHOOK_URL;

  if (!url) {
    throw new Error("DISCORD_WEBHOOK_URL não definida no .env");
  }

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      content: texto,
      allowed_mentions: { parse: [] },
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  });

  if (!response.ok) {
    throw new Error(`O Discord recusou a mensagem. Status: ${response.status}`);
  }
}

if (!notasResponse.ok) {
  console.error("Erro ao buscar notas. Status:", notasResponse.status);
  process.exit(1);
}

const itens = JSON.parse(notasTexto).data?.Notas ?? [];

if (itens.length === 0) {
  console.error("O portal não devolveu notas. Estado anterior mantido.");
  process.exit(1);
}

const notasAtuais = extrairNotas(itens);
const notasAnteriores = lerEstadoAnterior();

if (notasAnteriores === null) {
  console.log("Primeira execução: notas registradas, sem avisos.");
} else {
  const mudancas = compararNotas(notasAnteriores, notasAtuais);
  console.log("Mudanças encontradas:", mudancas.length);

  if (mudancas.length > 0) {
    for (const mensagem of montarMensagens(mudancas)) {
      await enviarDiscord(mensagem);
    }

    console.log("Aviso enviado para o Discord.");
  }
}

writeFileSync(ARQUIVO_ESTADO, JSON.stringify(notasAtuais, null, 2));
