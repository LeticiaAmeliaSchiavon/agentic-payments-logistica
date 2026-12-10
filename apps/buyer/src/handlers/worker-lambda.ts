import { bedrock, config, getSigner, ledger } from "../runtime.js";
import { executarTarefa } from "../tasks.js";

/**
 * Worker de pagamento: ÚNICA função com permissão kms:Sign na chave da carteira.
 * É invocado de forma assíncrona pela API depois que a tarefa foi criada por um
 * usuário autenticado. Não tem rota HTTP.
 */
export const handler = async (event: { taskId: string }) => {
  if (!event?.taskId) throw new Error("taskId ausente");
  const signer = await getSigner();
  const r = await executarTarefa({ taskId: event.taskId, config, ledger, signer, bedrock });
  console.log(JSON.stringify({ evento: "TAREFA_FIM", taskId: event.taskId, ...("totalGastoUSDC" in r ? { totalGastoUSDC: r.totalGastoUSDC } : { ignorada: true }) }));
  return r;
};
