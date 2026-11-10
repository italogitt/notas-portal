import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// PORTAL_BASE_URL e PASTA_DADOS são opcionais: servem para testes ou para
// guardar os arquivos de estado em outra pasta (ex.: numa VPS).
const BASE_URL =
  process.env.PORTAL_BASE_URL ??
  "https://portalacademico.ubec.edu.br/FrameHTML/RM/API";
const PASTA_DADOS = process.env.PASTA_DADOS ?? import.meta.dirname;
const ARQUIVO_ESTADO = join(PASTA_DADOS, "estado.json");
const ARQUIVO_FALHA = join(PASTA_DADOS, "falha.json");
const TIMEOUT = 15000;

// Erro "conhecido": algo que o monitor detectou e sabe descrever.
class FalhaMonitor extends Error {
  constructor(tipo, mensagem) {
    super(mensagem);
    this.tipo = tipo;
  }
}

// Erro ao falar com o próprio Discord: só pode ser registrado no terminal.
class FalhaDiscord extends Error {}

const DICAS = {
  "login recusado": "Confira se a senha do portal mudou ou expirou.",
  "configuração incompleta": "Confira o arquivo .env.",
  "portal fora do ar": "Pode ser instabilidade do portal ou da internet.",
  "tempo esgotado": "Pode ser instabilidade do portal ou da internet.",
  "resposta não é JSON": "O portal pode ter mudado ou estar em manutenção.",
  "formato inesperado": "O portal pode ter mudado; o script talvez precise de ajuste.",
  "sem períodos": "Pode ser período de férias ou mudança no portal.",
  "sem notas": "Pode ser início de semestre ou mudança no portal.",
};

let etapaAtual = "0. Configuração";
let token = null;
const cookies = new Map();

// ---------- Segurança: esconder dados sensíveis das mensagens ----------

function ocultarSegredos(texto) {
  const segredos = [
    process.env.PORTAL_PASSWORD,
    process.env.PORTAL_USER,
    process.env.DISCORD_WEBHOOK_URL,
    token,
    ...cookies.values(),
  ];

  if (token) {
    try {
      segredos.push(decodeURIComponent(token));
    } catch {}
  }

  let resultado = String(texto);

  for (const segredo of segredos) {
    if (segredo && segredo.length >= 4) {
      resultado = resultado.replaceAll(segredo, "[oculto]");
    }
  }

  return resultado;
}

// ---------- Comunicação com o portal ----------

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

// Faz a chamada e já lê o corpo; transforma falhas de rede em FalhaMonitor.
async function requisitar(caminho, opcoes = {}) {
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

function exigirStatusOk(resposta) {
  if (!resposta.ok) {
    throw new FalhaMonitor(
      "status HTTP inesperado",
      `O portal respondeu com status ${resposta.status}.`,
    );
  }
}

function lerJson(resposta) {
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

function exigirCookie(nome) {
  if (!cookies.has(nome)) {
    throw new FalhaMonitor(
      "formato inesperado",
      `O portal não criou o cookie ${nome}.`,
    );
  }
}

function resumirMensagensDoPortal(mensagens) {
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

// ---------- Etapas do portal ----------

async function fazerLogin() {
  etapaAtual = "1. Login";

  const resposta = await requisitar("/TOTVSEducacional/Login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      user: process.env.PORTAL_USER,
      password: process.env.PORTAL_PASSWORD,
      alias: "CorporeRM",
    }),
  });

  console.log("Status do login:", resposta.status);

  // Erro 5xx é problema do servidor, não da senha.
  if (resposta.status >= 500) exigirStatusOk(resposta);

  const corpo = lerJson(resposta);
  const valor = corpo?.data?.value;

  if (typeof valor !== "string" || valor === "") {
    const doPortal = resumirMensagensDoPortal(corpo?.messages);
    throw new FalhaMonitor(
      "login recusado",
      `O portal não devolveu o token de acesso (status ${resposta.status}).` +
        (doPortal ? ` Mensagem do portal: ${doPortal}` : ""),
    );
  }

  exigirStatusOk(resposta);
  token = valor;
}

async function entrarNoPortal() {
  etapaAtual = "2. Entrada no portal (AutoLogin)";

  // O token já vem codificado para URL: não usar encodeURIComponent.
  const resposta = await requisitar(`/user/AutoLoginPortal?key=${token}`);

  console.log("Status do AutoLogin:", resposta.status);
  exigirStatusOk(resposta);
  exigirCookie(".ASPXAUTH");
}

