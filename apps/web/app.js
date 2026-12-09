// Frontend sem dependências. Login no Cognito via API pública (USER_PASSWORD_AUTH).
// O access token fica só em memória/sessionStorage e vai no header Authorization.
let cfg;
let tokens = JSON.parse(sessionStorage.getItem("tokens") || "null");
let sessaoDesafio = null;
const $ = (id) => document.getElementById(id);

async function cognito(target, body) {
  const r = await fetch(`https://cognito-idp.${cfg.region}.amazonaws.com/`, {
    method: "POST",
    headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": `AWSCognitoIdentityProviderService.${target}` },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.message || j.__type);
  return j;
}

function salvarTokens(auth) {
  tokens = { access: auth.AccessToken, exp: Date.now() + auth.ExpiresIn * 1000 };
  sessionStorage.setItem("tokens", JSON.stringify(tokens));
  mostrarApp();
}

async function entrar() {
  $("loginErro").textContent = "";
  const email = $("email").value.trim();
  try {
    if (sessaoDesafio) {
      const r = await cognito("RespondToAuthChallenge", {
        ClientId: cfg.userPoolClientId,
        ChallengeName: "NEW_PASSWORD_REQUIRED",
        Session: sessaoDesafio,
        ChallengeResponses: { USERNAME: email, NEW_PASSWORD: $("novaSenha").value },
      });
      sessaoDesafio = null;
      return salvarTokens(r.AuthenticationResult);
    }
    const r = await cognito("InitiateAuth", {
      ClientId: cfg.userPoolClientId,
      AuthFlow: "USER_PASSWORD_AUTH",
      AuthParameters: { USERNAME: email, PASSWORD: $("senha").value },
    });
    if (r.ChallengeName === "NEW_PASSWORD_REQUIRED") {
      sessaoDesafio = r.Session;
      $("novaSenhaBox").classList.remove("hidden");
      $("loginErro").textContent = "Primeiro acesso: defina uma nova senha e clique em Entrar.";
      return;
    }
    salvarTokens(r.AuthenticationResult);
  } catch (e) {
    $("loginErro").textContent = e.message;
  }
}

async function api(method, path, body) {
  const r = await fetch(cfg.buyerApiUrl + path, {
    method,
    headers: { authorization: `Bearer ${tokens.access}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401) { sair(); throw new Error("Sessão expirada"); }
  const j = await r.json();
  if (!r.ok) throw new Error(j.erro || r.status);
  return j;
}

async function mostrarApp() {
  if (!tokens || tokens.exp < Date.now()) return;
  $("login").classList.add("hidden");
  $("app").classList.remove("hidden");
  $("quem").textContent = "Conectado";
  try {
    const c = await api("GET", "/config");
    $("teto").value = c.tetoPadraoUSDC;
    $("tetoHint").textContent = `Padrão ${c.tetoPadraoUSDC}, máximo ${c.tetoMaximoUSDC} USDC. Zero desativa compras. Modo do agente: ${c.modo}.`;
  } catch { /* ignore */ }
}

function sair() {
  tokens = null;
  sessionStorage.removeItem("tokens");
  $("app").classList.add("hidden");
  $("login").classList.remove("hidden");
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function render(t) {
  const evts = (t.eventos || [])
    .map((e) => {
      const cls = e.tipo === "PAGAMENTO_BLOQUEADO" ? "bad" : e.tipo === "PAGAMENTO_CONFIRMADO" ? "ok" : "";
      const tx = e.tx ? ` · <a target="_blank" rel="noopener" href="https://sepolia.basescan.org/tx/${esc(e.tx)}">tx</a>` : "";
      return `<div class="evt ${cls}"><b>${esc(e.tipo)}</b> ${esc(e.rota || e.msg || "")} ${e.valorUSDC ? esc(e.valorUSDC) + " USDC" : ""} ${e.motivo ? "· " + esc(e.motivo) : ""}${tx}</div>`;
    })
    .join("");
  $("saida").innerHTML = `
    <h3>Tarefa ${esc(t.taskId.slice(0, 8))} · ${esc(t.status)}</h3>
    <p>Teto <b>${esc(t.tetoUSDC)}</b> · gasto <b>${esc(t.gastoUSDC)}</b> · reservado ${esc(t.reservadoUSDC)} · disponível ${esc(t.disponivelUSDC)} USDC</p>
    ${evts}
    ${t.resultado ? `<h3>Resultado</h3><pre>${esc(t.resultado.resposta || JSON.stringify(t.resultado, null, 2))}</pre>` : ""}`;
}

async function enviar() {
  const body = {
    pedido: $("pedido").value,
    teto: $("teto").value.trim(),
    parametros: {
      origem: $("origem").value, destino: $("destino").value,
      pesoKg: Number($("peso").value), volumeM3: Number($("volume").value),
      coleta: $("coleta").value, prazo: $("prazo").value, toleranciaReais: Number($("tolerancia").value),
    },
  };
  try {
    const { taskId } = await api("POST", "/tasks", body);
    for (let i = 0; i < 60; i++) {
      const t = await api("GET", `/tasks/${taskId}`);
      render(t);
      if (t.status === "CONCLUIDA" || t.status === "FALHOU") break;
      await new Promise((r) => setTimeout(r, 1500));
    }
  } catch (e) {
    $("saida").innerHTML = `<p class="bad">${esc(e.message)}</p>`;
  }
}

(async () => {
  cfg = await (await fetch("config.json")).json();
  $("entrar").onclick = entrar;
  $("sair").onclick = sair;
  $("enviar").onclick = enviar;
  mostrarApp();
})();
