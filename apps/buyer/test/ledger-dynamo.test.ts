import { describe, expect, it } from "vitest";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoLedger, criarDocClient } from "../src/ledger.js";
import { fatosDoEnvio } from "../src/tasks.js";

describe("DynamoLedger", () => {
  it("grava resultado com campos undefined (pontualidade não consultada) sem erro", async () => {
    const client = new DynamoDBClient({ region: "us-east-1", credentials: { accessKeyId: "x", secretAccessKey: "y" } });
    const enviados: unknown[] = [];
    // intercepta antes da rede: a falha de marshalling aconteceria antes deste ponto
    client.middlewareStack.add(
      () => async (args: any) => {
        enviados.push(args.input);
        return { output: { $metadata: {} } as any, response: {} as any };
      },
      { step: "build", name: "fake", priority: "low" },
    );
    const ledger = new DynamoLedger(criarDocClient(client), "t");
    await ledger.atualizarStatus("id", "CONCLUIDA", {
      opcoes: [{ transportadora: "JaJa Express", pontualidade: undefined, cumprePrazo: true }],
      decisao: { atende: true, transportadora: undefined },
    });
    expect(enviados).toHaveLength(1);
    expect(JSON.stringify(enviados[0])).toMatch(/JaJa Express/);
  });
});

describe("fatos para o LLM", () => {
  it("calcula a janela e diz se a rede econômica chega a tempo", () => {
    expect(fatosDoEnvio({ coleta: "2026-12-09T14:00:00-03:00", prazo: "2026-12-11T12:00:00-03:00" })[0]).toMatch(/46 horas.*não chega a tempo/);
    expect(fatosDoEnvio({ coleta: "2026-12-09T14:00:00-03:00", prazo: "2026-12-19T12:00:00-03:00" })[0]).toMatch(/238 horas.*pode chegar/);
    expect(fatosDoEnvio(undefined)).toEqual([]);
  });
});