const CAMPOS_DO_PERIODO = [
  "CODCOLIGADA",
  "CODFILIAL",
  "CODTIPOCURSO",
  "IDCONTEXTOALUNO",
  "IDHABILITACAOFILIAL",
  "IDPERLET",
  "RA",
];

async function escolherPeriodo() {
  etapaAtual = "3. Lista de períodos (Contexto)";

  const resposta = await requisitar("/TOTVSEducacional/Contexto");
  console.log("Status do Contexto:", resposta.status);
  exigirStatusOk(resposta);

  const corpo = lerJson(resposta);
  const contextos = corpo?.data;

  if (!Array.isArray(contextos)) {
    throw new FalhaMonitor(
      "formato inesperado",
      "A lista de períodos não veio no formato esperado (data não é uma lista).",
    );
  }

  if (contextos.length === 0) {
    const doPortal = resumirMensagensDoPortal(corpo?.messages);
    throw new FalhaMonitor(
      "sem períodos",
      "O portal não devolveu nenhum período letivo." +
        (doPortal ? ` Mensagem do portal: ${doPortal}` : ""),
    );
  }

  const comData = contextos.filter(
    (item) => !Number.isNaN(new Date(item?.DTINICIO).getTime()),
  );

  if (comData.length === 0) {
    throw new FalhaMonitor(
      "formato inesperado",
      "Nenhum período tem data de início (DTINICIO) válida.",
    );
  }

  const atual = comData.sort(
    (a, b) => new Date(b.DTINICIO) - new Date(a.DTINICIO),
  )[0];

  const faltando = CAMPOS_DO_PERIODO.filter((campo) => !(campo in atual));

  if (faltando.length > 0) {
    throw new FalhaMonitor(
      "formato inesperado",
      `O período escolhido não tem os campos: ${faltando.join(", ")}.`,
    );
  }

  console.log("Período escolhido:", atual.CODPERLET);
  return atual;
}

async function selecionarPeriodo(periodo) {
  etapaAtual = "4. Seleção do período";

  const resposta = await requisitar("/TOTVSEducacional/Contexto/Selecao", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      CodColigada: periodo.CODCOLIGADA,
      CodFilial: periodo.CODFILIAL,
      CodTipoCurso: periodo.CODTIPOCURSO,
      IdContextoAluno: periodo.IDCONTEXTOALUNO,
      IdHabilitacaoFilial: periodo.IDHABILITACAOFILIAL,
      IdPerlet: periodo.IDPERLET,
      RA: periodo.RA,
      AcessoDadosAcademicos: periodo.ACESSODADOSACADEMICOS === "S",
      AcessoDadosFinanceiros: periodo.ACESSODADOSFINANCEIROS === "S",
    }),
  });

  console.log("Status da Seleção:", resposta.status);
  exigirStatusOk(resposta);
  exigirCookie("EduContextoAlunoResponsavelAPI");
}

async function buscarNotas() {
  etapaAtual = "5. Busca das notas";

  const resposta = await requisitar("/TOTVSEducacional/NotaEtapa");
  console.log("Status das notas:", resposta.status);
  exigirStatusOk(resposta);

  const itens = lerJson(resposta)?.data?.Notas;

  if (!Array.isArray(itens)) {
    throw new FalhaMonitor(
      "formato inesperado",
      "As notas não vieram no formato esperado (data.Notas não é uma lista).",
    );
  }

  if (itens.length === 0) {
    throw new FalhaMonitor("sem notas", "O portal não devolveu nenhuma disciplina.");
  }

  const invalido = itens.some(
    (item) => item?.IDTURMADISC === undefined || typeof item?.DISCIPLINA !== "string",
  );

  if (invalido) {
    throw new FalhaMonitor(
      "formato inesperado",
      "Alguma disciplina veio sem IDTURMADISC ou sem DISCIPLINA.",
    );
  }

  const notas = extrairNotas(itens);
  const totalColunas = Object.values(notas).reduce(
    (soma, { avaliacoes }) => soma + Object.keys(avaliacoes).length,
    0,
  );

  if (totalColunas === 0) {
    throw new FalhaMonitor(
      "formato inesperado",
      'Nenhuma coluna de avaliação (no formato "1 - Nome") foi encontrada.',
    );
  }

  console.log("Disciplinas encontradas:", itens.length);
  return notas;
}

