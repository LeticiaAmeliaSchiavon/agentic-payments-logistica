import { randomUUID } from "node:crypto";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { ConditionalCheckFailedException, type DynamoDBClient } from "@aws-sdk/client-dynamodb";

/**
 * Document client com marshalling tolerante: campos opcionais ausentes (undefined)
 * nos resultados do agente são omitidos em vez de derrubar a gravação.
 */
export function criarDocClient(client: DynamoDBClient): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });
}

/**
 * Ledger de orçamento por tarefa. Valores em micro-USDC (inteiros).
 *
 * Invariante: disponivel = teto - gasto - reservado, sempre >= 0.
 * O teto é gravado na criação da tarefa e NÃO existe operação para alterá-lo.
 * DynamoDB não permite aritmética em ConditionExpression, por isso guardamos
 * `disponivel` e fazemos a reserva com `disponivel >= :v` (atômico).
 */

export type StatusTarefa = "CRIADA" | "EXECUTANDO" | "CONCLUIDA" | "FALHOU";

export interface Tarefa {
  taskId: string;
  owner: string;
  pedido: string;
  parametros?: unknown;
  teto: number;
  gasto: number;
  reservado: number;
  disponivel: number;
  status: StatusTarefa;
  resultado?: unknown;
  criadaEm: string;
}

export interface Evento {
  ts: string;
  tipo: "PAGAMENTO_AUTORIZADO" | "PAGAMENTO_BLOQUEADO" | "PAGAMENTO_CONFIRMADO" | "PAGAMENTO_LIBERADO" | "PAGAMENTO_INCERTO" | "INFO";
  [k: string]: unknown;
}

export interface Ledger {
  criarTarefa(t: Pick<Tarefa, "owner" | "pedido" | "parametros" | "teto">): Promise<Tarefa>;
  obter(taskId: string): Promise<Tarefa | null>;
  /** Reserva atômica. Retorna id da reserva, ou null se o saldo não cobre. */
  reservar(taskId: string, valor: number): Promise<string | null>;
  confirmar(taskId: string, valor: number): Promise<void>;
  liberar(taskId: string, valor: number): Promise<void>;
  atualizarStatus(taskId: string, status: StatusTarefa, resultado?: unknown): Promise<void>;
  /** Transição atômica CRIADA -> EXECUTANDO. Retorna false se a tarefa já foi iniciada (evita reexecução). */
  iniciar(taskId: string): Promise<boolean>;
  registrar(taskId: string, e: Omit<Evento, "ts">): Promise<void>;
  eventos(taskId: string): Promise<Evento[]>;
}

const agora = () => new Date().toISOString();

function novaTarefa(t: Pick<Tarefa, "owner" | "pedido" | "parametros" | "teto">): Tarefa {
  if (!Number.isInteger(t.teto) || t.teto < 0) throw new Error("teto inválido");
  return { ...t, taskId: randomUUID(), gasto: 0, reservado: 0, disponivel: t.teto, status: "CRIADA", criadaEm: agora() };
}

export class InMemoryLedger implements Ledger {
  private tarefas = new Map<string, Tarefa>();
  private evts = new Map<string, Evento[]>();

  async criarTarefa(t: Pick<Tarefa, "owner" | "pedido" | "parametros" | "teto">) {
    const nova = novaTarefa(t);
    this.tarefas.set(nova.taskId, nova);
    return { ...nova };
  }
  async obter(id: string) {
    const t = this.tarefas.get(id);
    return t ? { ...t } : null;
  }
  async reservar(id: string, valor: number) {
    const t = this.tarefas.get(id);
    if (!t || valor <= 0 || t.disponivel < valor) return null;
    t.disponivel -= valor;
    t.reservado += valor;
    return randomUUID();
  }
  async confirmar(id: string, valor: number) {
    const t = this.tarefas.get(id)!;
    t.reservado -= valor;
    t.gasto += valor;
  }
  async liberar(id: string, valor: number) {
    const t = this.tarefas.get(id)!;
    t.reservado -= valor;
    t.disponivel += valor;
  }
  async atualizarStatus(id: string, status: StatusTarefa, resultado?: unknown) {
    const t = this.tarefas.get(id)!;
    t.status = status;
    if (resultado !== undefined) t.resultado = resultado;
  }
  async iniciar(id: string) {
    const t = this.tarefas.get(id);
    if (!t || t.status !== "CRIADA") return false;
    t.status = "EXECUTANDO";
    return true;
  }
  async registrar(id: string, e: Omit<Evento, "ts">) {
    const lista = this.evts.get(id) ?? [];
    lista.push({ ts: agora(), ...e } as Evento);
    this.evts.set(id, lista);
  }
  async eventos(id: string) {
    return [...(this.evts.get(id) ?? [])];
  }
}