// ---------- Notas e estado ----------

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
  etapaAtual = "6. Leitura do estado.json";

  if (!existsSync(ARQUIVO_ESTADO)) return null;

  try {
    return JSON.parse(readFileSync(ARQUIVO_ESTADO, "utf8"));
  } catch {
    throw new FalhaMonitor(
      "estado.json ilegível",
      "O arquivo estado.json existe mas não pôde ser lido como JSON.",
    );
  }
}

function compararNotas(anteriores, atuais) {
  const mudancas = [];

  for (const [id, atual] of Object.entries(atuais)) {
    for (const [coluna, nota] of Object.entries(atual.avaliacoes)) {
      const notaAnterior = anteriores[id]?.avaliacoes?.[coluna];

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

// ---------- Formato das mensagens de notas ----------

const NOMES_CURTOS = {
  "Cadastro de Avaliações": "Avaliações",
  "Nota Referenciada Portaria 015/2016": "Referenciada",
  "Segunda Oportunidade": "2ª Oport.",
  "Nota Final": "Final",
};

// "2 - Nota Referenciada Portaria 015/2016" -> "Referenciada"
function nomeCurto(coluna) {
  const semNumero = coluna.replace(/^\d+ - /, "");
  return NOMES_CURTOS[semNumero] ?? semNumero;
}

// Nota em destaque: caixinha cinza e negrito.
function destacarNota(nota) {
  return `**\`${nota || " — "}\`**`;
}

// Uma disciplina = 2 linhas: nota final + nome, e as demais notas em texto pequeno.
function linhasDaDisciplina({ disciplina, avaliacoes }) {
  const colunas = Object.entries(avaliacoes);
  const final = colunas.find(([coluna]) => nomeCurto(coluna) === "Final");
  const outras = colunas
    .filter(([coluna]) => nomeCurto(coluna) !== "Final")
    .map(([coluna, nota]) => `${nomeCurto(coluna)} ${nota || "—"}`);

  const linhas = [`${destacarNota(final?.[1])}  ${disciplina}`];
  if (outras.length > 0) linhas.push(`-# ${outras.join(" · ")}`);
  return linhas;
}

function montarMensagens(mudancas, notasAtuais) {
  const linhasMudancas = ["**Nota nova no portal**"];
  const porDisciplina = Map.groupBy(mudancas, (mudanca) => mudanca.disciplina);

  for (const [disciplina, itens] of porDisciplina) {
    linhasMudancas.push("", disciplina);

    for (const { coluna, antes, depois } of itens) {
      const anterior = antes ? `~~${antes}~~ → ` : "";
      linhasMudancas.push(`-# ${nomeCurto(coluna)}`, `${anterior}${destacarNota(depois)}`);
    }
  }

  const linhasPainel = ["**Notas atuais**"];

  for (const item of Object.values(notasAtuais)) {
    linhasPainel.push("", ...linhasDaDisciplina(item));
  }

  return [...dividirMensagens(linhasMudancas), ...dividirMensagens(linhasPainel)];
}

// O Discord aceita até 2000 caracteres por mensagem
function dividirMensagens(linhas) {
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

// ---------- Discord ----------

async function enviarDiscord(texto) {
  const url = process.env.DISCORD_WEBHOOK_URL;

  if (!url) {
    throw new FalhaDiscord("DISCORD_WEBHOOK_URL não definida no .env");
  }

  let response;

  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content: texto,
        allowed_mentions: { parse: [] },
      }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
  } catch (erro) {
    const motivo =
      erro.name === "TimeoutError" ? "tempo esgotado" : (erro.cause?.code ?? erro.message);
    throw new FalhaDiscord(`Não foi possível falar com o Discord (${motivo}).`);
  }

  if (!response.ok) {
    throw new FalhaDiscord(`O Discord recusou a mensagem. Status: ${response.status}`);
  }
}

// ---------- Controle de avisos de falha (falha.json) ----------

function formatarData(iso) {
  return new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatarDuracao(desdeIso, ateIso) {
  const minutos = Math.round((new Date(ateIso) - new Date(desdeIso)) / 60000);
  if (minutos < 60) return `${minutos} min`;

  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `${horas}h${String(minutos % 60).padStart(2, "0")}`;

  return `${Math.floor(horas / 24)}d ${horas % 24}h`;
}

function lerFalhaAnterior() {
  if (!existsSync(ARQUIVO_FALHA)) return null;

  try {
    return JSON.parse(readFileSync(ARQUIVO_FALHA, "utf8"));
  } catch {
    return null;
  }
}

function montarAvisoFalha(falha) {
  const linhas = [`**Monitor parado** · ${falha.tipo}`, falha.detalhe];

  if (DICAS[falha.tipo]) linhas.push(DICAS[falha.tipo]);

  linhas.push(
    `-# ${falha.etapa} · ${formatarData(falha.avisadaEm)} · aviso único até voltar ao normal`,
  );

  return linhas.join("\n").slice(0, 1900);
}

async function tratarFalha(erro) {
  if (erro instanceof FalhaDiscord) {
    console.error("Falha ao enviar para o Discord:", ocultarSegredos(erro.message));
    console.error("O estado.json não foi alterado.");
    return;
  }

  const conhecido = erro instanceof FalhaMonitor;
  const anterior = lerFalhaAnterior();
  const agora = new Date().toISOString();

  const falha = {
    etapa: etapaAtual,
    tipo: conhecido ? erro.tipo : "erro inesperado",
    detalhe: ocultarSegredos(
      conhecido ? erro.message : `${erro?.name ?? "Erro"}: ${erro?.message ?? erro}`,
    ).slice(0, 500),
    desde: anterior?.desde ?? agora,
    avisadaEm: agora,
  };

  console.error(`Falha na etapa "${falha.etapa}" (${falha.tipo}): ${falha.detalhe}`);
  console.error("O estado.json não foi alterado.");

  if (anterior?.etapa === falha.etapa && anterior?.tipo === falha.tipo) {
    console.error(
      `Esta falha já foi avisada no Discord em ${formatarData(anterior.avisadaEm)}. Sem novo aviso.`,
    );
    return;
  }

  try {
    await enviarDiscord(montarAvisoFalha(falha));
    writeFileSync(ARQUIVO_FALHA, JSON.stringify(falha, null, 2));
    console.error("Aviso de falha enviado para o Discord.");
  } catch (erroDiscord) {
    console.error(
      "Não consegui avisar a falha no Discord:",
      ocultarSegredos(erroDiscord.message),
    );
  }
}

async function avisarRecuperacao() {
  if (!existsSync(ARQUIVO_FALHA)) return;

  const anterior = lerFalhaAnterior();

  if (anterior) {
    try {
      await enviarDiscord(
        [
          "**Monitor voltou ao normal**",
          `-# Problema: ${anterior.tipo} · parado por ${formatarDuracao(anterior.desde, new Date().toISOString())}`,
        ].join("\n"),
      );
      console.log("Aviso de recuperação enviado para o Discord.");
    } catch (erro) {
      // Mantém o falha.json para tentar avisar de novo na próxima execução.
      console.error(
        "Não consegui avisar a recuperação no Discord:",
        ocultarSegredos(erro.message),
      );
      process.exitCode = 1;
      return;
    }
  }

  rmSync(ARQUIVO_FALHA, { force: true });
}

// ---------- Execução principal ----------

async function executar() {
  const faltando = ["PORTAL_USER", "PORTAL_PASSWORD"].filter(
    (nome) => !process.env[nome],
  );

  if (faltando.length > 0) {
    throw new FalhaMonitor(
      "configuração incompleta",
      `Variáveis não definidas: ${faltando.join(", ")}.`,
    );
  }

  await fazerLogin();
  await entrarNoPortal();
  const periodo = await escolherPeriodo();
  await selecionarPeriodo(periodo);
  const notasAtuais = await buscarNotas();
  const notasAnteriores = lerEstadoAnterior();

  if (notasAnteriores === null) {
    console.log("Primeira execução: notas registradas, sem avisos.");
  } else {
    etapaAtual = "7. Envio das notas para o Discord";
    const mudancas = compararNotas(notasAnteriores, notasAtuais);
    console.log("Mudanças encontradas:", mudancas.length);

    if (mudancas.length > 0) {
      for (const mensagem of montarMensagens(mudancas, notasAtuais)) {
        await enviarDiscord(mensagem);
      }

      console.log("Aviso enviado para o Discord.");
    }
  }

  etapaAtual = "8. Gravação do estado.json";
  writeFileSync(ARQUIVO_ESTADO, JSON.stringify(notasAtuais, null, 2));
}

try {
  await executar();
  await avisarRecuperacao();
} catch (erro) {
  await tratarFalha(erro);
  process.exitCode = 1;
}