/** Tabela: pk = "TASK#<id>", sk = "META" | "EVT#<ts>#<uuid>". */
export class DynamoLedger implements Ledger {
  constructor(
    private readonly doc: DynamoDBDocumentClient,
    private readonly table: string,
  ) {}

  private pk = (id: string) => `TASK#${id}`;

  async criarTarefa(t: Pick<Tarefa, "owner" | "pedido" | "parametros" | "teto">) {
    const nova = novaTarefa(t);
    await this.doc.send(
      new PutCommand({
        TableName: this.table,
        Item: { pk: this.pk(nova.taskId), sk: "META", ...nova },
        ConditionExpression: "attribute_not_exists(pk)",
      }),
    );
    return nova;
  }

  async obter(id: string) {
    const r = await this.doc.send(new GetCommand({ TableName: this.table, Key: { pk: this.pk(id), sk: "META" } }));
    if (!r.Item) return null;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { pk, sk, ...t } = r.Item;
    return t as Tarefa;
  }

  async reservar(id: string, valor: number) {
    if (!Number.isInteger(valor) || valor <= 0) return null;
    try {
      await this.doc.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { pk: this.pk(id), sk: "META" },
          UpdateExpression: "SET disponivel = disponivel - :v, reservado = reservado + :v",
          ConditionExpression: "disponivel >= :v",
          ExpressionAttributeValues: { ":v": valor },
        }),
      );
      return randomUUID();
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return null;
      throw e;
    }
  }

  async confirmar(id: string, valor: number) {
    await this.doc.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { pk: this.pk(id), sk: "META" },
        UpdateExpression: "SET reservado = reservado - :v, gasto = gasto + :v",
        ConditionExpression: "reservado >= :v",
        ExpressionAttributeValues: { ":v": valor },
      }),
    );
  }

  async liberar(id: string, valor: number) {
    await this.doc.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { pk: this.pk(id), sk: "META" },
        UpdateExpression: "SET reservado = reservado - :v, disponivel = disponivel + :v",
        ConditionExpression: "reservado >= :v",
        ExpressionAttributeValues: { ":v": valor },
      }),
    );
  }

  async atualizarStatus(id: string, status: StatusTarefa, resultado?: unknown) {
    await this.doc.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { pk: this.pk(id), sk: "META" },
        UpdateExpression: resultado === undefined ? "SET #s = :s" : "SET #s = :s, resultado = :r",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: resultado === undefined ? { ":s": status } : { ":s": status, ":r": resultado },
      }),
    );
  }

  async iniciar(id: string) {
    try {
      await this.doc.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { pk: this.pk(id), sk: "META" },
          UpdateExpression: "SET #s = :exec",
          ConditionExpression: "#s = :criada",
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues: { ":exec": "EXECUTANDO", ":criada": "CRIADA" },
        }),
      );
      return true;
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return false;
      throw e;
    }
  }

  async registrar(id: string, e: Omit<Evento, "ts">) {
    const ts = agora();
    await this.doc.send(
      new PutCommand({ TableName: this.table, Item: { pk: this.pk(id), sk: `EVT#${ts}#${randomUUID()}`, ts, ...e } }),
    );
  }

  async eventos(id: string) {
    const r = await this.doc.send(
      new QueryCommand({
        TableName: this.table,
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :e)",
        ExpressionAttributeValues: { ":pk": this.pk(id), ":e": "EVT#" },
      }),
    );
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    return (r.Items ?? []).map(({ pk, sk, ...e }) => e as Evento);
  }
}
